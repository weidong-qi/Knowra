import { ScopedAppearanceProvider } from '../../components/ui/overlay/ScopedAppearance';
import { notesIndexAppearanceProps } from '../notes/NotesIndexAppearance';
import { readNotesSidebarPreference, writeNotesSidebarPreference } from '../settings/preferences';
import { DesktopAccountControls } from './DesktopAccountControls';
import { AccountSettings } from './AccountSettings';
import { useAccountPreferences } from './useAccountPreferences';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { Button, TextField } from '../../components/ui';
import { AccountNotes, type WorkspaceRequest } from './AccountNotes';
import { accountBrowserScope } from './accountBrowser';
import { accountFile, accountRequest, AccountRequestError, type AccountSession } from './accountRequest';
import styles from './Accounts.module.css';

const sessionEvent = 'knowra-account-session-change';
const expiryRetryDelay = 30_000;
const maxTimerDelay = 2_147_000_000;
const expired = (error: unknown) => error instanceof AccountRequestError && error.status === 401;
type ScheduledAccountSession = AccountSession & { checkAt: number };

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
  inactive: boolean;
  onExpired(): void;
  onActivity(session: AccountSession): void;
  onLogout(): void;
}
function Workspace({ session, scope, inactive, onExpired, onActivity, onLogout }: WorkspaceProps) {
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
  const { preferences, confirmed, update, pending, error, refresh } = useAccountPreferences(session.id, request);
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
        inert={inactive}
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
        {settingsOpen && !confirmed && !error && <p role="status">正在读取账号偏好…</p>}
        {error && (
          <p role="alert">
            {error} <Button onPress={() => void refresh()}>重新读取偏好</Button>
          </p>
        )}
        {settingsOpen && (
          <AccountSettings
            inactive={inactive}
            preferences={preferences}
            preferencesReadOnly={!confirmed}
            update={update}
            request={request}
          />
        )}
        {pending > 0 && <p role="status">正在保存账号偏好…</p>}
        <div hidden={settingsOpen}>
          <AccountNotes request={request} readFile={readFile} sidebarOpen={sidebarOpen} revision={workspaceRevision} />
        </div>
      </div>
    </ScopedAppearanceProvider>
  );
}

