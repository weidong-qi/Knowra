import { createAccountPreferences } from './preferences.ts';
import { createAccountWorkspacePool, type CreateWorkspaceRoutes } from './workspace-pool.ts';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createAppError } from '../../errors/app-error.ts';
import { bindBodyAuthorization, parseBody } from '../../http/request.ts';
import { sendJson } from '../../http/response.ts';
import { readCredentials, type AccountDirectory } from './directory.ts';
import { createWebSessions, inactivityWindow } from './sessions.ts';

export interface AccountServerOptions {
  accounts: AccountDirectory;
  secureCookies?: boolean;
  now?: () => number;
}

export function createAccountRoutes(
  { accounts, secureCookies = true, now }: AccountServerOptions,
  createRoutes: CreateWorkspaceRoutes
) {
  const pool = createAccountWorkspacePool(accounts, createRoutes);
  const preferences = createAccountPreferences(accounts.db);
  const sessions = createWebSessions(accounts.db, now);
  const cookieName = secureCookies ? '__Host-knowra_session' : 'knowra_session';
  function cookie(value: string, maxAge: number) {
    return (
      cookieName +
      '=' +
      value +
      '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' +
      maxAge +
      (secureCookies ? '; Secure' : '')
    );
  }
  async function dispatch(request: IncomingMessage, response: ServerResponse, url: URL) {
    response.setHeader('Cache-Control', 'no-store');
    const token =
      (request.headers.cookie ?? '')
        .split(';')
        .map(part => part.trim())
        .find(part => part.startsWith(cookieName + '='))
        ?.slice(cookieName.length + 1) ?? '';
    const method = request.method;
    const pathname = url.pathname;
    if (method === 'POST' && (pathname === '/api/auth/register' || pathname === '/api/auth/login')) {
      sessions.checkAttempts('source:' + (request.socket.remoteAddress ?? ''), 120);
      const input = readCredentials(await parseBody(request, { limitBytes: 4096 }));
      sessions.checkAttempts(pathname + ':' + input.username, 15);
      const register = pathname === '/api/auth/register';
      const account = register ? await accounts.register(input) : await accounts.authenticate(input);
      const fresh = sessions.issue(account.id, token);
      response.setHeader('Set-Cookie', cookie(fresh, inactivityWindow / 1000));
      sendJson(response, register ? 201 : 200, { data: sessions.current(fresh) });
      return;
    }
    function requireSession(bound = true) {
      const session = sessions.current(token);
      if (!session || (bound && session.sessionId !== request.headers['x-knowra-session']))
        throw createAppError('ACCOUNT_SESSION_REQUIRED', '请重新登录。', 401);
      return session;
    }
    if (method === 'GET' && pathname === '/api/auth/session') {
      sendJson(response, 200, { data: requireSession(false) });
      return;
    }
    const session = requireSession();
    if (method === 'POST' && pathname === '/api/auth/logout') {
      sessions.revoke(token);
      response.setHeader('Set-Cookie', cookie('', 0));
      sendJson(response, 200, { data: null });
      return;
    }
    if (method === 'POST' && pathname === '/api/auth/activity') {
      if (!sessions.touch(token)) throw createAppError('ACCOUNT_SESSION_REQUIRED', '请重新登录。', 401);
      response.setHeader('Set-Cookie', cookie(token, inactivityWindow / 1000));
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
