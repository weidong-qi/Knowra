import type { DatabaseSync } from 'node:sqlite';
import {
  readAccountPreferences,
  validPreferencePatch,
  type SavedPreferences
} from '@study-accelerator/shared/account-preferences';
import { createAppError } from '../../errors/app-error.ts';

export function createAccountPreferences(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS account_preferences (
    account_id TEXT PRIMARY KEY REFERENCES accounts(id), settings TEXT NOT NULL, revision INTEGER NOT NULL
  )`);
  const lookup = db.prepare('SELECT settings,revision FROM account_preferences WHERE account_id=?');
  // SQLite 在同一写事务中合并 JSON 叶子并返回版本，保留另一设备刚保存的其他字段。
  const patch = db.prepare(`INSERT INTO account_preferences(account_id,settings,revision) VALUES (?, ?, 1)
    ON CONFLICT(account_id) DO UPDATE SET settings=json_patch(account_preferences.settings,excluded.settings),
    revision=account_preferences.revision+1 RETURNING settings,revision`);
  function view(row: ReturnType<typeof lookup.get>): SavedPreferences {
    return {
      revision: Number(row?.revision ?? 0),
      preferences: readAccountPreferences(row ? JSON.parse(String(row.settings)) : null)
    };
  }
  return {
    read(accountId: string) {
      return view(lookup.get(accountId));
    },
    update(accountId: string, input: unknown) {
      if (!validPreferencePatch(input))
        throw createAppError('ACCOUNT_PREFERENCES_INVALID', '账号偏好包含无效的字段或取值。', 422);
      return view(patch.get(accountId, JSON.stringify(input)));
    }
  };
}
