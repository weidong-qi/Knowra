import type { IncomingMessage, ServerResponse } from 'node:http';
import { finished } from 'node:stream/promises';
import { createAppError } from '../../errors/app-error.ts';
import type { AppContext } from '../../app.factory.ts';
import type { AccountDirectory } from './directory.ts';

interface WorkspaceRoutes {
  dispatch(request: IncomingMessage, response: ServerResponse, url: URL): Promise<void>;
  close(): Promise<void>;
  busy?(): boolean;
}
export type CreateWorkspaceRoutes = (context: AppContext) => WorkspaceRoutes;

interface OpenLibrary {
  routes: WorkspaceRoutes;
  checkBinding(): void;
  requests: Set<Promise<void>>;
  timer?: NodeJS.Timeout;
  closing?: Promise<void>;
}

// 同一账号共享同一份 JSON 写入状态，另一账号有独立的服务、后台执行器和预检令牌。
export function createAccountWorkspacePool(
  accounts: Pick<AccountDirectory, 'openRuntime'>,
  createRoutes: CreateWorkspaceRoutes,
  idleMs = 15 * 60_000
) {
  const libraries = new Map<string, OpenLibrary>();
  let stopped = false;
  function retire(id: string, library: OpenLibrary) {
    clearTimeout(library.timer);
    library.closing ??= (async () => {
      try {
        await Promise.allSettled([...library.requests]);
        await library.routes.close();
      } finally {
        // 关闭可能已停用部分服务，失败后也必须丢弃旧实例。
        libraries.delete(id);
      }
    })();
    return library.closing;
  }
  function schedule(id: string, library: OpenLibrary) {
    if (stopped || library.closing || library.requests.size) return;
    clearTimeout(library.timer);
    library.timer = setTimeout(() => {
      if (library.routes.busy?.()) schedule(id, library);
      else void retire(id, library).catch(() => console.error('账号资料库关闭失败。'));
    }, idleMs);
    library.timer.unref();
  }
  return {
    async dispatch(id: string, request: IncomingMessage, response: ServerResponse, url: URL, authorize: () => void) {
      let library = libraries.get(id);
      while (library?.closing) {
        // 回收发起者负责报告失败，请求等回收结束后重新打开。
        await library.closing.catch(() => undefined);
        library = libraries.get(id);
      }
      if (stopped) throw createAppError('ACCOUNT_SERVICE_CLOSED', '账号服务正在关闭。', 503);
      authorize();
      if (!library) {
        const { context, checkBinding } = accounts.openRuntime(id);
        library = { routes: createRoutes(context), checkBinding, requests: new Set() };
        libraries.set(id, library);
      }
      const current = library;
      clearTimeout(current.timer);
      try {
        current.checkBinding();
      } catch (error) {
        void retire(id, current).catch(() => console.error('账号资料库关闭失败。'));
        throw error;
      }
      const work = (async () => {
        await current.routes.dispatch(request, response, url);
        // 文件响应可能在 handler 返回后继续传输，此时仍需保有当前资料库。
        if (!response.writableFinished && !response.destroyed) await finished(response, { cleanup: true });
      })();
      current.requests.add(work);
      try {
        await work;
      } finally {
        current.requests.delete(work);
        schedule(id, current);
      }
    },
    async close() {
      stopped = true;
      await Promise.all([...libraries].map(([id, library]) => retire(id, library)));
    }
  };
}
