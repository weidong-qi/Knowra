import { createAccountDirectory } from './modules/accounts/directory.ts';
import type { AppError } from './errors/app-error.ts';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPersistentAppContext } from './app.factory.ts';
import { createServer } from './server.ts';
import { parseCorsAllowedOrigins } from './http/cors.ts';
import { writeRuntimePort } from '../../../scripts/dev-runtime-ports.js';
import { listenOnConfiguredPort } from '../../../scripts/configured-port-listener.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const workspaceRoot = path.resolve(__dirname, '..', '..', '..');

const accountsRoot = process.env.KNOWRA_ACCOUNTS_DIR?.trim();
if (accountsRoot && process.env.PERSISTENCE_DRIVER && process.env.PERSISTENCE_DRIVER !== 'local-json')
  throw new Error('独立账号库目前需要 local-json 存储。');
const accounts = accountsRoot ? createAccountDirectory(path.resolve(workspaceRoot, accountsRoot)) : null;
const app = accounts ? null : await createPersistentAppContext();
const server = createServer({
  ...(accounts
    ? {
        accounts,
        trustAccountProxy: true, // API 入口只监听回环地址，同源代理覆盖客户端地址头。
        secureCookies: process.env.NODE_ENV === 'production' || process.env.KNOWRA_INSECURE_LOCAL_COOKIE !== '1'
      }
    : { appContext: app! }),
  cors: {
    allowedOrigins: parseCorsAllowedOrigins(process.env.CORS_ALLOWED_ORIGINS)
  }
});
if (accounts)
  server.once('close', () => {
    void server
      .closeAi()
      .finally(() => accounts.close())
      .catch(error => console.error('账号服务关闭失败', error));
  });
const preferredPort = Number(process.env.PORT || 3001);
const runtimePortsFile =
  process.env.STUDY_RUNTIME_PORTS_FILE || path.join(workspaceRoot, 'storage', 'runtime', 'dev-ports.json');
const allowPortFallback = process.env.NODE_ENV !== 'production';

listenOnConfiguredPort(server, preferredPort, { allowPortFallback })
  .then(port => {
    writeRuntimePort(runtimePortsFile, 'api', port);
    const suffix = port === preferredPort ? '' : ` (auto-selected from ${preferredPort})`;
    console.log(`知境·Knowra API running at http://localhost:${port}${suffix}`);
    if (app) console.log('Knowledge module ready:', Object.keys(app.modules.knowledge).join(', '));
  })
  .catch(async error => {
    console.error('Failed to start 知境·Knowra API:', error.message);
    try {
      await server.closeAi();
      await app?.close?.();
    } catch (failure) {
      console.error('Failed to close AI runtime:', (failure as AppError).code ?? 'AI_CLOSE_FAILED');
    }
    process.exitCode = 1;
  });
