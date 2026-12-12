import { randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createAppContext, configureLocalAi } from '../../app.factory.ts';
import { createAppError } from '../../errors/app-error.ts';
import { createFileDataStore } from '../../infrastructure/file-data-store.ts';

interface AccountRecord {
  id: string;
  username: string;
  password_hash: string;
  library_id: string;
  location: string;
  state: 'pending' | 'ready';
}

function deriveKey(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (error, key) =>
      error ? reject(error) : resolve(key)
    );
  });
}

export function normalizeUsername(value: string) {
  return value.normalize('NFKC').trim().toLowerCase();
}

export function readCredentials(input: unknown) {
  const body = input as { username?: unknown; password?: unknown } | null;
  const username = typeof body?.username === 'string' ? normalizeUsername(body.username) : '';
  if (!/^[\p{L}\p{N}_-]{1,64}$/u.test(username))
    throw createAppError('ACCOUNT_USERNAME_INVALID', '用户名可使用 1 至 64 个字母、汉字、数字、下划线或短横线。', 422);
  if (typeof body?.password !== 'string' || body.password.length < 8 || Buffer.byteLength(body.password) > 512)
    throw createAppError('ACCOUNT_PASSWORD_INVALID', '密码至少 8 个字符，最多 512 字节。', 422);
  return { username, password: body.password };
}

async function matchesPassword(password: string, stored?: string) {
  const [, salt, expected] = (stored ?? '').split('$');
  const actual = await deriveKey(password, salt ?? 'unregistered-account');
  return Boolean(expected && timingSafeEqual(actual, Buffer.from(expected, 'hex')));
}

