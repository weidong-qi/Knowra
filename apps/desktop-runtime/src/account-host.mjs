import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { serveV4Asset } from '../../web/server/static-assets.mjs';
import { parseBody } from '../../api/src/http/request.ts';
import { sendError, sendJson } from '../../api/src/http/response.ts';
import { AppError, createAppError } from '../../api/src/errors/app-error.ts';
import { createHttpShutdown } from './http-shutdown.mjs';
import { lockDataDirectory } from './data-directory.mjs';
import { accountOrigin, deviceRequest, openAccountProfile, validateDevice } from './account-profile.mjs';

export async function startAccountHost({
  dataDirectory,
  distRoot,
  serverUrl,
  vault,
  fetcher = fetch,
  autoSync = true
}) {
  const cloudOrigin = accountOrigin(serverUrl);
  const release = lockDataDirectory(dataDirectory);
  let active;
  let saved;
  let transition;
  let closing = false;
  const open = (device, restoring = false) =>
    openAccountProfile({ root: dataDirectory, origin: cloudOrigin, device, fetcher, autoSync, restoring });
  async function persist(next) {
    await vault.write(next);
    saved = next;
  }
  async function flushRevocations() {
    const remaining = [];
    for (const old of saved.revocations) {
      try {
        await deviceRequest(fetcher, cloudOrigin, '/api/auth/device/revoke', {
          method: 'POST',
          headers: { 'X-Knowra-Account': old.id, 'X-Knowra-Device': old.token },
          signal: AbortSignal.timeout(2000)
        });
      } catch (error) {
        if (error.statusCode !== 401) remaining.push(old);
      }
    }
    // 撤销本身是幂等的。清理已撤销项写盘失败时，下次登录仍可重试。
    if (remaining.length !== saved.revocations.length)
      await persist({ ...saved, revocations: remaining }).catch(() => {});
  }
  const pending = new Set();
  const secret = randomBytes(32).toString('hex');
  const cookie = 'knowra_account_' + secret.slice(0, 12) + '=' + secret;
  let claimed = false;
  let origin;

  function requireActive(request, bound = true) {
    if (!active || (bound && request.headers['x-knowra-session'] !== active.sessionId))
      throw createAppError('ACCOUNT_SESSION_REQUIRED', '请登录本机账号。', 401);
    return active;
  }
  async function change(work) {
    if (transition) throw createAppError('ACCOUNT_BUSY', '正在切换账号，请稍后重试。', 409);
    transition = Promise.resolve().then(work);
    try {
      return await transition;
    } finally {
      transition = null;
    }
  }
  async function authenticate(request, mode) {
    const reauth = mode === 'reauth';
    if (reauth) requireActive(request);
    else if (active) throw createAppError('ACCOUNT_ACTIVE', '请先退出当前账号。', 409);
    const input = await parseBody(request, { limitBytes: 4096 });
    const device = {
      ...(await deviceRequest(fetcher, cloudOrigin, '/api/auth/device/' + (reauth ? 'login' : mode), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input)
      })),
      origin: cloudOrigin
    };
    validateDevice(device, cloudOrigin);
    let profile;
    try {
      if (reauth && active.account.id !== device.id)
        throw createAppError('ACCOUNT_MISMATCH', '请使用当前账号重新认证。', 409);
      if (!reauth) {
        profile = open(device);
        await profile.bootstrap();
      }
      await persist({ active: device, revocations: [...saved.revocations, ...(saved.active ? [saved.active] : [])] });
    } catch (error) {
      await profile?.close();
      await deviceRequest(fetcher, cloudOrigin, '/api/auth/device/revoke', {
        method: 'POST',
        headers: { 'X-Knowra-Account': device.id, 'X-Knowra-Device': device.token }
      }).catch(() => {});
      throw error;
    }
    if (reauth) active.changeCredential(device);
    else active = profile;
    await flushRevocations();
    if (reauth) await active.sync();
    return active.session();
  }

  async function handle(request, response) {
    const url = new URL(request.url, origin);
    response.setHeader('Cache-Control', 'no-store');
    if (
      url.origin !== origin ||
      request.headers.host !== new URL(origin).host ||
      (request.headers.origin && request.headers.origin !== origin) ||
      request.headers['sec-fetch-site'] === 'cross-site'
    )
      return sendError(response, 403, 'LOCAL_ORIGIN_REJECTED', '本地服务拒绝外部来源。');
    if (request.method === 'GET' && !claimed && url.pathname === '/local-session/' + secret) {
      claimed = true;
      response.writeHead(303, {
        Location: '/',
        'Set-Cookie': cookie + '; HttpOnly; SameSite=Strict; Path=/',
        'Referrer-Policy': 'no-referrer'
      });
      return response.end();
    }
    if (!(request.headers.cookie ?? '').split(';').some(part => part.trim() === cookie))
      return sendError(response, 401, 'LOCAL_SESSION_REQUIRED', '请从 Mac 应用打开。');
    if (closing) return sendError(response, 503, 'ACCOUNT_CLOSING', '正在关闭应用。');
    const pathname = url.pathname;
    const method = request.method;
    if (!pathname.startsWith('/api/')) {
      if (
        ['GET', 'HEAD'].includes(method) &&
        serveV4Asset({ request, response, pathname, distRoot, personalAccounts: true })
      )
        return;
      return sendError(response, 404, 'ROUTE_NOT_FOUND', '路径不存在。');
    }
    if (method === 'GET' && pathname === '/api/auth/session')
      return sendJson(response, 200, { data: requireActive(request, false).session() });
    if (transition) throw createAppError('ACCOUNT_BUSY', '正在切换账号。', 409);
    if (method === 'POST' && ['/api/auth/login', '/api/auth/register', '/api/auth/reauth'].includes(pathname)) {
      let session;
      try {
        session = await change(() => authenticate(request, pathname.split('/').pop()));
      } catch (error) {
        if (pathname === '/api/auth/reauth' && error.statusCode === 401)
          throw createAppError('DEVICE_PASSWORD_REJECTED', '当前账号密码有误，请重试。', 422);
        throw error;
      }
      return sendJson(response, 200, { data: session });
    }
    const profile = requireActive(request);
    if (method === 'POST' && pathname === '/api/auth/activity')
      return sendJson(response, 200, { data: profile.session() });
    if (method === 'POST' && pathname === '/api/auth/logout') {
      await change(async () => {
        await persist({ active: null, revocations: [...saved.revocations, saved.active] });
        try {
          await profile.close();
        } catch (error) {
          closing = true;
          throw error;
        }
        active = null;
        await flushRevocations();
      });
      return sendJson(response, 200, { data: null });
    }
    await profile.dispatch(request, response, pathname);
  }
  const server = http.createServer((request, response) => {
    const work = handle(request, response).catch(error => {
      if (response.headersSent || response.destroyed) return response.destroy();
      if (error instanceof AppError) return sendError(response, error.statusCode, error.code, error.message);
      sendError(response, 500, 'ACCOUNT_DESKTOP_FAILED', '本机账号操作未完成，请检查资料库与钥匙串后重试。');
    });
    pending.add(work);
    void work.finally(() => pending.delete(work));
  });
  const shutdown = createHttpShutdown(server, pending);
  try {
    saved = (await vault.read()) ?? { active: null, revocations: [] };
    for (const device of saved.revocations) validateDevice(device, cloudOrigin);
    if (saved.active) active = open(saved.active, true);
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    origin = 'http://127.0.0.1:' + server.address().port;
    return {
      origin,
      launchUrl: origin + '/local-session/' + secret,
      async close() {
        closing = true;
        await shutdown();
        await active?.close();
        release();
      }
    };
  } catch (error) {
    await active?.close();
    release();
    throw error;
  }
}
