import path from 'node:path';
import fs from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { finished } from 'node:stream/promises';
import { createRuntimeServices } from './runtime-services.mjs';
import { createAppError } from '../../api/src/errors/app-error.ts';
import { bindBodyAuthorization, parseBody } from '../../api/src/http/request.ts';
import { sendJson } from '../../api/src/http/response.ts';

export function accountOrigin(value) {
  const url = new URL(value);
  if (
    url.username ||
    url.password ||
    url.hash ||
    url.search ||
    url.pathname !== '/' ||
    !(
      url.protocol === 'https:' ||
      (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
    )
  )
    throw new Error('账号服务须使用 HTTPS 或本机测试地址。');
  return url.origin;
}

export async function deviceRequest(fetcher, origin, route, options = {}) {
  let response;
  try {
    response = await fetcher(new URL(route, origin).href, {
      ...options,
      redirect: 'error',
      signal: options.signal ?? AbortSignal.timeout(15000)
    });
  } catch (cause) {
    throw createAppError('ACCOUNT_CLOUD_OFFLINE', '暂时无法连接账号服务，请检查网络。', 503, { cause });
  }
  const payload = await response.json().catch(() => ({}));
  if (!response.ok)
    throw createAppError(
      payload.error?.code ?? 'DEVICE_REQUEST_FAILED',
      payload.error?.message ?? '账号服务请求失败。',
      response.status
    );
  if (!Object.hasOwn(payload, 'data')) throw createAppError('DEVICE_RESPONSE_INVALID', '账号服务返回了无效数据。', 502);
  return payload.data;
}

export function validateDevice(device, origin) {
  if (
    device?.origin !== origin ||
    typeof device.username !== 'string' ||
    !device.username ||
    typeof device.id !== 'string' ||
    !/^[\da-f-]{36}$/i.test(device.id) ||
    !/^[\w-]{43}$/.test(device.token ?? '')
  )
    throw new Error('本机保存的账号绑定无效。');
}

export function openAccountProfile({ root, origin, device, fetcher, autoSync = true, restoring = false }) {
  validateDevice(device, origin);
  const account = { origin, id: device.id };
  const directory = path.join(
    root,
    createHash('sha256')
      .update(origin + '\0' + device.id)
      .digest('hex')
  );
  if (restoring && !fs.existsSync(path.join(directory, 'local.sqlite')))
    throw new Error('本机账号资料库缺失，请恢复备份。');
  const scope = new AbortController();
  const requests = new Set();
  const sessionId = randomUUID();
  let credential = device;
  let closing = false;
  const deviceFetch = (url, init = {}) => {
    if (new URL(url).origin !== origin) throw new Error('设备凭据与云端地址不匹配。');
    const headers = new Headers(init.headers);
    headers.set('X-Knowra-Device', credential.token);
    headers.set('X-Knowra-Account', account.id);
    return fetcher(url, {
      ...init,
      headers,
      redirect: 'error',
      signal: init.signal ? AbortSignal.any([scope.signal, init.signal]) : scope.signal
    });
  };
  const services = createRuntimeServices({
    dataDirectory: directory,
    syncOptions: { account, fetcher: deviceFetch, autoSync }
  });
  const { store, sync } = services;
  const hasBaseline = () =>
    store.state.spaces.some(
      space => space.id === 'space-' + account.id && space.userId === account.id && space.defaultFlag
    );
  const cloud = (route, options) => deviceRequest(deviceFetch, origin, route, options);
  const authorize = () => {
    if (closing) throw createAppError('ACCOUNT_SESSION_REQUIRED', '请重新登录。', 401);
  };
  const publicStatus = () => {
    const { phase, error, pendingEntities, safetyPaused } = sync.status();
    return { phase, pendingEntities, safetyPaused, revision: store.getEntityCacheKey(), message: error?.message };
  };
  async function dispatch(request, response, pathname) {
    authorize();
    bindBodyAuthorization(request, authorize);
    const method = request.method;
    if (pathname === '/api/desktop-account/sync' && ['GET', 'POST'].includes(method)) {
      if (method === 'POST') await sync.sync();
      return sendJson(response, 200, { data: publicStatus() });
    }
    const preference = pathname === '/api/account/preferences';
    if (
      (preference && ['GET', 'PATCH'].includes(method)) ||
      (pathname === '/api/ai/model-settings' && ['GET', 'PUT', 'DELETE'].includes(method)) ||
      (pathname === '/api/ai/model-settings/check' && method === 'POST') ||
      (pathname === '/api/ai/assistant/status' && method === 'GET')
    ) {
      const body = ['POST', 'PATCH', 'PUT'].includes(method)
        ? JSON.stringify(await parseBody(request, { limitBytes: 8192 }))
        : undefined;
      const headers = { 'Content-Type': 'application/json' };
      if (request.headers['x-knowra-model-settings'] === '1') headers['X-Knowra-Model-Settings'] = '1';
      let result;
      try {
        result = await cloud(pathname, { method, body, headers });
      } catch (error) {
        if (preference && method === 'GET') {
          const value = store.readSync(
            db => db.prepare("SELECT value FROM metadata WHERE key='accountPreferences'").get()?.value
          );
          if (value) return sendJson(response, 200, { data: { ...JSON.parse(value), source: 'cache' } });
        }
        if (error.statusCode === 401)
          throw createAppError('DEVICE_LOGIN_REQUIRED', '请重新认证以访问云端，本机笔记仍可编辑。', 409);
        throw error;
      }
      if (preference)
        store.metadataTransaction(db => {
          const previous = db.prepare("SELECT value FROM metadata WHERE key='accountPreferences'").get()?.value;
          if (!previous || JSON.parse(previous).revision <= result.revision)
            db.prepare('INSERT OR REPLACE INTO metadata VALUES (?,?)').run(
              'accountPreferences',
              JSON.stringify(result)
            );
        });
      return sendJson(response, 200, { data: result });
    }
    if (!(
      /^\/api\/knowledge\/notes(?:\/[^/]+)?$/.test(pathname) ||
      /^\/api\/storage\/attachments(?:\/[^/]+\/content)?$/.test(pathname)
    ))
      throw createAppError('ROUTE_NOT_FOUND', '路径不存在。', 404);
    await services.handleApi(request, response);
    if (!response.writableFinished && !response.destroyed) await finished(response, { cleanup: true });
  }
  return {
    account,
    sessionId,
    session: () => {
      const remainingMs = 30 * 86_400_000;
      return {
        id: account.id,
        username: credential.username,
        sessionId,
        expiresAt: Date.now() + remainingMs,
        remainingMs,
        desktop: true
      };
    },
    changeCredential(next) {
      validateDevice(next, origin);
      if (next.id !== account.id) throw new Error('请使用当前账号重新认证。');
      credential = next;
    },
    async bootstrap() {
      if (!hasBaseline()) {
        await sync.sync();
        if (!hasBaseline())
          throw createAppError('ACCOUNT_BASELINE_UNAVAILABLE', '首次打开需要联网下载账号资料，请重试。', 503);
      }
    },
    sync: () => sync.sync(),
    dispatch(request, response, pathname) {
      const work = dispatch(request, response, pathname);
      requests.add(work);
      return work.finally(() => requests.delete(work));
    },
    async close() {
      closing = true;
      // 完成已经接纳的本地写入；同步引擎沿用自己的回执和不确定结果恢复机制。
      scope.abort();
      await Promise.all([sync.close(), Promise.allSettled([...requests])]);
      await services.recoverAi;
      await services.closeAi();
      store.close();
    }
  };
}