export function createAccountDirectory(root: string, { providerFetch }: { providerFetch?: typeof fetch } = {}) {
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const configuredRoot = path.resolve(root);
  const canonicalRoot = fs.realpathSync(root);
  const libraryRoot = path.resolve(canonicalRoot, 'libraries');
  const databasePath = path.resolve(canonicalRoot, 'accounts.sqlite');
  if (!fs.existsSync(databasePath) && fs.existsSync(libraryRoot) && fs.readdirSync(libraryRoot).length)
    throw createAppError('ACCOUNT_DIRECTORY_MISSING', '账号目录缺失，请恢复账号目录。', 503);
  fs.mkdirSync(libraryRoot, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(databasePath);
  db.exec(`PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL,
      library_id TEXT UNIQUE NOT NULL, location TEXT UNIQUE NOT NULL,
      state TEXT NOT NULL CHECK (state IN ('pending','ready'))
    );`);

  function accountByName(username: string) {
    return db.prepare('SELECT * FROM accounts WHERE username=?').get(username) as unknown as AccountRecord | undefined;
  }

  function openLibrary(account: AccountRecord, directory = account.location, mustExist = true) {
    // macOS 的 /var 等系统别名可出现在旧绑定中。只规范化管理员配置的根，保留库内路径校验。
    if (directory.startsWith(configuredRoot + path.sep))
      directory = path.join(canonicalRoot, path.relative(configuredRoot, directory));
    const dataStore = createFileDataStore(path.join(directory, 'knowledge-base.json'), {
      mustExist,
      accountOwnerId: account.id
    });
    const context = createAppContext({
      ownerId: account.id,
      dataStore,
      storageRootDir: directory,
      uploadsDir: path.join(directory, 'uploads'),
      archiveDirectories: { exportsDir: path.join(directory, 'exports'), tempDir: path.join(directory, 'temp') },
      legacyUploadsDirs: []
    });
    if (mustExist && !dataStore.state.spaces.some(space => space.userId === account.id && space.defaultFlag))
      throw createAppError('ACCOUNT_LIBRARY_INVALID', '资料库与账号绑定不一致。', 503);
    return { context, dataStore, directory };
  }

  function provision(account: AccountRecord) {
    // 先提交目录预留，再在写锁内发布完整目录。进程在 rename 后退出时可认领原库。
    db.exec('BEGIN IMMEDIATE');
    try {
      const current = accountByName(account.username)!;
      if (current.state === 'ready') throw duplicate();
      if (!fs.existsSync(account.location)) {
        const staging = path.join(libraryRoot, '.building-' + account.library_id);
        // 这里仅清理本条待分配记录尚未发布的构建目录。
        fs.rmSync(staging, { recursive: true, force: true });
        fs.mkdirSync(staging, { mode: 0o700 });
        try {
          for (const child of ['uploads', 'exports', 'temp']) fs.mkdirSync(path.join(staging, child));
          openLibrary(account, staging, false).context.http.knowledge.createDefaultKnowledgeSpace();
          fs.renameSync(staging, account.location);
        } finally {
          fs.rmSync(staging, { recursive: true, force: true });
        }
      }
      openLibrary(account);
      db.prepare("UPDATE accounts SET state='ready' WHERE id=?").run(account.id);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function duplicate() {
    return createAppError('ACCOUNT_USERNAME_TAKEN', '该用户名已注册。', 409);
  }

  function readyAccount(accountId: string) {
    const account = db.prepare("SELECT * FROM accounts WHERE id=? AND state='ready'").get(accountId) as unknown as
      AccountRecord | undefined;
    if (!account) throw createAppError('ACCOUNT_NOT_FOUND', '账号不可用。', 404);
    return account;
  }

  return {
    db,
    close: () => db.close(),
    async register(input: unknown) {
      const { username, password } = readCredentials(input);
      const salt = randomBytes(16).toString('hex');
      const hash = 'scrypt-v1$' + salt + '$' + (await deriveKey(password, salt)).toString('hex');
      const libraryId = randomUUID();
      const reservation = db
        .prepare("INSERT INTO accounts VALUES (?,?,?,?,?,'pending') ON CONFLICT(username) DO NOTHING")
        .run(randomUUID(), username, hash, libraryId, path.join(libraryRoot, libraryId));
      const account = accountByName(username)!;
      if (
        !reservation.changes &&
        (account.state === 'ready' || !(await matchesPassword(password, account.password_hash)))
      )
        throw duplicate();
      provision(account);
      return { id: account.id, username };
    },
    async authenticate(input: unknown) {
      const { username, password } = readCredentials(input);
      const account = accountByName(username);
      if (!(await matchesPassword(password, account?.password_hash)) || account?.state !== 'ready')
        throw createAppError('ACCOUNT_INVALID_CREDENTIALS', '用户名或密码错误。', 401);
      return { id: account.id, username };
    },
    libraryFor(accountId: string) {
      return openLibrary(readyAccount(accountId)).context.http.knowledge;
    },
    openRuntime(accountId: string) {
      const account = readyAccount(accountId);
      const { context, dataStore, directory } = openLibrary(account);
      configureLocalAi(context, {
        dataStore,
        storageRootDir: directory,
        uploadsDir: path.join(directory, 'uploads'),
        ownerId: accountId,
        providerFetch,
        accountCredentialFile: path.resolve(canonicalRoot, 'credentials', account.id, 'model.json')
      });
      const { knowledge } = context.http;
      // 兼容个人工作区初版省略空间的快速新建，以及笔记列表默认返回摘要的约定。
      context.http.knowledge = {
        ...knowledge,
        createNote: input => knowledge.createNote({ ...input, spaceId: input?.spaceId ?? 'space-' + account.id }),
        listNotes: (query = {}) => knowledge.listNotes({ summaryOnly: true, ...query })
      };
      return {
        context,
        checkBinding() {
          const current = readyAccount(accountId);
          if (current.library_id !== account.library_id || current.location !== account.location)
            throw createAppError('ACCOUNT_LIBRARY_CHANGED', '资料库绑定已变更，请重新打开。', 409);
          dataStore.assertCurrentFile();
        }
      };
    }
  };
}
export type AccountDirectory = ReturnType<typeof createAccountDirectory>;
