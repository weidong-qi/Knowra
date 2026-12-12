import { createDeviceCredentials } from './devices.ts';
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
  const devices = createDeviceCredentials(accounts.db, now);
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
    const login = /^\/api\/auth\/(device\/)?(login|register)$/.exec(pathname);
    if (method === 'POST' && login) {
      const source = requestClientAddress(request, {
        trustProxy: trustAccountProxy,
        header: accountClientAddressHeader
      });
      sessions.checkAttempts('source:' + (source ?? ''), 120);
      const input = readCredentials(await parseBody(request, { limitBytes: 4096 }));
      const register = login[2] === 'register';
      const bucket = '/api/auth/' + login[2] + ':' + input.username;
      if (login[1]) {
        sessions.checkAttempts(bucket, 15);
        const account = register ? await accounts.register(input) : await accounts.authenticate(input);
        sendJson(response, register ? 201 : 200, { data: { ...account, ...devices.issue(account.id) } });
        return;
      }
      const browser = readBrowserLogin(request);
      if (!browser) throw createAppError('ACCOUNT_BROWSER_REQUIRED', '请刷新页面后重新登录。', 400);
      sessions.checkAttempts(bucket, 15);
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
    const deviceToken = request.headers['x-knowra-device'];
    const authorizeDevice = () => devices.require(deviceToken, request.headers['x-knowra-account']);
    if (deviceToken !== undefined) {
      const device = authorizeDevice();
      if (method === 'POST' && pathname === '/api/auth/device/renew') {
        sendJson(response, 200, { data: devices.renew(device.deviceId) });
        return;
      }
      if (method === 'POST' && pathname === '/api/auth/device/revoke') {
        devices.revoke(device.id, device.deviceId);
        sendJson(response, 200, { data: null });
        return;
      }
      const allowed =
        pathname.startsWith('/api/sync/') ||
        pathname === '/api/account/preferences' ||
        /^\/api\/ai\/model-settings(?:\/check)?$/.test(pathname) ||
        (method === 'GET' &&
          (pathname === '/api/ai/assistant/status' ||
            /^\/api\/storage\/(?:attachments\/[^/]+\/content|pdf-files\/[^/]+)$/.test(pathname)));
      if (method === 'GET' && pathname === '/api/sync/status') devices.renewActive(device.deviceId);
      if (!allowed) throw createAppError('DEVICE_SCOPE_DENIED', '设备凭据不适用于此操作。', 403);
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
    if (method === 'POST' && pathname === '/api/auth/activity') {
      const { session, token } = requireSession();
      if (!sessions.touch(token)) throw createAppError('ACCOUNT_SESSION_REQUIRED', '请重新登录。', 401);
      // 浏览器可能在新登录之后才收到这条响应。续期只写入原会话自己的 Cookie 名称。
      response.setHeader('Set-Cookie', cookie(`${cookieName}-${session.sessionId}`, token, inactivityWindow / 1000));
      sendJson(response, 200, { data: sessions.current(token) });
      return;
    }
    const authorize = deviceToken === undefined ? () => requireSession().session : authorizeDevice;
    const session = authorize();
    if (pathname === '/api/account/devices' && method === 'GET') {
      sendJson(response, 200, { data: devices.list(session.id) });
      return;
    }
    const devicePath = /^\/api\/account\/devices\/([a-zA-Z0-9-]+)$/.exec(pathname);
    if (devicePath && method === 'DELETE') {
      devices.revoke(session.id, devicePath[1]!);
      sendJson(response, 200, { data: null });
      return;
    }
    bindBodyAuthorization(request, authorize);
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
    await pool.dispatch(session.id, request, response, url, authorize);
  }
  return { dispatch, close: pool.close };
}
