import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AccountEntry } from './AccountEntry';
import { accountBrowserScope } from './accountBrowser';

vi.mock('./accountBrowser', () => ({ accountBrowserScope: vi.fn(async () => 'browser:0') }));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const session = {
  id: 'a',
  username: '甲',
  sessionId: 'device',
  expiresAt: Date.now() + 30 * 60_000,
  remainingMs: 30 * 60_000
};
const response = (data: unknown) => new Response(JSON.stringify({ data }));
const failure = (status: number) => new Response(JSON.stringify({ error: { message: '请求失败' } }), { status });

it('退出会卸载旧工作区并中止读取，迟到的笔记不会再次显示', async () => {
  let finish!: (value: Response) => void;
  let oldSignal: AbortSignal | null = null;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      if (url === '/api/knowledge/notes') {
        oldSignal = init.signal!;
        return new Promise<Response>(resolve => {
          finish = resolve;
        });
      }
      if (url === '/api/account/preferences') return response({ revision: 0, preferences: {} });
      if (url === '/api/auth/logout') return response(null);
      return response(session);
    })
  );
  render(<AccountEntry />);
  await waitFor(() => expect(oldSignal).not.toBeNull());
  fireEvent.click(screen.getByRole('button', { name: '退出登录' }));
  expect(await screen.findByRole('heading', { name: '登录知境' })).toBeVisible();
  expect(oldSignal!.aborted).toBe(true);
  await act(async () => finish(response([{ id: 'old', title: '迟到的甲资料' }])));
  expect(screen.queryByText('迟到的甲资料')).not.toBeInTheDocument();
});

it('会话暂时无法校验时隐藏工作区并在同一会话恢复后保留编辑', async () => {
  let available = true;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url === '/api/auth/session' && !available) return failure(503);
      return response(url === '/api/knowledge/notes' ? [] : session);
    })
  );
  render(<AccountEntry />);
  await screen.findByText('还没有笔记');
  fireEvent.change(screen.getByRole('textbox', { name: '笔记标题' }), { target: { value: '未保存的标题' } });
  fireEvent.change(screen.getByLabelText('正文'), { target: { value: '未保存的正文' } });
  available = false;
  fireEvent(window, new StorageEvent('storage', { key: 'knowra-account-session-change' }));
  const retry = await screen.findByRole('button', { name: '重试' });
  expect(screen.getByRole('main')).toHaveAttribute('data-checking');
  expect(screen.getByText('个人工作区').closest('[inert]')).not.toBeNull();

  available = true;
  fireEvent.click(retry);
  await waitFor(() => expect(screen.getByRole('main')).not.toHaveAttribute('data-checking'));
  expect(screen.getByRole('textbox', { name: '笔记标题' })).toHaveValue('未保存的标题');
  expect(screen.getByLabelText('正文')).toHaveValue('未保存的正文');
  expect(screen.getByText('个人工作区').closest('[inert]')).toBeNull();
});

it('客户端偏快且服务端仍确认同一会话有效时，后台校验至少间隔 30 秒', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-05T00:00:00Z'));
  const shortSession = { ...session, expiresAt: Date.now() - 2 * 60 * 60_000 + 1000, remainingMs: 1000 };
  let finishCheck!: (value: Response) => void;
  const verify = vi
    .fn(async () => response(shortSession))
    .mockImplementationOnce(async () => response(shortSession))
    .mockImplementationOnce(
      () =>
        new Promise<Response>(resolve => {
          finishCheck = resolve;
        })
    )
    .mockImplementationOnce(async () => failure(401));
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      url === '/api/auth/session' ? verify() : response(url === '/api/knowledge/notes' ? [] : shortSession)
    )
  );
  await act(async () => {
    render(<AccountEntry />);
  });
  const workspace = screen.getByRole('heading', { name: '个人工作区' });
  expect(verify).toHaveBeenCalledTimes(1);

  await act(async () => vi.advanceTimersByTimeAsync(999));
  expect(verify).toHaveBeenCalledTimes(1);
  await act(async () => vi.advanceTimersByTimeAsync(1));
  expect(verify).toHaveBeenCalledTimes(2);
  expect(workspace).toBeVisible();
  expect(screen.getByRole('main')).not.toHaveAttribute('data-checking');

  await act(async () => finishCheck(response({ ...shortSession, remainingMs: 1 })));
  await act(async () => vi.advanceTimersByTimeAsync(29_999));
  expect(verify).toHaveBeenCalledTimes(2);
  expect(screen.getByRole('heading', { name: '个人工作区' })).toBe(workspace);

  await act(async () => vi.advanceTimersByTimeAsync(1));
  expect(verify).toHaveBeenCalledTimes(3);
  expect(screen.getByRole('heading', { name: '登录知境' })).toBeVisible();
  expect(workspace).not.toBeInTheDocument();
});

