import { useCallback, useEffect, useRef, useState } from 'react';
import {
  readAccountPreferences,
  type PreferencePatch,
  type SavedPreferences
} from '@study-accelerator/shared/account-preferences';
import type { WorkspaceRequest } from './AccountNotes';

const endpoint = '/api/account/preferences';
export function useAccountPreferences(accountId: string, request: WorkspaceRequest) {
  const key = 'knowra:account-preferences:v1:' + accountId;
  const [preferences, setPreferences] = useState(() => {
    try {
      return readAccountPreferences(JSON.parse(localStorage.getItem(key) ?? 'null'));
    } catch {
      return readAccountPreferences(null);
    }
  });
  const [confirmed, setConfirmed] = useState(false);
  const [pending, setPending] = useState(0);
  const [error, setError] = useState('');
  const revision = useRef(-1);
  const mounted = useRef(false);
  const writes = useRef(Promise.resolve());
  const accept = useCallback(
    (result: SavedPreferences) => {
      if (!mounted.current || result.revision < revision.current) return;
      revision.current = result.revision;
      const next = readAccountPreferences(result.preferences);
      setPreferences(next);
      try {
        localStorage.setItem(key, JSON.stringify(next));
      } catch {
        /* 当前账号的在线设置仍然生效。 */
      }
    },
    [key]
  );
  const refresh = useCallback(async () => {
    try {
      const result = await request<SavedPreferences>(endpoint);
      if (mounted.current) {
        accept(result);
        setConfirmed(true);
        setError('');
      }
    } catch (e) {
      if (mounted.current) setError((e as Error).message);
    }
  }, [request, accept]);
  useEffect(() => {
    mounted.current = true;
    void refresh();
    function visible() {
      if (document.visibilityState === 'visible') void refresh();
    }
    window.addEventListener('focus', visible);
    document.addEventListener('visibilitychange', visible);
    return () => {
      mounted.current = false;
      window.removeEventListener('focus', visible);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [refresh]);
  function update(patch: PreferencePatch) {
    if (!confirmed || !mounted.current) return;
    setPending(n => n + 1);
    writes.current = writes.current.then(async () => {
      if (!mounted.current) return;
      try {
        accept(await request<SavedPreferences>(endpoint, 'PATCH', patch));
        if (mounted.current) setError('');
      } catch (e) {
        if (mounted.current) setError((e as Error).message);
      } finally {
        if (mounted.current) setPending(n => n - 1);
      }
    });
  }
  return { preferences, confirmed, update, pending, error, refresh };
}
