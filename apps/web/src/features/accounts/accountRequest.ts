export interface AccountSession {
  id: string;
  username: string;
  sessionId: string;
  expiresAt: number;
  remainingMs: number;
}

export class AccountRequestError extends Error {
  readonly status: number;
  readonly code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function accountFetch(
  path: string,
  signal: AbortSignal,
  method = 'GET',
  sessionId?: string,
  body?: object,
  browserScope?: string
) {
  const response = await fetch(path, {
    method,
    signal,
    cache: 'no-store',
    credentials: 'same-origin',
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(sessionId ? { 'X-Knowra-Session': sessionId } : {}),
      ...(browserScope ? { 'X-Knowra-Browser': browserScope } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  if (!response.ok) {
    const payload = await response.json();
    signal.throwIfAborted();
    throw new AccountRequestError(
      response.status,
      payload.error?.message ?? '请求未完成，请重试。',
      payload.error?.code
    );
  }
  return response;
}

export async function accountRequest<T>(
  path: string,
  signal: AbortSignal,
  method = 'GET',
  sessionId?: string,
  body?: object,
  browserScope?: string
): Promise<T> {
  const payload = await (await accountFetch(path, signal, method, sessionId, body, browserScope)).json();
  signal.throwIfAborted();
  return payload.data as T;
}

export async function accountFile(path: string, signal: AbortSignal, sessionId: string) {
  const file = await (await accountFetch(path, signal, 'GET', sessionId)).blob();
  signal.throwIfAborted();
  return file;
}
