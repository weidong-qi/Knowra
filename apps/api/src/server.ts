import { createAccountRoutes, type AccountServerOptions } from './modules/accounts/routes.ts';
import { handleKnowledgeConceptRoute } from './modules/knowledge-concepts/routes.ts';
import { handlePdfRoute } from './modules/pdf/routes.ts';
import { createTaskWorkspaceService } from './modules/task-workspaces/service.ts';
import { handleTaskWorkspaceRoute } from './modules/task-workspaces/routes.ts';
import { handlePersonalTodoRoute } from './modules/personal-todos/routes.ts';
import { handleActionRoute } from './modules/ai/action-routes.ts';
import { URL } from 'node:url';
import http from 'node:http';
import { applyCorsHeaders, handleCorsPreflight } from './http/cors.ts';
import { sendError, sendJson } from './http/response.ts';
import { handleStorageRoute } from './http/storage-routes.ts';
import { handleKnowledgeRoute } from './modules/knowledge/http/knowledge-routes.ts';
import { AppError } from './errors/app-error.ts';
import { handleSyncRoute } from './modules/sync/routes.ts';
import { handleModelSettingsRoute } from './modules/ai/model-settings-routes.ts';
import { handleAiFeatureRoute } from './modules/ai/feature-settings-routes.ts';
import { handleBudgetRoute } from './modules/ai/budget-routes.ts';
import { createAiAssistantService } from './modules/ai/assistant-service.ts';
import { handleAssistantRoute } from './modules/ai/assistant-routes.ts';
import { handleAiAccessRoute } from './modules/ai/access-routes.ts';
import { handleConversationRoute } from './modules/ai/conversation-routes.ts';
import { handleConversationAttachmentRoute } from './modules/ai/conversation-attachment-routes.ts';
import { handleAiJobRoute } from './modules/ai/job-routes.ts';
import { handleAiTranslationRoute } from './modules/ai/translation-routes.ts';
import { createKnowledgeExtractionHttpService } from './modules/ai/knowledge-extraction-http-service.ts';
import { aiRuntimeLifecycle } from './modules/ai/runtime-lifecycle.ts';
import { isWriteMethod, writeOriginDecision } from '@study-accelerator/shared/http-origin';

import type { createPersistentAppContext } from './app.factory.ts';

type PersistentContext = Awaited<ReturnType<typeof createPersistentAppContext>>;
export interface ServerAppContext
  extends
    Pick<PersistentContext, 'http'>,
    Partial<
      Pick<
        PersistentContext,
        | 'taskWorkspaces'
        | 'taskWorkspaceContext'
        | 'personalTodos'
        | 'knowledgeConcepts'
        | 'knowledgeExtractionTasks'
        | 'aiOwnerId'
      >
    > {
  aiLocation?: string;
  ai?: PersistentContext['ai'] & { unavailableReason?: string | null };
}

export interface ServerOptions {
  appContext: ServerAppContext;
  cors?: { allowedOrigins?: string[] };
  logger?: Partial<Pick<Console, 'warn' | 'error'>>;
}
export interface ApiServer extends http.Server {
  closeAi: () => Promise<void>;
}

