import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { createAppError } from '../../errors/app-error.ts';

const lifetime = 30 * 24 * 60 * 60 * 1000;
const digest = (token: string) => createHash('sha256').update(token).digest('hex');

export function createDeviceCredentials(db: DatabaseSync, now = Date.now) {
  db.exec(`CREATE TABLE IF NOT EXISTS account_devices (
    id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id), digest TEXT UNIQUE NOT NULL, expires_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS account_devices_owner ON account_devices(account_id);`);
  return {
    issue(accountId: string) {
      const token = randomBytes(32).toString('base64url');
      const deviceId = randomUUID();
      const expiresAt = now() + lifetime;
      db.prepare('DELETE FROM account_devices WHERE expires_at<=?').run(now());
      db.prepare('INSERT INTO account_devices VALUES (?,?,?,?)').run(deviceId, accountId, digest(token), expiresAt);
      return { deviceId, token, expiresAt };
    },
    require(token: unknown, owner: unknown) {
      const row =
        typeof token === 'string' &&
        typeof owner === 'string' &&
        db
          .prepare(
            `SELECT d.id FROM account_devices d JOIN accounts a ON a.id=d.account_id
         WHERE d.digest=? AND d.account_id=? AND d.expires_at>? AND a.state='ready'`
          )
          .get(digest(token), owner, now());
      if (!row) throw createAppError('DEVICE_LOGIN_REQUIRED', '设备登录已失效，请重新认证。', 401);
      return { id: owner as string, deviceId: String(row.id) };
    },
    renewActive(deviceId: string) {
      const stamp = now();
      db.prepare('UPDATE account_devices SET expires_at=? WHERE id=? AND expires_at<?').run(
        stamp + lifetime,
        deviceId,
        stamp + lifetime - 86400000
      );
    },
    renew(deviceId: string) {
      const expiresAt = now() + lifetime;
      db.prepare('UPDATE account_devices SET expires_at=? WHERE id=?').run(expiresAt, deviceId);
      return { expiresAt };
    },
    list(owner: string) {
      return db
        .prepare(
          'SELECT id AS deviceId, expires_at AS expiresAt FROM account_devices WHERE account_id=? AND expires_at>? ORDER BY expires_at DESC'
        )
        .all(owner, now());
    },
    revoke(owner: string, id: string) {
      db.prepare('DELETE FROM account_devices WHERE account_id=? AND id=?').run(owner, id);
    }
  };
}
