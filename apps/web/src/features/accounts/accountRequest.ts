export interface AccountSession {
  id: string;
  username: string;
  sessionId: string;
  expiresAt: number;
}

export class AccountRequestError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function accountRequest<T>(
  path: string,
  signal: AbortSignal,
  method = 'GET',
  sessionId?: string,
  body?: object
): Promise<T> {
  const response = await fetch(path, {
    method,
    signal,
    cache: 'no-store',
    credentials: 'same-origin',
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(sessionId ? { 'X-Knowra-Session': sessionId } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const payload = await response.json();
  signal.throwIfAborted();
  if (!response.ok) throw new AccountRequestError(response.status, payload.error?.message ?? '请求未完成，请重试。');
  return payload.data as T;
}