it('客户端慢两小时时仍在服务端给出的剩余时间结束后校验会话', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-05T00:00:00Z'));
  const shortSession = { ...session, expiresAt: Date.now() + 2 * 60 * 60_000 + 1000, remainingMs: 1000 };
  const verify = vi.fn(async () => failure(401)).mockImplementationOnce(async () => response(shortSession));
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      url === '/api/auth/session' ? verify() : response(url === '/api/knowledge/notes' ? [] : shortSession)
    )
  );
  await act(async () => {
    render(<AccountEntry />);
  });
  await act(async () => vi.advanceTimersByTimeAsync(999));
  expect(verify).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('heading', { name: '个人工作区' })).toBeVisible();

  await act(async () => vi.advanceTimersByTimeAsync(1));
  expect(verify).toHaveBeenCalledTimes(2);
  expect(screen.getByRole('heading', { name: '登录知境' })).toBeVisible();
});

it('登录中止在途的会话校验后立即显示已登录工作区', async () => {
  let firstCheck = true;
  let finishCheck!: (result: Response) => void;
  let checkSignal: AbortSignal | null = null;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      if (url === '/api/auth/session') {
        if (firstCheck) {
          firstCheck = false;
          return failure(401);
        }
        checkSignal = init.signal!;
        return new Promise<Response>(resolve => {
          finishCheck = resolve;
        });
      }
      return response(url === '/api/knowledge/notes' ? [] : session);
    })
  );
  render(<AccountEntry />);
  const login = await screen.findByRole('button', { name: '登录' });
  fireEvent(window, new StorageEvent('storage', { key: 'knowra-account-session-change' }));
  expect(screen.getByRole('main')).toHaveAttribute('data-checking');
  fireEvent.change(screen.getByRole('textbox', { name: '用户名' }), { target: { value: '甲' } });
  fireEvent.change(screen.getByLabelText(/^密码/), { target: { value: 'synthetic-password' } });
  fireEvent.click(login);
  expect(await screen.findByRole('heading', { name: '个人工作区' })).toBeVisible();
  expect(checkSignal!.aborted).toBe(true);
  expect(screen.getByRole('main')).not.toHaveAttribute('data-checking');
  await act(async () => finishCheck(failure(401)));
  expect(screen.getByRole('heading', { name: '个人工作区' })).toBeVisible();
});

it('收到登录响应时发现本浏览器已经退出，不挂载旧工作区', async () => {
  vi.mocked(accountBrowserScope).mockResolvedValueOnce('browser:0').mockResolvedValueOnce('browser:1');
  const fetch = vi.fn(async (url: string) => (url === '/api/auth/session' ? failure(401) : response(session)));
  vi.stubGlobal('fetch', fetch);
  render(<AccountEntry />);
  const login = await screen.findByRole('button', { name: '登录' });
  fireEvent.change(screen.getByRole('textbox', { name: '用户名' }), { target: { value: '甲' } });
  fireEvent.change(screen.getByLabelText(/^密码/), { target: { value: 'synthetic-password' } });
  fireEvent.click(login);
  expect(await screen.findByRole('alert')).toHaveTextContent('本次登录已因浏览器退出而取消');
  expect(screen.queryByRole('heading', { name: '个人工作区' })).not.toBeInTheDocument();
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/api/auth/session', '/api/auth/login']);
});
