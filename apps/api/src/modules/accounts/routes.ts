import { createDeviceCredentials } from './devices.ts';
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
  const devices = createDeviceCredentials(accounts.db, now);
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
    const login = /^\/api\/auth\/(device\/)?(login|register)$/.exec(pathname);
    if (method === 'POST' && login) {
      sessions.checkAttempts('source:' + (request.socket.remoteAddress ?? ''), 120);
      const input = readCredentials(await parseBody(request, { limitBytes: 4096 }));
      sessions.checkAttempts(login[2] + ':' + input.username, 15);
      const register = login[2] === 'register';
      const account = register ? await accounts.register(input) : await accounts.authenticate(input);
      if (login[1]) {
        sendJson(response, register ? 201 : 200, { data: { ...account, ...devices.issue(account.id) } });
        return;
      }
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
    const authorize = deviceToken === undefined ? requireSession : authorizeDevice;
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
