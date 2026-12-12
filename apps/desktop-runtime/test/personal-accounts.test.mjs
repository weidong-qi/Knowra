import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { withAccounts } from '../../api/test/account-workspace.test.js';
import { startAccountHost } from '../src/account-host.mjs';

test('离线重开、换号、回执丢失及失效重登只操作所属账号的 SQLite 队列', async () => {
  await withAccounts(async (a, b, { origin }) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'knowra-mac-accounts-'));
    const dataDirectory = path.join(root, 'profiles');
    const prefs = '/api/account/preferences';
    const notes = '/api/knowledge/notes';
    const sync = '/api/desktop-account/sync';
    const session = '/api/auth/session';
    let stored = null,
      host,
      cookie,
      marker,
      online = false,
      loseAck = false;
    const batches = [];
    const receipts = [];
    const vault = {
      read: () => structuredClone(stored),
      write: value => {
        stored = structuredClone(value);
      }
    };
    async function start() {
      host = await startAccountHost({
        dataDirectory,
        distRoot: root,
        serverUrl: origin,
        vault,
        autoSync: false,
        fetcher: async (url, options) => {
          if (!online) throw new TypeError('测试断网');
          const response = await fetch(url, options);
          if (url.includes('/api/sync/operation-receipt?')) receipts.push(new URL(url).searchParams.get('operationId'));
          if (url.endsWith('/api/sync/batch') && response.ok) {
            batches.push(JSON.parse(options.body).operationId);
            if (loseAck) {
              const failure = loseAck;
              loseAck = false;
              const bytes = new Uint8Array(await response.arrayBuffer());
              if (failure === 'truncated') {
                assert.equal(response.status, 200);
                const body = new ReadableStream({
                  start(controller) {
                    controller.enqueue(bytes.slice(0, Math.floor(bytes.length / 2)));
                  },
                  pull(controller) {
                    controller.error(new TypeError('读取批次响应体时连接中断'));
                  }
                });
                return new Response(body, { status: response.status, headers: response.headers });
              }
              if (failure === 'proxy') return new Response('Internal Server Error', { status: 500 });
              throw new TypeError('测试回执中断');
            }
          }
          return response;
        }
      });
      const claim = await fetch(host.launchUrl, { redirect: 'manual' });
      cookie = claim.headers.get('set-cookie').split(';')[0];
    }
    function call(route, method = 'GET', body, binding = marker) {
      return fetch(host.origin + route, {
        method,
        headers: { cookie, ...(binding ? { 'X-Knowra-Session': binding } : {}), 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body)
      });
    }
    async function data(route, method, body) {
      const response = await call(route, method, body);
      const parsed = await response.json();
      assert.ok(response.ok, route + ': ' + JSON.stringify(parsed.error));
      return parsed.data;
    }
    async function login(username) {
      const user = await data('/api/auth/login', 'POST', { username, password: 'synthetic-password' });
      marker = user.sessionId;
      assert.equal(user.remainingMs, 30 * 86_400_000);
      assert.ok(!JSON.stringify(user).includes(stored.active.token));
    }
    try {
      await start();
      assert.equal((await call(session)).status, 401);
      assert.equal(
        (await call('/api/auth/login', 'POST', { username: '甲', password: 'synthetic-password' })).status,
        503
      );
      assert.equal(fs.readdirSync(dataDirectory).filter(name => !name.endsWith('lock')).length, 0);
      online = true;
      await login('甲');
      const aSettings = await a.data(prefs, 'PATCH', { noteFontSize: 19 });
      assert.deepEqual(await data(prefs), aSettings);
      online = false;
      const note = await data(notes, 'POST', { title: '离线资料甲', rawMarkdown: '离线修改' });
      assert.ok((await data(sync)).pendingEntities > 0);
      await host.close();
      host = null;
      await start();
      const restored = await data(session);
      assert.equal(restored.id, a.id);
      assert.notEqual(restored.sessionId, marker);
      marker = restored.sessionId;
      assert.equal((await data(notes + '/' + note.id)).rawMarkdown, '离线修改');
      assert.deepEqual(await data(prefs), { ...aSettings, source: 'cache' });
      const oldMarker = marker;
      await data('/api/auth/logout', 'POST');
      assert.equal((await call(notes)).status, 401);
      online = true;
      await login('乙');
      assert.deepEqual(await data(notes), []);
      assert.equal((await call(notes, 'GET', undefined, oldMarker)).status, 401);
      await data(sync, 'POST');
      assert.deepEqual(await b.data(notes), []);
      assert.deepEqual(await a.data(notes), []);
      await data('/api/auth/logout', 'POST');
      await login('甲');
      const before = batches.length;
      loseAck = true;
      assert.equal((await data(sync, 'POST')).safetyPaused, true);
      assert.equal((await data(sync, 'POST')).phase, 'synced');
      assert.equal(batches.length, before + 1);
      assert.equal((await a.data(notes)).filter(item => item.id === note.id).length, 1);
      await a.data('/api/account/devices/' + stored.active.deviceId, 'DELETE');
      await data(notes, 'POST', { title: '凭据失效时保存', rawMarkdown: '仍在本机' });
      assert.equal((await data(sync, 'POST')).phase, 'auth-required');
      assert.ok((await data(sync)).pendingEntities > 0);
      assert.equal(
        (await call('/api/auth/reauth', 'POST', { username: '乙', password: 'synthetic-password' })).status,
        409
      );
      await data('/api/auth/reauth', 'POST', { username: '甲', password: 'synthetic-password' });
      assert.equal((await data(sync)).pendingEntities, 0);
      assert.equal((await a.data(notes)).length, 2);
      for (const failure of ['proxy', 'truncated']) {
        const beforeUpload = batches.length;
        const committed = await data(notes, 'POST', { title: '代理丢失响应-' + failure, rawMarkdown: '已提交' });
        loseAck = failure;
        assert.equal((await data(sync, 'POST')).safetyPaused, true);
        assert.equal((await a.data(notes + '/' + committed.id)).rawMarkdown, '已提交');
        const operationId = batches[beforeUpload];
        assert.ok(operationId);
        const following = await data(notes, 'POST', { title: '后续修改-' + failure, rawMarkdown: '等待同步' });
        const recovered = await data(sync, 'POST');
        assert.equal(recovered.phase, 'synced');
        assert.equal(recovered.pendingEntities, 0);
        assert.equal(receipts.at(-1), operationId);
        assert.equal(batches.filter(id => id === operationId).length, 1);
        assert.equal((await a.data(notes + '/' + following.id)).rawMarkdown, '等待同步');
      }
      assert.deepEqual(await b.data(notes), []);
    } finally {
      await host?.close();
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