export function AccountEntry() {
  const [session, setSession] = useState<ScheduledAccountSession | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [checkFailed, setCheckFailed] = useState(false);
  const [checking, setChecking] = useState(false);
  const page = useRef<HTMLElement>(null);
  const [verified, markVerified] = useState(0);
  const pauseWorkspace = useCallback(() => {
    page.current?.setAttribute('data-checking', '');
    setChecking(true);
  }, []);
  const resumeWorkspace = useCallback(() => {
    if (!document.hidden) {
      setChecking(false);
      markVerified(value => value + 1);
    }
  }, []);
  useLayoutEffect(() => {
    if (verified && !document.hidden) page.current?.removeAttribute('data-checking');
  }, [verified]);
  const current = useRef<AccountSession | null>(null);
  const scope = useRef(new AbortController());
  const operation = useRef(new AbortController());
  const loggingOut = useRef<{ session: AccountSession; browserScope?: string | null } | null>(null);
  const signingIn = useRef(false);
  const accept = useCallback((next: AccountSession | null, minimumDelay = 0) => {
    if (!next || current.current?.sessionId !== next.sessionId) {
      scope.current.abort();
      scope.current = new AbortController();
    }
    current.current = next;
    const remaining =
      next && Number.isFinite(next.remainingMs) && next.remainingMs > 0 ? next.remainingMs : expiryRetryDelay;
    setSession(next && { ...next, checkAt: performance.now() + Math.max(remaining, minimumDelay) });
  }, []);
  const begin = useCallback(() => {
    operation.current.abort();
    operation.current = new AbortController();
    return operation.current.signal;
  }, []);
  const onExpired = useCallback(() => {
    accept(null);
    setCheckFailed(false);
    setReady(true);
    setError('登录已失效，请重新登录。');
  }, [accept]);
  const onActivity = useCallback(
    (next: AccountSession) => {
      if (current.current?.sessionId === next.sessionId && next.expiresAt > current.current.expiresAt) accept(next);
    },
    [accept]
  );
  const check = useCallback(
    async (trigger: 'foreground' | 'timer' = 'foreground') => {
      if (loggingOut.current || signingIn.current) return;
      const signal = begin();
      if (trigger === 'foreground') pauseWorkspace();
      try {
        const next = await accountRequest<AccountSession>('/api/auth/session', signal);
        const previous = current.current;
        const retry =
          trigger === 'timer' && previous?.sessionId === next.sessionId && previous.expiresAt === next.expiresAt;
        accept(next, retry ? expiryRetryDelay : 0);
        setCheckFailed(false);
        setError('');
        setReady(true);
        resumeWorkspace();
      } catch (e) {
        if (signal.aborted) return;
        if (expired(e)) {
          accept(null);
          setCheckFailed(false);
          setReady(true);
          setError('');
          resumeWorkspace();
        } else {
          pauseWorkspace();
          setCheckFailed(true);
          setReady(false);
          setError('无法确认登录状态，请重试。');
        }
      }
    },
    [accept, begin, pauseWorkspace, resumeWorkspace]
  );
  useEffect(() => {
    void check();
    const visibility = () => {
      if (document.hidden) pauseWorkspace();
      else void check();
    };
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) void check();
    };
    const changed = (event: StorageEvent) => {
      if (event.key === sessionEvent) void check();
    };
    window.addEventListener('pagehide', pauseWorkspace);
    window.addEventListener('pageshow', restored);
    window.addEventListener('storage', changed);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      scope.current.abort();
      scope.current = new AbortController();
      operation.current.abort();
      window.removeEventListener('pagehide', pauseWorkspace);
      window.removeEventListener('pageshow', restored);
      window.removeEventListener('storage', changed);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [check, pauseWorkspace]);
  useEffect(() => {
    if (!session) return;
    const delay = Math.min(maxTimerDelay, Math.max(0, session.checkAt - performance.now()));
    const timer = window.setTimeout(() => void check('timer'), delay);
    return () => window.clearTimeout(timer);
  }, [session, check]);
  async function signIn(mode: string, credentials: { username: string; password: string }) {
    if (signingIn.current) return;
    signingIn.current = true;
    const signal = begin();
    setBusy(true);
    setError('');
    try {
      const browserScope = await accountBrowserScope();
      const next = await accountRequest<AccountSession>('/api/auth/' + mode, signal, 'POST', undefined, credentials, {
        'X-Knowra-Browser': browserScope
      });
      if (browserScope !== (await accountBrowserScope())) {
        setError('本次登录已因浏览器退出而取消，请重新登录。');
        return;
      }
      signal.throwIfAborted();
      accept(next);
      setCheckFailed(false);
      setReady(true);
      resumeWorkspace();
      announceChange();
    } catch (e) {
      if (!signal.aborted) setError((e as Error).message);
    } finally {
      signingIn.current = false;
      if (!signal.aborted) setBusy(false);
    }
  }
  async function signOut() {
    const session = loggingOut.current?.session ?? current.current;
    if (!session) return;
    const pending = (loggingOut.current ??= { session });
    const signal = begin();
    accept(null);
    setCheckFailed(false);
    setReady(false);
    setError('');
    setBusy(true);
    try {
      pending.browserScope ??= await accountBrowserScope(true).catch(() => null);
      await accountRequest(
        '/api/auth/logout',
        signal,
        'POST',
        session.sessionId,
        undefined,
        pending.browserScope ? { 'X-Knowra-Browser': pending.browserScope } : undefined
      );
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
      {session && (
        <Workspace
          key={session.sessionId}
          session={session}
          scope={scope.current}
          inactive={checking}
          onActivity={onActivity}
          onExpired={onExpired}
          onLogout={() => void signOut()}
        />
      )}
      {!session && ready && (
        <CredentialsForm submit={(mode, input) => void signIn(mode, input)} disabled={busy} error={error} />
      )}
      {((!session && !ready) || checkFailed) && (
        <div role="status">
          {error || (loggingOut.current ? '正在退出…' : '正在确认登录状态…')}
          {error && <Button onPress={() => void (loggingOut.current ? signOut() : check())}>重试</Button>}
        </div>
      )}
    </main>
  );
}
