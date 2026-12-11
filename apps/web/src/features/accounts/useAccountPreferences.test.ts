import { act, renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { readAccountPreferences, type SavedPreferences } from '@study-accelerator/shared/account-preferences';
import { useAccountPreferences } from './useAccountPreferences';

it('偏好首次读取完成前拒绝写入，读取失败后重试成功才允许保存', async () => {
  const cacheKey = 'knowra:account-preferences:v1:test-account';
  localStorage.setItem(cacheKey, JSON.stringify({ appearance: { mode: 'light', topbarColorLight: '#ffeecc' } }));
  let rejectFirstRead!: (error: Error) => void;
  const firstRead = new Promise<SavedPreferences>((_resolve, reject) => {
    rejectFirstRead = reject;
  });
  const read = { revision: 3, preferences: readAccountPreferences({ appearance: { mode: 'dark' } }) };
  const saved = {
    revision: 4,
    preferences: readAccountPreferences({ appearance: { mode: 'dark', topbarColorDark: '#456789' } })
  };
  const request = vi.fn().mockReturnValueOnce(firstRead).mockResolvedValueOnce(read).mockResolvedValueOnce(saved);
  const { result, unmount } = renderHook(() => useAccountPreferences('test-account', request));
  const updateFromCache = result.current.update;
  const stalePatch = { appearance: { topbarColorLight: '#123456' } };

  try {
    expect(result.current.preferences.appearance.mode).toBe('light');
    expect(result.current.confirmed).toBe(false);
    await act(async () => updateFromCache(stalePatch));
    expect(request.mock.calls).toEqual([['/api/account/preferences']]);

    await act(async () => rejectFirstRead(new Error('暂不可用')));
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
