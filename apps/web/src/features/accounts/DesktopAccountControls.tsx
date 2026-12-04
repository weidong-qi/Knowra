import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Dialog, DialogBody, DialogFooter, TextField } from '../../components/ui';
import type { WorkspaceRequest } from './AccountNotes';

interface SyncStatus {
  phase: string;
  pendingEntities: number;
  revision: string;
  message?: string;
}
const syncPath = '/api/desktop-account/sync';
export function DesktopAccountControls({
  username,
  request,
  onLogout,
  onRevision
}: {
  username: string;
  request: WorkspaceRequest;
  onLogout(): void;
  onRevision(revision: string): void;
}) {
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const [dialog, setDialog] = useState<'logout' | 'reauth' | null>(null);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const sequence = useRef(0);
  const readStatus = useCallback(
    async (method = 'GET') => {
      const current = ++sequence.current;
      try {
        const next = await request<SyncStatus>(syncPath, method);
        if (current === sequence.current) {
          setStatus(next);
          onRevision(next.revision);
          setError('');
        }
      } catch (e) {
        if (current === sequence.current) setError((e as Error).message);
      }
    },
    [request, onRevision]
  );
  useEffect(() => {
    void readStatus();
    const interval = window.setInterval(() => {
      if (!document.hidden) void readStatus();
    }, 5000);
    const online = () => void readStatus('POST');
    window.addEventListener('online', online);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('online', online);
    };
  }, [readStatus]);
  async function reauthenticate() {
    setBusy(true);
    try {
      await request('/api/auth/reauth', 'POST', { username, password });
      setPassword('');
      setDialog(null);
      await readStatus();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <span role="status">
        {status?.message ||
          (status?.phase === 'synced' ? '已同步' : status?.phase === 'syncing' ? '正在同步' : '本机资料库')}
        {Boolean(status?.pendingEntities) && ' · ' + status?.pendingEntities + ' 项待同步'}
      </span>
      <Button onPress={() => void readStatus('POST')}>立即同步</Button>
      <Button
        onPress={() => {
          setError('');
          setDialog('reauth');
        }}
      >
        重新认证
      </Button>
      <Button
        onPress={() => {
          setDialog('logout');
          void readStatus();
        }}
      >
        退出登录
      </Button>
      {error && !dialog && <span role="alert">{error}</span>}
      <Dialog
        title={dialog === 'reauth' ? '重新认证' : '退出本机账号'}
        isOpen={dialog !== null}
        onOpenChange={open => {
          if (!open) {
            setPassword('');
            setError('');
            setDialog(null);
          }
        }}
        isDismissable={!busy}
      >
        {dialog === 'reauth' ? (
          <form
            onSubmit={event => {
              event.preventDefault();
              void reauthenticate();
            }}
          >
            <DialogBody>
              <p>输入 {username} 的密码以恢复云端同步。</p>
              <TextField
                label="密码"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={setPassword}
                isRequired
              />
              {error && <p role="alert">{error}</p>}
            </DialogBody>
            <DialogFooter>
              <Button type="submit" isDisabled={busy || !password}>
                确认认证
              </Button>
            </DialogFooter>
          </form>
        ) : (
          <>
            <DialogBody>
              <p>
                {status?.pendingEntities ? '还有 ' + status.pendingEntities + ' 项待同步。' : ''}
                已保存在本机的修改会保留，下次登录 {username} 后继续同步。
              </p>
            </DialogBody>
            <DialogFooter>
              <Button onPress={() => setDialog(null)}>取消</Button>
              <Button onPress={onLogout}>继续退出</Button>
            </DialogFooter>
          </>
        )}
      </Dialog>
    </>
  );
}