function createWorkspaceRoutes(appContext: ServerAppContext, logger: NonNullable<ServerOptions['logger']>) {
  const taskWorkspaces = appContext.taskWorkspaces ?? createTaskWorkspaceService({ store: null });
  const taskWorkspaceContext =
    appContext.taskWorkspaceContext ?? (() => ({ actor: { kind: 'user' as const, id: 'unavailable' } }));
  const extraction = createKnowledgeExtractionHttpService({
    tasks: appContext.knowledgeExtractionTasks,
    location: appContext.aiLocation ?? 'server',
    logger
  });
  const assistant =
    appContext.ai && appContext.aiOwnerId
      ? createAiAssistantService({
          getRuntime: () => appContext.ai,
          ownerId: appContext.aiOwnerId,
          location: appContext.aiLocation ?? 'server',
          logger
        })
      : null;
  const aiLifecycle = aiRuntimeLifecycle(appContext.ai);
  let recovering = true;
  const aiRecovery = (
    appContext.aiLocation === 'local'
      ? Promise.resolve()
      : aiLifecycle
          .recover()
          .catch(error =>
            logger.warn?.('AI task recovery failed', { code: (error as AppError).code ?? 'AI_RECOVERY_FAILED' })
          )
  ).finally(() => {
    recovering = false;
  });

  return {
    busy: () => recovering || Boolean(appContext.ai?.agent?.isBusy?.() || appContext.ai?.worker?.isBusy?.()),
    close: aiLifecycle.close,
    async dispatch(request: http.IncomingMessage, response: http.ServerResponse, url: URL) {
      if (url.pathname.startsWith('/api/ai/')) await aiRecovery;
      const { knowledge, storage } = appContext.http;
      if (
        await handleTaskWorkspaceRoute({
          request,
          response,
          url,
          service: taskWorkspaces,
          context: taskWorkspaceContext
        })
      )
        return;

      if (await handleKnowledgeConceptRoute({ request, response, url, service: appContext.knowledgeConcepts })) return;

      if (await handlePersonalTodoRoute({ request, response, url, service: appContext.personalTodos })) return;

      if (await handlePdfRoute({ request, response, url, pdf: appContext.http.pdf })) return;

      if (await handleStorageRoute({ request, response, url, storage })) {
        return;
      }

      if (await handleSyncRoute({ request, response, url, sync: appContext.http.sync })) return;

      if (await handleModelSettingsRoute({ request, response, url, modelSettings: appContext.http.modelSettings }))
        return;
      if (await handleAiFeatureRoute({ request, response, url, features: appContext.http.aiFeatures })) return;
      if (
        await handleBudgetRoute({
          request,
          response,
          url,
          authority: appContext.http.aiBudget,
          policy: appContext.ai?.budgetPolicy ?? null
        })
      )
        return;
      if (await handleAiJobRoute({ request, response, url, extraction })) return;
      if (
        await handleAiTranslationRoute({
          request,
          response,
          url,
          translation: appContext.ai?.translation ?? null,
          unavailableReason: appContext.ai?.unavailableReason ?? null
        })
      )
        return;
      if (await handleAiAccessRoute({ request, response, url, access: appContext.ai?.access })) return;
      if (await handleActionRoute({ request, response, url, actions: appContext.ai?.actions })) return;
      if (await handleConversationAttachmentRoute({ request, response, url, attachments: appContext.ai?.attachments }))
        return;
      if (await handleConversationRoute({ request, response, url, conversation: appContext.ai?.conversation })) return;
      if (await handleAssistantRoute({ request, response, url, assistant })) return;

      if (await handleKnowledgeRoute({ request, response, url, knowledge })) {
        return;
      }

      sendJson(response, 404, {
        error: {
          code: 'ROUTE_NOT_FOUND',
          message: 'Route not found'
        }
      });
    }
  };
}

export function createServer(
  options: ServerOptions | (Omit<ServerOptions, 'appContext'> & AccountServerOptions)
): ApiServer {
  const { cors = {}, logger = console } = options;
  const allowedOrigins = cors.allowedOrigins ?? [];
  const routes =
    'accounts' in options
      ? createAccountRoutes(options, context => {
          const routes = createWorkspaceRoutes(context, logger);
          return {
            ...routes,
            async close() {
              try {
                await context.close?.();
              } finally {
                context.http.pdf.archive.close();
              }
            }
          };
        })
      : createWorkspaceRoutes(options.appContext, logger);
  const server = http.createServer(async (request, response) => {
    try {
      const url = new URL(request.url!, 'http://localhost');

      applyCorsHeaders(response, request, allowedOrigins);
      if (handleCorsPreflight({ request, response, allowedOrigins })) {
        return;
      }
      if (
        isWriteMethod(request.method) &&
        !(
          writeOriginDecision as (
            request: http.IncomingMessage,
            options: { allowedOrigins: string[] }
          ) => ReturnType<typeof writeOriginDecision>
        )(request, { allowedOrigins }).allowed
      ) {
        sendError(response, 403, 'REQUEST_ORIGIN_FORBIDDEN', '写入请求来源不被允许');
        return;
      }

      if (request.method === 'GET' && url.pathname === '/') {
        sendJson(response, 200, {
          data: {
            name: '知境·Knowra API',
            health: '/api/health'
          }
        });
        return;
      }

      if (request.method === 'GET' && url.pathname === '/api/health') {
        sendJson(response, 200, {
          data: {
            status: 'ok'
          }
        });
        return;
      }

      await routes.dispatch(request, response, url);
    } catch (error) {
      if (response.headersSent || response.destroyed) {
        response.destroy();
        return;
      }
      if (error instanceof AppError) {
        sendError(response, error.statusCode, error.code, error.message);
        return;
      }

      if (request.url?.startsWith('/api/sync/'))
        logger.error?.('Sync request failed', { code: (error as AppError).code ?? 'INTERNAL_SERVER_ERROR' });
      else logger.error?.('Unhandled request error', error);
      sendError(response, 500, 'INTERNAL_SERVER_ERROR', 'Internal server error');
    }
  }) as ApiServer;
  // 同步持久化阻塞事件循环时，已在空闲连接上排队的请求仍可能尚未被解析。
  // 保留对外 5 秒的空闲提示，但延后实际断开，避免代理收到 ECONNRESET。
  server.keepAliveTimeoutBuffer = 60_000;
  // 原生 close/close 事件仍只表示网络关闭；持库宿主另等 closeAi 或 context.close。
  server.closeAi = routes.close;
  return server;
}
