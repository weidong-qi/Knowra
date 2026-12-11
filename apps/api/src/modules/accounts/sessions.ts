import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { createAppError } from '../../errors/app-error.ts';

export const inactivityWindow = 30 * 24 * 60 * 60 * 1000;
export const browserLoginWindow = 15 * 60_000;
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
export interface WebSession {
  id: string;
  username: string;
  sessionId: string;
  expiresAt: number;
  remainingMs: number;
}
export interface BrowserLogin {
  id: string;
  generation: number;
}

export function createWebSessions(db: DatabaseSync, now = Date.now) {
  db.exec(`CREATE TABLE IF NOT EXISTS web_sessions (
    token TEXT PRIMARY KEY, session_id TEXT UNIQUE NOT NULL, account_id TEXT NOT NULL REFERENCES accounts(id), last_used INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS web_sessions_last_used ON web_sessions(last_used);
  CREATE TABLE IF NOT EXISTS web_browser_sessions (
    token TEXT PRIMARY KEY REFERENCES web_sessions(token) ON DELETE CASCADE, browser_hash TEXT NOT NULL, generation INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS web_browser_sessions_generation ON web_browser_sessions(browser_hash, generation);
  CREATE TABLE IF NOT EXISTS web_browser_logouts (
    browser_hash TEXT PRIMARY KEY, generation INTEGER NOT NULL, expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS web_browser_login_attempts (
    id TEXT PRIMARY KEY, browser_hash TEXT NOT NULL, generation INTEGER NOT NULL, expires_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS web_browser_login_attempts_scope ON web_browser_login_attempts(browser_hash, generation);
  CREATE INDEX IF NOT EXISTS web_browser_login_attempts_expiry ON web_browser_login_attempts(expires_at);
  CREATE TABLE IF NOT EXISTS auth_attempts (bucket TEXT PRIMARY KEY, until INTEGER NOT NULL, attempts INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS auth_attempts_until ON auth_attempts(until);`);
  // 同一浏览器收到多个签发结果时以最近签发者为准，续期保持原签发顺序。
  const findCurrent = db.prepare(
    `SELECT s.token AS tokenHash, a.id, a.username, s.session_id AS sessionId, s.last_used + ? AS expiresAt
      FROM web_sessions s JOIN accounts a ON a.id=s.account_id
      WHERE s.token IN (SELECT value FROM json_each(?)) AND s.last_used>? AND a.state='ready'
        AND (? IS NULL OR s.session_id=?)
      ORDER BY s.rowid DESC LIMIT 1`
  );
  const deleteSessions = db.prepare('DELETE FROM web_sessions WHERE token IN (SELECT value FROM json_each(?))');
  const tokenHashes = (tokens: string[]) => JSON.stringify(tokens.map(digest));
  function resolve(tokens: string[], sessionId: string | null = null) {
    if (!tokens.length) return null;
    const hashes = new Map(tokens.map(token => [digest(token), token]));
    const stamp = now();
    const row = findCurrent.get(
      inactivityWindow,
      JSON.stringify([...hashes.keys()]),
      stamp - inactivityWindow,
      sessionId,
      sessionId
    ) as unknown as (Omit<WebSession, 'remainingMs'> & { tokenHash: string }) | undefined;
    if (!row) return null;
    const { tokenHash, ...session } = row;
    return { token: hashes.get(tokenHash)!, session: { ...session, remainingMs: session.expiresAt - stamp } };
  }
  function transaction<T>(change: () => T): T {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = change();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  function pruneBrowserState(stamp: number) {
    db.prepare('DELETE FROM web_browser_logouts WHERE expires_at<=?').run(stamp);
    db.prepare('DELETE FROM web_browser_login_attempts WHERE expires_at<=?').run(stamp);
  }
  transaction(() => {
    const columns = db.prepare('PRAGMA table_info(web_browser_logouts)').all();
    const stamp = now();
    if (!columns.some(column => column.name === 'expires_at')) {
      db.exec('ALTER TABLE web_browser_logouts ADD COLUMN expires_at INTEGER NOT NULL DEFAULT 0');
      db.prepare('UPDATE web_browser_logouts SET expires_at=?').run(stamp + browserLoginWindow);
    }
    db.exec('CREATE INDEX IF NOT EXISTS web_browser_logouts_expiry ON web_browser_logouts(expires_at)');
    pruneBrowserState(stamp);
  });
  function loginCancelled() {
    return createAppError('ACCOUNT_LOGIN_CANCELLED', '本次登录已取消或超时，请重新登录。', 409);
  }
  function isBrowserLoginClosed(browserHash: string, generation: number, stamp: number) {
    return !!db
      .prepare('SELECT 1 FROM web_browser_logouts WHERE browser_hash=? AND generation>=? AND expires_at>?')
      .get(browserHash, generation, stamp);
  }
  function isKnownBrowserLogin(browserHash: string, generation: number, stamp: number) {
    return !!db
      .prepare(
        `SELECT 1 WHERE EXISTS (
        SELECT 1 FROM web_browser_sessions b JOIN web_sessions s ON s.token=b.token
        WHERE b.browser_hash=? AND b.generation=? AND s.last_used>?
      ) OR EXISTS (
        SELECT 1 FROM web_browser_login_attempts WHERE browser_hash=? AND generation=? AND expires_at>?
      )`
      )
      .get(browserHash, generation, stamp - inactivityWindow, browserHash, generation, stamp);
  }
  function closeBrowserLogin(browserHash: string, generation: number, stamp: number) {
    if (!isBrowserLoginClosed(browserHash, generation, stamp)) {
      db.prepare(
        `INSERT INTO web_browser_logouts (browser_hash, generation, expires_at) VALUES (?,?,?)
         ON CONFLICT(browser_hash) DO UPDATE SET generation=excluded.generation, expires_at=excluded.expires_at`
      ).run(browserHash, generation, stamp + browserLoginWindow);
    }
    db.prepare(
      'DELETE FROM web_sessions WHERE token IN (SELECT token FROM web_browser_sessions WHERE browser_hash=? AND generation<=?)'
    ).run(browserHash, generation);
  }
  return {
    resolve,
    current: (token: string) => resolve([token])?.session ?? null,
    beginBrowserLogin(browser: BrowserLogin) {
      return transaction(() => {
        const stamp = now();
        const browserHash = digest(browser.id);
        if (isBrowserLoginClosed(browserHash, browser.generation, stamp)) throw loginCancelled();
        pruneBrowserState(stamp);
        const attemptId = randomUUID();
        db.prepare('INSERT INTO web_browser_login_attempts VALUES (?,?,?,?)').run(
          attemptId,
          browserHash,
          browser.generation,
          stamp + browserLoginWindow
        );
        return attemptId;
      });
    },
    finishBrowserLogin(attemptId: string) {
      db.prepare('DELETE FROM web_browser_login_attempts WHERE id=?').run(attemptId);
    },
    issue(id: string, previous: string[], attemptId: string) {
      const token = randomBytes(32).toString('base64url');
      transaction(() => {
        const stamp = now();
        const attempt = db
          .prepare('SELECT browser_hash, generation FROM web_browser_login_attempts WHERE id=? AND expires_at>?')
          .get(attemptId, stamp);
        if (!attempt) throw loginCancelled();
        const browserHash = String(attempt.browser_hash);
        const generation = Number(attempt.generation);
        if (isBrowserLoginClosed(browserHash, generation, stamp)) throw loginCancelled();
        deleteSessions.run(tokenHashes(previous));
        db.prepare('DELETE FROM web_sessions WHERE last_used<=?').run(stamp - inactivityWindow);
        db.prepare('INSERT INTO web_sessions VALUES (?,?,?,?)').run(digest(token), randomUUID(), id, stamp);
        db.prepare('INSERT INTO web_browser_sessions VALUES (?,?,?)').run(digest(token), browserHash, generation);
      });
      return token;
    },
    touch(token: string) {
      const stamp = now();
      return (
        db
          .prepare('UPDATE web_sessions SET last_used=? WHERE token=? AND last_used>?')
          .run(stamp, digest(token), stamp - inactivityWindow).changes === 1
      );
    },
    revoke(token: string | undefined, browser: BrowserLogin | null) {
      const browserHash = browser ? digest(browser.id) : null;
      const stamp = now();
      if (!token) {
        if (!browser || !browserHash) return false;
        if (isBrowserLoginClosed(browserHash, browser.generation, stamp)) return true;
        if (!isKnownBrowserLogin(browserHash, browser.generation, stamp)) return false;
      }
      return transaction(() => {
        const stamp = now();
        const known = browser && browserHash && isKnownBrowserLogin(browserHash, browser.generation, stamp);
        const closed = browser && browserHash && isBrowserLoginClosed(browserHash, browser.generation, stamp);
        if (!token && !known) return !!closed;
        pruneBrowserState(stamp);
        if (browser && browserHash && known) closeBrowserLogin(browserHash, browser.generation, stamp);
        if (token) {
          const tokenHash = digest(token);
          const bound = db
            .prepare('SELECT browser_hash, generation FROM web_browser_sessions WHERE token=?')
            .get(tokenHash);
          if (bound) closeBrowserLogin(String(bound.browser_hash), Number(bound.generation), stamp);
          db.prepare('DELETE FROM web_sessions WHERE token=?').run(tokenHash);
        }
        return true;
      });
    },
    checkAttempts(key: string, limit: number) {
      const stamp = now();
      db.prepare('DELETE FROM auth_attempts WHERE until<=?').run(stamp);
      const row = db
        .prepare(
          `INSERT INTO auth_attempts VALUES (?,?,1) ON CONFLICT(bucket) DO UPDATE SET
        attempts=attempts+1 RETURNING attempts`
        )
        .get(digest(key), stamp + 15 * 60_000);
      if (Number(row?.attempts) > limit) throw createAppError('ACCOUNT_RATE_LIMIT', '尝试过于频繁，请稍后再试。', 429);
    }
  };
}
