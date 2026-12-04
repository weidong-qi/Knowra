import type { IncomingMessage, ServerResponse } from 'node:http';
import { createAppError } from '../../errors/app-error.ts';
import { parseBody } from '../../http/request.ts';
import { sendJson } from '../../http/response.ts';
import { readCredentials, type AccountDirectory } from './directory.ts';
import { createWebSessions, inactivityWindow } from './sessions.ts';

export interface AccountServerOptions {
  accounts: AccountDirectory;
  secureCookies?: boolean;
  now?: () => number;
}

export function createAccountRoutes({ accounts, secureCookies = true, now }: AccountServerOptions) {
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
  return async (request: IncomingMessage, response: ServerResponse, url: URL) => {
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
    const collection = pathname === '/api/knowledge/notes';
    const note = /^\/api\/knowledge\/notes\/([^/]+)$/.exec(pathname);
    if (method === 'GET' && (collection || note)) {
      const library = accounts.libraryFor(session.id);
      sendJson(response, 200, {
        data: note ? library.getNote({ id: note[1] }) : library.listNotes({ summaryOnly: true })
      });
      return;
    }
    if ((method === 'POST' && collection) || (method === 'PATCH' && note)) {
      const body = (await parseBody(request)) as {
        title?: unknown;
        rawMarkdown?: unknown;
        expectedUpdatedAt?: unknown;
      } | null;
      if (!body || typeof body.title !== 'string' || !body.title.trim() || typeof body.rawMarkdown !== 'string')
        throw createAppError('NOTE_INPUT_INVALID', '请输入笔记标题和正文。', 422);
      const library = accounts.libraryFor(requireSession().id);
      const input = { title: body.title, rawMarkdown: body.rawMarkdown };
      const result = note
        ? library.updateNote({ id: note[1] }, { ...input, expectedUpdatedAt: body.expectedUpdatedAt })
        : library.createNote({ ...input, spaceId: 'space-' + session.id });
      sendJson(response, note ? 200 : 201, { data: result });
      return;
    }
    throw createAppError('ROUTE_NOT_FOUND', '此账号工作区尚未开放该功能。', 404);
  };
}
