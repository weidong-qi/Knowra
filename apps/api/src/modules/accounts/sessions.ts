import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { createAppError } from '../../errors/app-error.ts';

export const inactivityWindow = 30 * 24 * 60 * 60 * 1000;
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
export interface WebSession {
  id: string;
  username: string;
  sessionId: string;
  expiresAt: number;
}

export function createWebSessions(db: DatabaseSync, now = Date.now) {
  db.exec(`CREATE TABLE IF NOT EXISTS web_sessions (
    token TEXT PRIMARY KEY, session_id TEXT UNIQUE NOT NULL, account_id TEXT NOT NULL REFERENCES accounts(id), last_used INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS web_sessions_last_used ON web_sessions(last_used);
  CREATE TABLE IF NOT EXISTS auth_attempts (bucket TEXT PRIMARY KEY, until INTEGER NOT NULL, attempts INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS auth_attempts_until ON auth_attempts(until);`);
  // 同一浏览器收到多个签发结果时以最近签发者为准，续期保持原签发顺序。
  const findCurrent = db.prepare(
    `SELECT s.token AS tokenHash, a.id, a.username, s.session_id AS sessionId, s.last_used + ? AS expiresAt
      FROM web_sessions s JOIN accounts a ON a.id=s.account_id
      WHERE s.token IN (SELECT value FROM json_each(?)) AND s.last_used>? AND a.state='ready'
      ORDER BY s.rowid DESC LIMIT 1`
  );
  const deleteSessions = db.prepare('DELETE FROM web_sessions WHERE token IN (SELECT value FROM json_each(?))');
  const tokenHashes = (tokens: string[]) => JSON.stringify(tokens.map(digest));
  function resolve(tokens: string[]) {
    if (!tokens.length) return null;
    const hashes = new Map(tokens.map(token => [digest(token), token]));
    const row = findCurrent.get(
      inactivityWindow,
      JSON.stringify([...hashes.keys()]),
      now() - inactivityWindow
    ) as unknown as (WebSession & { tokenHash: string }) | undefined;
    if (!row) return null;
    const { tokenHash, ...session } = row;
    return { token: hashes.get(tokenHash)!, session };
  }
  return {
    resolve,
    current: (token: string) => resolve([token])?.session ?? null,
    issue(id: string, previous: string[]) {
      const token = randomBytes(32).toString('base64url');
      const stamp = now();
      db.exec('BEGIN IMMEDIATE');
      try {
        deleteSessions.run(tokenHashes(previous));
        db.prepare('DELETE FROM web_sessions WHERE last_used<=?').run(stamp - inactivityWindow);
        db.prepare('INSERT INTO web_sessions VALUES (?,?,?,?)').run(digest(token), randomUUID(), id, stamp);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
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
    revoke(tokens: string[]) {
      deleteSessions.run(tokenHashes(tokens));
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
