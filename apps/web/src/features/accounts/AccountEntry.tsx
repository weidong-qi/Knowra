import { ScopedAppearanceProvider } from '../../components/ui/overlay/ScopedAppearance';
import { notesIndexAppearanceProps } from '../notes/NotesIndexAppearance';
import { readNotesSidebarPreference, writeNotesSidebarPreference } from '../settings/preferences';
import { DesktopAccountControls } from './DesktopAccountControls';
import { AccountSettings } from './AccountSettings';
import { useAccountPreferences } from './useAccountPreferences';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { Button, TextField } from '../../components/ui';
import { AccountNotes, type WorkspaceRequest } from './AccountNotes';
import { accountFile, accountRequest, AccountRequestError, type AccountSession } from './accountRequest';
import styles from './Accounts.module.css';

const sessionEvent = 'knowra-account-session-change';
const expired = (error: unknown) => error instanceof AccountRequestError && error.status === 401;

function announceChange() {
  try {
    localStorage.setItem(sessionEvent, crypto.randomUUID());
  } catch {
    /* 可见性变化时也会核对。 */
  }
}

function CredentialsForm({
  submit,
  disabled,
  error
}: {
  submit(mode: string, credentials: { username: string; password: string }): void;
  disabled: boolean;
  error: string;
}) {
  const [register, setRegister] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const action = register ? '注册' : '登录';
  function send(event: FormEvent) {
    event.preventDefault();
    submit(register ? 'register' : 'login', { username, password });
  }
  return (
    <form className={styles.form} onSubmit={send}>
      <h1>{action}知境</h1>
      <TextField
        label="用户名"
        name="username"
        autoComplete="username"
        isRequired
        value={username}
        onChange={setUsername}
      />
      <TextField
        label="密码"
        name="password"
        type="password"
        autoComplete={register ? 'new-password' : 'current-password'}
        description={register ? '至少 8 个字符' : undefined}
        isRequired
        value={password}
        onChange={setPassword}
      />
      {error && <p role="alert">{error}</p>}
      <Button type="submit" variant="primary" isDisabled={disabled}>
        {action}
      </Button>
      <Button
        type="button"
        variant="ghost"
        isDisabled={disabled}
        onPress={() => {
          setRegister(!register);
          setPassword('');
        }}
      >
        {register ? '已有账号，去登录' : '注册新账号'}
      </Button>
    </form>
  );
}

interface WorkspaceProps {
  session: AccountSession;
  scope: AbortController;
  onExpired(): void;
  onActivity(session: AccountSession): void;
  onLogout(): void;
}
function Workspace({ session, scope, onExpired, onActivity, onLogout }: WorkspaceProps) {
  const { sessionId } = session;
  const request: WorkspaceRequest = useCallback(
    async <T,>(path: string, method = 'GET', body?: object, headers?: Record<string, string>) => {
      try {
        return await accountRequest<T>(path, scope.signal, method, sessionId, body, headers);
      } catch (error) {
        if (!scope.signal.aborted && expired(error)) onExpired();
        throw error;
      }
    },
    [sessionId, scope, onExpired]
  );
  const { preferences, update, pending, error, refresh } = useAccountPreferences(session.id, request);
  const [workspaceRevision, setWorkspaceRevision] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(readNotesSidebarPreference);
  const appearance = notesIndexAppearanceProps(preferences.appearance);
  useLayoutEffect(() => {
    const root = document.documentElement;
    const previous = root.dataset.reduceMotion;
    if (preferences.reduceMotion) root.dataset.reduceMotion = 'true';
    else delete root.dataset.reduceMotion;
    return () => {
      if (previous === undefined) delete root.dataset.reduceMotion;
      else root.dataset.reduceMotion = previous;
    };
  }, [preferences.reduceMotion]);
  const readFile = useCallback(
    async (path: string) => {
      try {
        return await accountFile(path, scope.signal, sessionId);
      } catch (error) {
        if (!scope.signal.aborted && expired(error)) onExpired();
        throw error;
      }
    },
    [scope, sessionId, onExpired]
  );
  useEffect(() => {
    let active = true;
    let last = 0;
    let trailing: ReturnType<typeof setTimeout> | undefined;
    function touch() {
      last = Date.now();
      void request<AccountSession>('/api/auth/activity', 'POST')
        .then(next => {
          if (active) onActivity(next);
        })
        .catch(() => {
          /* 后续操作仍会检查服务端会话。 */
        });
    }
    function used(event: Event) {
      if (!event.isTrusted || document.visibilityState !== 'visible') return;
      clearTimeout(trailing);
      if (Date.now() - last >= 1000) touch();
      else trailing = setTimeout(touch, 1000);
    }
    if (document.visibilityState === 'visible') touch();
    window.addEventListener('pointerdown', used);
    window.addEventListener('keydown', used);
    window.addEventListener('wheel', used, { passive: true });
    window.addEventListener('focus', used);
    return () => {
      active = false;
      clearTimeout(trailing);
      window.removeEventListener('pointerdown', used);
      window.removeEventListener('keydown', used);
      window.removeEventListener('wheel', used);
      window.removeEventListener('focus', used);
    };
  }, [request, onActivity]);
  return (
    <ScopedAppearanceProvider value={appearance}>
      <div
        {...appearance}
        className={appearance.className + ' ' + styles.workspace}
        style={{ ...appearance.style, '--note-font-size': preferences.noteFontSize + 'px' } as CSSProperties}
      >
        <header className={styles.toolbar}>
          <h1>个人工作区</h1>
          <span>{session.username}</span>
          <Button
            aria-pressed={sidebarOpen}
            onPress={() => {
              const next = !sidebarOpen;
              setSidebarOpen(next);
              writeNotesSidebarPreference(next);
            }}
          >
            {sidebarOpen ? '收起笔记侧栏' : '展开笔记侧栏'}
          </Button>
          <Button aria-expanded={settingsOpen} onPress={() => setSettingsOpen(!settingsOpen)}>
            账号设置
          </Button>
          {session.desktop ? (
            <DesktopAccountControls
              username={session.username}
              request={request}
              onLogout={onLogout}
              onRevision={setWorkspaceRevision}
            />
          ) : (
            <Button onPress={onLogout}>退出登录</Button>
          )}
        </header>
        {settingsOpen && <AccountSettings preferences={preferences} update={update} request={request} />}
        {pending > 0 && <p role="status">正在保存账号偏好…</p>}
        {error && (
          <p role="alert">
            {error} <Button onPress={() => void refresh()}>重新读取偏好</Button>
          </p>
        )}
        <div hidden={settingsOpen}>
          <AccountNotes request={request} readFile={readFile} sidebarOpen={sidebarOpen} revision={workspaceRevision} />
        </div>
      </div>
    </ScopedAppearanceProvider>
  );
}

