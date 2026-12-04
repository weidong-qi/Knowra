import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AccountEntry } from './AccountEntry';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it('退出会卸载旧工作区并中止读取，迟到的笔记不会再次显示', async () => {
  const session = { id: 'a', username: '甲', sessionId: 'device', expiresAt: Date.now() + 10_000 };
  const response = (data: unknown) => new Response(JSON.stringify({ data }));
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
