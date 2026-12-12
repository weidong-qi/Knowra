import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { readAccountPreferences, type SavedPreferences } from '@study-accelerator/shared/account-preferences';
import { useAccountPreferences } from './useAccountPreferences';

afterEach(() => localStorage.clear());

function deferredPreferences() {
  let resolve!: (result: SavedPreferences) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<SavedPreferences>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

it('偏好首次读取完成前拒绝写入，读取失败后重试成功才允许保存', async () => {
  const cacheKey = 'knowra:account-preferences:v1:test-account';
  localStorage.setItem(cacheKey, JSON.stringify({ appearance: { mode: 'light', topbarColorLight: '#ffeecc' } }));
  const firstRead = deferredPreferences();
  const read = { revision: 3, preferences: readAccountPreferences({ appearance: { mode: 'dark' } }) };
  const saved = {
    revision: 4,
    preferences: readAccountPreferences({ appearance: { mode: 'dark', topbarColorDark: '#456789' } })
  };
  const request = vi
    .fn()
    .mockReturnValueOnce(firstRead.promise)
    .mockResolvedValueOnce(read)
    .mockResolvedValueOnce(saved);
  const { result, unmount } = renderHook(() => useAccountPreferences('test-account', request));
  const updateFromCache = result.current.update;
  const stalePatch = { appearance: { topbarColorLight: '#123456' } };

  try {
    expect(result.current.preferences.appearance.mode).toBe('light');
    expect(result.current.confirmed).toBe(false);
    await act(async () => updateFromCache(stalePatch));
    expect(request.mock.calls).toEqual([['/api/account/preferences']]);

    await act(async () => firstRead.reject(new Error('暂不可用')));
    expect(result.current.error).toBe('暂不可用');
    expect(result.current.confirmed).toBe(false);
    await act(async () => result.current.update(stalePatch));
    expect(result.current.pending).toBe(0);
    expect(request).toHaveBeenCalledTimes(1);

    await act(async () => result.current.refresh());
    expect(result.current.confirmed).toBe(true);
    expect(result.current.preferences.appearance.mode).toBe('dark');
    await act(async () => updateFromCache(stalePatch));
    expect(request).toHaveBeenCalledTimes(2);

    const patch = { appearance: { topbarColorDark: '#456789' } };
    await act(async () => result.current.update(patch));
    expect(request.mock.calls.slice(2)).toEqual([['/api/account/preferences', 'PATCH', patch]]);
    expect(result.current.preferences.appearance.topbarColorDark).toBe('#456789');
  } finally {
    unmount();
    localStorage.removeItem(cacheKey);
  }
});

it('桌面缓存可离线显示，只有重新读到云端偏好才允许修改颜色', async () => {
  const cached = {
    source: 'cache',
    revision: 1,
    preferences: readAccountPreferences({ noteFontSize: 19, appearance: { mode: 'light' } })
  };
  const cloud = { revision: 2, preferences: readAccountPreferences({ appearance: { mode: 'dark' } }) };
  const request = vi.fn().mockResolvedValueOnce(cached).mockResolvedValueOnce(cloud).mockResolvedValueOnce(cloud);
  const { result } = renderHook(() => useAccountPreferences('desktop-account', request));
  await waitFor(() => expect(result.current.preferences.noteFontSize).toBe(19));
  expect(result.current.confirmed).toBe(false);
  expect(result.current.error).toContain('本机缓存');
  await act(async () => result.current.update({ appearance: { topbarColorLight: '#123456' } }));
  expect(request).toHaveBeenCalledTimes(1);
  await act(async () => result.current.refresh());
  expect(result.current.error).toBe('');
  expect(result.current.confirmed).toBe(true);
  expect(result.current.preferences.appearance.mode).toBe('dark');
  const patch = { appearance: { topbarColorDark: '#456789' } };
  await act(async () => result.current.update(patch));
  expect(request).toHaveBeenLastCalledWith('/api/account/preferences', 'PATCH', patch);
});

it('再次读取失败时保持只读，迟到的旧读取无法解锁，重试后按最新外观保存', async () => {
  const light = { revision: 1, preferences: readAccountPreferences({ appearance: { mode: 'light' } }) };
  const dark = { revision: 2, preferences: readAccountPreferences({ appearance: { mode: 'dark' } }) };
  const earlier = deferredPreferences();
  const latest = deferredPreferences();
  const request = vi
    .fn()
    .mockResolvedValueOnce(light)
    .mockReturnValueOnce(earlier.promise)
    .mockReturnValueOnce(latest.promise)
    .mockResolvedValueOnce(dark)
    .mockResolvedValueOnce(dark);
  const { result } = renderHook(() => useAccountPreferences('refresh-account', request));
  await waitFor(() => expect(result.current.confirmed).toBe(true));
  const updateBeforeRefresh = result.current.update;
  const stalePatch = { appearance: { topbarColorLight: '#123456' } };

  await act(async () => {
    void result.current.refresh();
    updateBeforeRefresh(stalePatch);
  });
  expect(result.current.confirmed).toBe(false);
  await act(async () => {
    void result.current.refresh();
  });
  await act(async () => latest.reject(new Error('刷新失败')));
  await act(async () => earlier.resolve(light));
  expect(result.current.confirmed).toBe(false);
  expect(result.current.error).toBe('刷新失败');
  await act(async () => result.current.update(stalePatch));
  expect(request.mock.calls).toEqual(Array.from({ length: 3 }, () => ['/api/account/preferences']));

  await act(async () => result.current.refresh());
  expect(result.current.confirmed).toBe(true);
  expect(result.current.preferences.appearance.mode).toBe('dark');
  await act(async () => updateBeforeRefresh(stalePatch));
  const patch = { appearance: { topbarColorDark: '#456789' } };
  await act(async () => result.current.update(patch));
  expect(request.mock.calls.slice(3)).toEqual([
    ['/api/account/preferences'],
    ['/api/account/preferences', 'PATCH', patch]
  ]);
});

it('刷新等待刷新前已提交的写入，同时拒绝新的提交', async () => {
  const snapshot = { revision: 1, preferences: readAccountPreferences(null) };
  const saved = { revision: 2, preferences: readAccountPreferences({ noteFontSize: 19 }) };
  const write = deferredPreferences();
  const request = vi
    .fn()
    .mockResolvedValueOnce(snapshot)
    .mockReturnValueOnce(write.promise)
    .mockResolvedValueOnce(saved);
  const { result } = renderHook(() => useAccountPreferences('write-queue-account', request));
  await waitFor(() => expect(result.current.confirmed).toBe(true));

  await act(async () => {
    result.current.update({ noteFontSize: 19 });
    void result.current.refresh();
    result.current.update({ noteFontSize: 15 });
  });
  expect(result.current.confirmed).toBe(false);
  expect(request.mock.calls).toEqual([
    ['/api/account/preferences'],
    ['/api/account/preferences', 'PATCH', { noteFontSize: 19 }]
  ]);
  await act(async () => write.resolve(saved));
  expect(result.current.confirmed).toBe(true);
  expect(result.current.preferences.noteFontSize).toBe(19);
  expect(request.mock.calls.slice(2)).toEqual([['/api/account/preferences']]);
});