export function AccountEntry() {
  const [session, setSession] = useState<AccountSession | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const page = useRef<HTMLElement>(null);
  const [verified, markVerified] = useState(0);
  useLayoutEffect(() => {
    if (verified && !document.hidden) page.current?.removeAttribute('data-checking');
  }, [verified]);
  const current = useRef<AccountSession | null>(null);
  const scope = useRef(new AbortController());
  const operation = useRef(new AbortController());
  const loggingOut = useRef<AccountSession | null>(null);
  const accept = useCallback((next: AccountSession | null) => {
    if (!next || current.current?.sessionId !== next.sessionId) {
      scope.current.abort();
      scope.current = new AbortController();
    }
    current.current = next;
    setSession(next);
  }, []);
  const begin = useCallback(() => {
    operation.current.abort();
    operation.current = new AbortController();
    return operation.current.signal;
  }, []);
  const onExpired = useCallback(() => {
    accept(null);
    setReady(true);
    setError('登录已失效，请重新登录。');
  }, [accept]);
  const onActivity = useCallback(
    (next: AccountSession) => {
      if (current.current?.sessionId === next.sessionId && next.expiresAt > current.current.expiresAt) accept(next);
    },
    [accept]
  );
  const check = useCallback(async () => {
    if (loggingOut.current) return;
    const signal = begin();
    page.current?.setAttribute('data-checking', '');
    try {
      accept(await accountRequest<AccountSession>('/api/auth/session', signal));
      setError('');
      setReady(true);
    } catch (e) {
      if (signal.aborted) return;
      accept(null);
      setReady(expired(e));
      setError(expired(e) ? '' : '无法确认登录状态，请重试。');
    } finally {
      if (!signal.aborted) {
        setBusy(false);
        markVerified(value => value + 1);
      }
    }
  }, [accept, begin]);
  useEffect(() => {
    void check();
    const hide = () => page.current?.setAttribute('data-checking', '');
    const visibility = () => {
      if (document.hidden) hide();
      else void check();
    };
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) void check();
    };
    const changed = (event: StorageEvent) => {
      if (event.key === sessionEvent) void check();
    };
    window.addEventListener('pagehide', hide);
    window.addEventListener('pageshow', restored);
    window.addEventListener('storage', changed);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      scope.current.abort();
      scope.current = new AbortController();
      operation.current.abort();
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', restored);
      window.removeEventListener('storage', changed);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [check]);
  useEffect(() => {
    if (!session) return;
    const timer = window.setTimeout(
      () => void check(),
      Math.min(2_147_000_000, Math.max(0, session.expiresAt - Date.now()))
    );
    return () => window.clearTimeout(timer);
  }, [session, check]);
  async function signIn(mode: string, credentials: { username: string; password: string }) {
    const signal = begin();
    setBusy(true);
    setError('');
    try {
      accept(await accountRequest<AccountSession>('/api/auth/' + mode, signal, 'POST', undefined, credentials));
      announceChange();
    } catch (e) {
      if (!signal.aborted) setError((e as Error).message);
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }
  async function signOut() {
    const previous = loggingOut.current ?? current.current;
    if (!previous) return;
    loggingOut.current = previous;
    const signal = begin();
    accept(null);
    setReady(false);
    setError('');
    setBusy(true);
    try {
      await accountRequest('/api/auth/logout', signal, 'POST', previous.sessionId);
    } catch (e) {
      if (!expired(e)) {
        if (!signal.aborted) {
          setBusy(false);
          setError('退出未完成，请重试。');
        }
        return;
      }
    }
    if (signal.aborted) return;
    loggingOut.current = null;
    announceChange();
    setReady(true);
    setBusy(false);
    page.current?.removeAttribute('data-checking');
  }
  return (
    <main ref={page} className={styles.page}>
      {session ? (
        <Workspace
          key={session.sessionId}
          session={session}
          scope={scope.current}
          onActivity={onActivity}
          onExpired={onExpired}
          onLogout={() => void signOut()}
        />
      ) : ready ? (
        <CredentialsForm submit={(mode, input) => void signIn(mode, input)} disabled={busy} error={error} />
      ) : (
        <div role="status">
          {error || (loggingOut.current ? '正在退出…' : '正在确认登录状态…')}
          {error && <Button onPress={() => void (loggingOut.current ? signOut() : check())}>重试</Button>}
        </div>
      )}
    </main>
  );
}
