import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { createAccountDirectory } from '../src/modules/accounts/directory.ts';
import { createServer } from '../src/server.ts';
import { createWebSessions, inactivityWindow } from '../src/modules/accounts/sessions.ts';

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
        const first = sessions.issue(id, '');
        const second = sessions.issue(id, '');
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
        const post = (route, body, headers = {}) =>
          fetch(base + route, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...headers },
            body: JSON.stringify(body)
          });
        assert.equal((await post('/api/auth/register', input, { origin: 'https://foreign.invalid' })).status, 403);
        const registration = await post('/api/auth/register', input);
        assert.equal(registration.status, 201);
        const session = (await registration.json()).data;
        const cookie = registration.headers.get('set-cookie');
        for (const flag of [
          '__Host-knowra_session=',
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
        assert.equal(
          (await (await fetch(base + '/api/auth/session', { headers })).json()).data.expiresAt,
          session.expiresAt
        );
        assert.equal((await post('/api/auth/activity', {}, headers)).status, 200);
        assert.equal((await post('/api/auth/logout', {}, { ...headers, 'x-knowra-session': 'stale' })).status, 401);
        assert.equal((await post('/api/auth/logout', {}, headers)).status, 200);
        assert.equal((await fetch(base + '/api/auth/session', { headers })).status, 401);
        assert.equal((await post('/api/auth/activity', {}, headers)).status, 401);
      } finally {
        if (server.listening) {
          await new Promise(resolve => server.close(resolve));
        }
        await server.closeAi();
        accounts.close();
        fs.rmSync(root, { recursive: true, force: true });
      }
    }
  }
];
