import http from 'node:http';
import { proxyApiRequest } from './api-proxy.mjs';
import { serveV4Asset } from './static-assets.mjs';

export function createV4WebServer({
  distRoot,
  getApiOrigin,
  allowedOrigins = [],
  trustProxy = false,
  personalAccounts = Boolean(process.env.KNOWRA_ACCOUNTS_DIR?.trim())
}) {
  return http.createServer(async (request, response) => {
    try {
      const url = new URL(request.url, `http://${request.headers.host || 'localhost'}`);
      if (url.pathname.startsWith('/api/')) {
        await proxyApiRequest({
          request,
          response,
          url,
          apiOrigin: getApiOrigin(),
          allowedOrigins,
          trustProxy,
          personalAccounts
        });
        return;
      }
      if (
        ['GET', 'HEAD'].includes(request.method) &&
        serveV4Asset({ request, response, pathname: url.pathname, distRoot, personalAccounts })
      ) {
        return;
      }
      response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end('Not Found');
    } catch (error) {
      if (response.headersSent || response.destroyed) {
        response.destroy(error);
        return;
      }
      if (
        (error?.statusCode === 413 && error?.code === 'PAYLOAD_TOO_LARGE') ||
        (error?.statusCode === 403 && error?.code === 'REQUEST_ORIGIN_FORBIDDEN') ||
        (error?.statusCode === 502 &&
          ['UPSTREAM_ENCODING_UNSUPPORTED', 'UPSTREAM_RANGE_ENCODING_UNSUPPORTED'].includes(error?.code))
      ) {
        response.writeHead(error.statusCode, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store'
        });
        response.end(JSON.stringify({ error: { code: error.code, message: error.message } }));
        return;
      }
      response.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(error instanceof Error ? error.message : 'Internal Server Error');
    }
  });
}
