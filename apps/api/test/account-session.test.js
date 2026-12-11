import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createV4WebServer } from '../../web/server/app.mjs';
import { createAccountDirectory } from '../src/modules/accounts/directory.ts';
import { createServer } from '../src/server.ts';
import { browserLoginWindow, createWebSessions, inactivityWindow } from '../src/modules/accounts/sessions.ts';

export const accountSessionTests = [
  {
    name: '账号网页会话按设备独立计时，第 29 天的访问续期，恰满 30 天到期且不能续期',
    async run() {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), 'knowra-web-sessions-'));
      let accounts = createAccountDirectory(root);
      let stamp = Date.UTC(2026, 0, 1);
      try {
        const { id } = await accounts.register({ username: 'user', password: 'synthetic-password' });
        let sessions = createWebSessions(accounts.db, () => stamp);
        const firstAttempt = sessions.beginBrowserLogin({ id: randomUUID(), generation: 0 });
        const secondAttempt = sessions.beginBrowserLogin({ id: randomUUID(), generation: 0 });
        const first = sessions.issue(id, [], firstAttempt);
        const second = sessions.issue(id, [], secondAttempt);
        sessions.finishBrowserLogin(firstAttempt);
        sessions.finishBrowserLogin(secondAttempt);
        assert.equal(sessions.resolve([second, first]).token, second);
        assert.equal(sessions.resolve([first, second]).token, second);
        accounts.close();
        accounts = createAccountDirectory(root);
        sessions = createWebSessions(accounts.db, () => stamp);
        stamp += inactivityWindow - 86_400_000;
        assert.equal(sessions.current(second).id, id);
        assert.equal(sessions.touch(first), true);
        stamp += 86_400_000;
        assert.equal(sessions.current(second), null);
        assert.equal(sessions.touch(second), false);
        assert.equal(sessions.current(first).id, id);
        stamp += inactivityWindow - 86_400_000;
        assert.equal(sessions.current(first), null);
        sessions.checkAttempts('sample', 1);
        assert.throws(() => sessions.checkAttempts('sample', 1), { code: 'ACCOUNT_RATE_LIMIT' });
        stamp += 15 * 60_000;
        sessions.checkAttempts('sample', 1);
      } finally {
        accounts.close();
        fs.rmSync(root, { recursive: true, force: true });
      }
    }
  },
  {
    name: '仅为已知登录保留退出记录，重试不会延期，旧记录和过期登录尝试随认证清理',
    async run() {
      const db = new DatabaseSync(':memory:');
      let stamp = Date.UTC(2026, 0, 1);
      try {
        db.exec(`CREATE TABLE accounts (id TEXT PRIMARY KEY, username TEXT, state TEXT);
          INSERT INTO accounts VALUES ('user','用户','ready');
          CREATE TABLE web_browser_logouts (browser_hash TEXT PRIMARY KEY, generation INTEGER NOT NULL);`);
        const legacyId = randomUUID();
        db.prepare('INSERT INTO web_browser_logouts VALUES (?,?)').run(
          createHash('sha256').update(legacyId).digest('hex'),
          0
        );
        const sessions = createWebSessions(db, () => stamp);
        const scope = { id: randomUUID(), generation: 0 };
        assert.throws(() => sessions.beginBrowserLogin({ id: legacyId, generation: 0 }), {
          code: 'ACCOUNT_LOGIN_CANCELLED'
        });
        assert.equal(sessions.revoke(undefined, scope), false);
        const attempt = sessions.beginBrowserLogin(scope);
        assert.equal(sessions.revoke(undefined, scope), true);
        assert.throws(() => sessions.issue('user', [], attempt), { code: 'ACCOUNT_LOGIN_CANCELLED' });
        const expiry = stamp + browserLoginWindow;
        stamp += browserLoginWindow / 2;
        assert.equal(sessions.revoke(undefined, scope), true);
        assert.deepEqual(
          db
            .prepare('SELECT expires_at FROM web_browser_logouts')
            .all()
            .map(row => row.expires_at),
          [expiry, expiry]
        );
        stamp = expiry;
        const fresh = sessions.beginBrowserLogin({ ...scope, generation: 1 });
        assert.equal(db.prepare('SELECT count(*) AS count FROM web_browser_logouts').get().count, 0);
        assert.equal(db.prepare('SELECT count(*) AS count FROM web_browser_login_attempts').get().count, 1);
        assert.equal(sessions.revoke(undefined, scope), false);
        assert.throws(() => sessions.issue('user', [], attempt), { code: 'ACCOUNT_LOGIN_CANCELLED' });
        assert.equal(sessions.current(sessions.issue('user', [], fresh)).id, 'user');
        sessions.finishBrowserLogin(fresh);
      } finally {
        db.close();
      }
    }
  },
  {
    name: '网页账号使用持久 Cookie、来源校验和可撤销会话；后台请求不续期',
    async run() {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), 'knowra-auth-http-'));
      const accounts = createAccountDirectory(root);
      let stamp = Date.now();
      const server = createServer({ accounts, now: () => stamp });
      try {
        server.listen(0, '127.0.0.1');
        await once(server, 'listening');
        const base = 'http://127.0.0.1:' + server.address().port;
        const input = { username: '甲', password: 'synthetic-password' };
        const browser = randomUUID();
        let generation = 0;
        const post = (route, body, headers = {}) =>
          fetch(base + route, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(['/api/auth/register', '/api/auth/login'].includes(route)
                ? { 'x-knowra-browser': `${browser}:${generation}` }
                : {}),
              ...headers
            },
            body: JSON.stringify(body)
          });
        assert.equal((await post('/api/auth/register', input, { origin: 'https://foreign.invalid' })).status, 403);
        const registration = await post('/api/auth/register', input);
        assert.equal(registration.status, 201);
        const session = (await registration.json()).data;
        const cookie = registration.headers.get('set-cookie');
        for (const flag of [
          `__Host-knowra_session-${session.sessionId}=`,
          'Path=/',
          'HttpOnly',
          'Secure',
          'SameSite=Lax',
          'Max-Age=2592000'
        ])
          assert.ok(cookie.includes(flag));
        const headers = { cookie: cookie.split(';')[0], 'x-knowra-session': session.sessionId };
        assert.equal((await post('/api/auth/register', input)).status, 409);
        assert.equal((await post('/api/auth/login', { ...input, password: 'incorrect-password' })).status, 401);
        assert.equal((await fetch(base + '/api/knowledge/notes')).status, 401);
        stamp += 10_000;
        assert.equal(
          (await post('/api/knowledge/notes', { title: '第一篇', rawMarkdown: '合成资料' }, headers)).status,
          201
        );
        assert.equal((await (await fetch(base + '/api/sync/status', { headers })).json()).data.ownerId, session.id);
        const unchanged = (await (await fetch(base + '/api/auth/session', { headers })).json()).data;
        assert.equal(session.remainingMs, inactivityWindow);
        assert.equal(unchanged.expiresAt, session.expiresAt);
        assert.equal(unchanged.remainingMs, inactivityWindow - 10_000);
        const activity = await post('/api/auth/activity', {}, headers);
        assert.equal(activity.status, 200);
        assert.equal((await activity.json()).data.remainingMs, inactivityWindow);
        assert.equal((await post('/api/auth/logout', {}, { ...headers, 'x-knowra-session': 'stale' })).status, 401);
        assert.equal((await post('/api/auth/logout', {}, headers)).status, 200);
        assert.equal((await fetch(base + '/api/auth/session', { headers })).status, 401);
        assert.equal((await post('/api/auth/activity', {}, headers)).status, 401);
        generation += 1;
        const login = await post('/api/auth/login', input, { cookie: headers.cookie });
        assert.equal(login.status, 200);
        const signedIn = (await login.json()).data;
        assert.equal(signedIn.remainingMs, inactivityWindow);
        const browserCookies = new Map();
        function applyCookies(response) {
          for (const value of response.headers.getSetCookie()) {
            const [name, token] = value.split(';')[0].split('=');
            if (token) browserCookies.set(name, token);
            else browserCookies.delete(name);
          }
        }
        applyCookies(registration);
        applyCookies(login);
        applyCookies(activity); // 先处理新登录，再处理旧活动响应。
        const cookieHeader = () => [...browserCookies].map(([name, token]) => name + '=' + token).join('; ');
        const current = () => fetch(base + '/api/auth/session', { headers: { cookie: cookieHeader() } });
        assert.equal((await (await current()).json()).data.sessionId, signedIn.sessionId);
        const logout = await post(
          '/api/auth/logout',
          {},
          { cookie: cookieHeader(), 'x-knowra-session': signedIn.sessionId }
        );
        assert.equal(logout.status, 200);
        applyCookies(logout);
        applyCookies(activity);
        assert.equal((await current()).status, 401);
      } finally {
        if (server.listening) {
          await new Promise(resolve => server.close(resolve));
        }
        await server.closeAi();
        accounts.close();
        fs.rmSync(root, { recursive: true, force: true });
      }
    }
  },
  {
    name: '退出使同浏览器的迟到登录及旧代请求失效，保留其他设备和之后的登录',
    async run() {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), 'knowra-auth-logout-'));
      const accounts = createAccountDirectory(root);
      const credentials = { username: '用户', password: 'synthetic-password' };
      let hold = false;
      let finish;
      let entered;
      const waiting = new Promise(resolve => (entered = resolve));
      const resume = new Promise(resolve => (finish = resolve));
      const server = createServer({
        accounts: {
          ...accounts,
          async authenticate(input) {
            if (hold) {
              entered();
              await resume;
            }
            return accounts.authenticate(input);
          }
        }
      });
      try {
        await accounts.register(credentials);
        server.listen(0, '127.0.0.1');
        await once(server, 'listening');
        const base = 'http://127.0.0.1:' + server.address().port;
        const browser = randomUUID();
        const old = browser + ':0';
        const post = (path, scope, body, headers = {}) =>
          fetch(base + '/api/auth/' + path, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-knowra-browser': scope, ...headers },
            body: JSON.stringify(body)
          });
        const login = scope => post('login', scope, credentials);
        assert.equal((await post('logout', randomUUID() + ':0', {})).status, 401);
        assert.equal(accounts.db.prepare('SELECT count(*) AS count FROM web_browser_logouts').get().count, 0);
        const [first, delayed, other] = await Promise.all([login(old), login(old), login(randomUUID() + ':0')]);
        for (const result of [first, delayed, other]) assert.equal(result.status, 200);
        assert.equal((await post('logout', browser + ':1', {})).status, 401);
        const cookie = result => result.headers.getSetCookie().at(-1).split(';')[0];
        const status = async result =>
          (await fetch(base + '/api/auth/session', { headers: { cookie: cookie(result) } })).status;
        const logoutHeaders = { cookie: cookie(first), 'x-knowra-session': (await first.json()).data.sessionId };
        hold = true;
        const inFlight = login(old);
        await Promise.race([
          waiting,
          inFlight.then(() => {
            throw new Error('登录请求应等待凭据校验');
          })
        ]);
        assert.equal((await post('logout', old, {}, logoutHeaders)).status, 200);
        hold = false;
        finish();
        assert.equal((await inFlight).status, 409);
        assert.equal((await login(old)).status, 409);
        assert.equal(await status(delayed), 401);
        assert.equal(await status(other), 200);

        const next = await login(browser + ':1');
        assert.equal(next.status, 200);
        const repeated = await post('logout', old, {}, { ...logoutHeaders, cookie: cookie(next) });
        assert.equal(repeated.status, 200);
        assert.deepEqual(repeated.headers.getSetCookie(), []);
        assert.equal(await status(next), 200);
      } finally {
        finish();
        if (server.listening) await new Promise(resolve => server.close(resolve));
        accounts.close();
        fs.rmSync(root, { recursive: true, force: true });
      }
    }
  },
  {
    name: '同源代理为不同访客分配认证限流额度并覆盖客户端自报地址',
    async run() {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), 'knowra-auth-source-'));
      const accounts = createAccountDirectory(root);
      const api = createServer({ accounts, trustAccountProxy: true });
      const web = createV4WebServer({
        distRoot: root,
        getApiOrigin: () => 'http://127.0.0.1:' + api.address().port,
        personalAccounts: true,
        trustProxy: true
      });
      try {
        for (const server of [api, web]) {
          server.listen(0, '127.0.0.1');
          await once(server, 'listening');
        }
        const post = (address, reported) =>
          fetch('http://127.0.0.1:' + web.address().port + '/api/auth/login', {
            method: 'POST',
            headers: { 'x-real-ip': address, 'x-knowra-client-ip': reported }
          });
        assert.equal((await post('192.0.2.1', '192.0.2.2')).status, 422);
        accounts.db.prepare('UPDATE auth_attempts SET attempts=120').run();
        assert.equal((await post('192.0.2.1', '192.0.2.3')).status, 429);
        assert.equal((await post('192.0.2.2', '192.0.2.1')).status, 422);
      } finally {
        for (const server of [web, api]) {
          if (server.listening) await new Promise(resolve => server.close(resolve));
        }
        accounts.close();
        fs.rmSync(root, { recursive: true, force: true });
      }
    }
  }
];
