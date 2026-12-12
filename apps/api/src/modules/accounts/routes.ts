import { createAccountPreferences } from './preferences.ts';
import { createAccountWorkspacePool, type CreateWorkspaceRoutes } from './workspace-pool.ts';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { accountClientAddressHeader, requestClientAddress } from '@study-accelerator/shared/http-origin';
import { createAppError } from '../../errors/app-error.ts';
import { bindBodyAuthorization, parseBody } from '../../http/request.ts';
import { sendJson } from '../../http/response.ts';
import { readCredentials, type AccountDirectory } from './directory.ts';
import { createWebSessions, inactivityWindow, type BrowserLogin } from './sessions.ts';

export interface AccountServerOptions {
  accounts: AccountDirectory;
  secureCookies?: boolean;
  trustAccountProxy?: boolean;
  now?: () => number;
}
function readBrowserLogin(request: IncomingMessage): BrowserLogin | null {
  const header = request.headers['x-knowra-browser'];
  if (typeof header !== 'string') return null;
  const match = /^([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}):([0-9]{1,15})$/.exec(header);
  return match ? { id: match[1], generation: Number(match[2]) } : null;
}

export function createAccountRoutes(
  { accounts, secureCookies = true, trustAccountProxy = false, now }: AccountServerOptions,
  createRoutes: CreateWorkspaceRoutes
) {
  const pool = createAccountWorkspacePool(accounts, createRoutes);
  const preferences = createAccountPreferences(accounts.db);
  const sessions = createWebSessions(accounts.db, now);
  const cookieName = secureCookies ? '__Host-knowra_session' : 'knowra_session';
  const sessionCookie = new RegExp(`^${cookieName}(?:-[a-f0-9-]{36})?$`);
  function cookie(name: string, value: string, maxAge: number) {
    return (
      name + '=' + value + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + maxAge + (secureCookies ? '; Secure' : '')
    );
  }
  async function dispatch(request: IncomingMessage, response: ServerResponse, url: URL) {
    response.setHeader('Cache-Control', 'no-store');
    const cookies = (request.headers.cookie ?? '')
      .split(';')
      .map(part => part.trim().split('=', 2))
      .filter(([name, value]) => sessionCookie.test(name) && /^[\w-]{43}$/.test(value ?? ''));
    const tokens = cookies.map(([, token]) => token);
    const clearCookies = () =>
      [...new Set(cookies.filter(([, token]) => !sessions.current(token)).map(([name]) => name))].map(name =>
        cookie(name, '', 0)
      );
    const method = request.method;
    const pathname = url.pathname;
    if (method === 'POST' && (pathname === '/api/auth/register' || pathname === '/api/auth/login')) {
      const source = requestClientAddress(request, {
        trustProxy: trustAccountProxy,
        header: accountClientAddressHeader
      });
      sessions.checkAttempts('source:' + (source ?? ''), 120);
      const input = readCredentials(await parseBody(request, { limitBytes: 4096 }));
      const browser = readBrowserLogin(request);
      if (!browser) throw createAppError('ACCOUNT_BROWSER_REQUIRED', '请刷新页面后重新登录。', 400);
      sessions.checkAttempts(pathname + ':' + input.username, 15);
      const register = pathname === '/api/auth/register';
      const attempt = sessions.beginBrowserLogin(browser);
      try {
        const account = register ? await accounts.register(input) : await accounts.authenticate(input);
        const fresh = sessions.issue(account.id, tokens, attempt);
        const session = sessions.current(fresh)!;
        response.setHeader('Set-Cookie', [
          ...clearCookies(),
          cookie(`${cookieName}-${session.sessionId}`, fresh, inactivityWindow / 1000)
        ]);
        sendJson(response, register ? 201 : 200, { data: session });
      } finally {
        sessions.finishBrowserLogin(attempt);
      }
      return;
    }
    function requireSession(bound = true) {
      const active = sessions.resolve(tokens);
      if (!active || (bound && active.session.sessionId !== request.headers['x-knowra-session']))
        throw createAppError('ACCOUNT_SESSION_REQUIRED', '请重新登录。', 401);
      return active;
    }
    if (method === 'GET' && pathname === '/api/auth/session') {
      sendJson(response, 200, { data: requireSession(false).session });
      return;
    }
    if (method === 'POST' && pathname === '/api/auth/logout') {
      const sessionId = request.headers['x-knowra-session'];
      const bound = typeof sessionId === 'string' ? sessions.resolve(tokens, sessionId) : null;
      const browser = readBrowserLogin(request);
      if (!sessions.revoke(bound?.token, browser))
        throw createAppError('ACCOUNT_SESSION_REQUIRED', '请重新登录。', 401);
      response.setHeader('Set-Cookie', clearCookies());
      sendJson(response, 200, { data: null });
      return;
    }
    const { session, token } = requireSession();
    if (method === 'POST' && pathname === '/api/auth/activity') {
      if (!sessions.touch(token)) throw createAppError('ACCOUNT_SESSION_REQUIRED', '请重新登录。', 401);
      // 浏览器可能在新登录之后才收到这条响应。续期只写入原会话自己的 Cookie 名称。
      response.setHeader('Set-Cookie', cookie(`${cookieName}-${session.sessionId}`, token, inactivityWindow / 1000));
      sendJson(response, 200, { data: sessions.current(token) });
      return;
    }
    bindBodyAuthorization(request, requireSession);
    if (pathname === '/api/account/preferences') {
      if (method === 'GET') {
        sendJson(response, 200, { data: preferences.read(session.id) });
        return;
      }
      if (method === 'PATCH') {
        const patch = await parseBody(request, { limitBytes: 4096 });
        sendJson(response, 200, { data: preferences.update(session.id, patch) });
        return;
      }
    }
    await pool.dispatch(session.id, request, response, url, requireSession);
  }
  return { dispatch, close: pool.close };
}
