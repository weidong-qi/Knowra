import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { createAccountWorkspacePool } from '../src/modules/accounts/workspace-pool.ts';
import { syncContract, syncContractQuery } from '../src/modules/sync/protocol-contract.ts';
import { createServer } from '../src/server.ts';
import { createAccountDirectory } from '../src/modules/accounts/directory.ts';

async function waitFor(promise) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('等候账号操作超时。')), 5000);
      })
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function withAccounts(run, options) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'knowra-private-spaces-'));
  const accounts = createAccountDirectory(root, options);
  const server = createServer({ accounts, secureCookies: false });
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const origin = 'http://127.0.0.1:' + server.address().port;
    async function signIn(username, register = true) {
      const response = await fetch(origin + (register ? '/api/auth/register' : '/api/auth/login'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Knowra-Browser': randomUUID() + ':0' },
        body: JSON.stringify({ username, password: 'synthetic-password' })
      });
      assert.equal(response.status, register ? 201 : 200);
      const session = (await response.json()).data;
      const headers = {
        cookie: response.headers.get('set-cookie').split(';')[0],
        'x-knowra-session': session.sessionId
      };
      function request(route, method = 'GET', body, extra = {}) {
        return fetch(origin + route, {
          method,
          headers: { ...headers, ...(body ? { 'Content-Type': 'application/json' } : {}), ...extra },
          body: body ? JSON.stringify(body) : undefined
        });
      }
      async function data(route, method, body, extra) {
        const result = await request(route, method, body, extra);
        const payload = await result.json();
        assert.ok(result.ok, route + ' ' + JSON.stringify(payload.error));
        return payload.data;
      }
      return { id: session.id, spaceId: 'space-' + session.id, request, data, headers };
    }
    const [a, b] = await Promise.all([signIn('甲'), signIn('乙')]);
    await run(a, b, { accounts, origin, login: username => signIn(username, false) });
  } finally {
    if (server.listening) await new Promise(resolve => server.close(resolve));
    await server.closeAi();
    accounts.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
}

export const accountWorkspaceTests = [
  {
    name: '账号同时写入同名笔记、文件夹和待办，搜索、回收站和旧会话都遵守账号归属',
    async run() {
      await withAccounts(async (a, b) => {
        const notes = '/api/knowledge/notes',
          folders = '/api/knowledge/folders',
          todos = '/api/todos';
        await Promise.all(
          [a, b].map(async user => {
            await user.data(folders, 'POST', { id: 'folder-' + user.id, name: '合成目录', spaceId: user.spaceId });
            await Promise.all([
              user.data(notes, 'POST', {
                id: 'note-' + user.id,
                title: '同名笔记',
                folderId: 'folder-' + user.id,
                rawMarkdown: user.id
              }),
              user.data(todos + '/commands', 'POST', {
                command: { type: 'create', parentId: null, id: 'todo-' + user.id, title: '同名待办' }
              })
            ]);
          })
        );
        for (const user of [a, b]) {
          assert.deepEqual(
            (await user.data(notes)).map(note => note.id),
            ['note-' + user.id]
          );
          assert.equal((await user.data(notes + '/note-' + user.id)).rawMarkdown, user.id);
          assert.deepEqual(
            (await user.data(folders + '?spaceId=' + user.spaceId)).map(item => item.id),
            ['folder-' + user.id]
          );
          assert.deepEqual(
            (await user.data(todos)).todos.map(item => item.id),
            ['todo-' + user.id]
          );
          const hits = await user.data(
            '/api/knowledge/search/notes?query=' + encodeURIComponent('同名') + '&spaceId=' + user.spaceId
          );
          assert.deepEqual(
            hits.map(item => item.id),
            ['note-' + user.id]
          );
        }
        for (const method of ['GET', 'PATCH', 'DELETE']) {
          assert.equal(
            (await b.request(notes + '/note-' + a.id, method, method === 'PATCH' ? { title: '更名' } : undefined))
              .status,
            404
          );
        }
        assert.equal(
          (await b.request(notes, 'GET', undefined, { 'x-knowra-session': a.headers['x-knowra-session'] })).status,
          401
        );
        await a.data(notes + '/note-' + a.id, 'DELETE');
        assert.equal(
          (await a.data(notes + '?includeDeleted=true')).some(note => note.deleted),
          true
        );
        assert.equal(
          (await b.data(notes + '?includeDeleted=true')).some(note => note.deleted),
          false
        );
      });
    }
  },
  {
    name: '双账号的附件内容、导出、考试配置、任务工作区和同步基线独立',
    async run() {
      await withAccounts(async (a, b) => {
        const files = '/api/storage/attachments',
          notes = '/api/knowledge/notes',
          exams = '/api/knowledge/exam-profiles',
          workspaces = '/api/task-workspaces';
        const snapshotUrl = id => '/api/sync/snapshot?' + syncContractQuery() + '&snapshotId=' + id;
        const results = await Promise.all(
          [a, b].map(async user => {
            const note = await user.data(notes, 'POST', { title: '同名笔记', rawMarkdown: user.id });
            const file = await user.data(files, 'POST', {
              noteId: note.id,
              fileName: 'same.txt',
              mimeType: 'text/plain',
              contentBase64: Buffer.from(user.id).toString('base64')
            });
            const exported = await user.data('/api/storage/export');
            assert.deepEqual(
              exported.data.notes.map(n => n.id),
              [note.id]
            );
            assert.deepEqual(
              exported.attachmentFiles.map(item => item.contentBase64),
              [Buffer.from(user.id).toString('base64')]
            );
            const download = await user.request(files + '/' + file.id + '/content');
            assert.equal(download.headers.get('cache-control'), 'no-store');
            assert.equal(await download.text(), user.id);
            assert.deepEqual(
              (await user.data(files + '?noteId=' + note.id)).map(item => item.id),
              [file.id]
            );
            const exam = await user.data(exams, 'POST', { name: '同名考试', id: 'exam-' + user.id });
            assert.deepEqual(
              (await user.data(exams)).map(item => item.id),
              [exam.id]
            );
            const capabilities = await user.data(workspaces + '/capabilities');
            const workspace = await user.data(
              workspaces,
              'POST',
              { operationId: randomUUID(), name: '同名任务区' },
              { 'x-task-workspace-epoch': capabilities.datasetEpoch }
            );
            const snapshot = await user.data('/api/sync/bootstrap', 'POST', syncContract());
            const page = await user.data(snapshotUrl(snapshot.snapshotId));
            assert.equal(page.ownerId, user.id);
            assert.ok(page.entries.some(e => e.collection === 'notes' && e.id === note.id));
            return { file, note, exam, workspace: workspace.data.workspace, snapshot };
          })
        );
        const [own, other] = results;
        assert.notEqual(own.snapshot.datasetEpoch, other.snapshot.datasetEpoch);
        assert.equal((await b.request(files + '/' + own.file.id + '/content')).status, 404);
        assert.equal((await b.request(files + '/' + own.file.id, 'DELETE')).status, 404);
        assert.equal((await b.request(exams + '/' + own.exam.id)).status, 404);
        assert.equal((await b.request(workspaces + '/' + own.workspace.id)).ok, false);
        assert.equal((await b.request(snapshotUrl(own.snapshot.snapshotId))).ok, false);
        const bPage = await b.data(snapshotUrl(other.snapshot.snapshotId));
        assert.ok(!JSON.stringify(bPage.entries).includes(own.note.id));
        assert.equal(await (await a.request(files + '/' + own.file.id + '/content')).text(), a.id);
        assert.equal((await b.request('/api/storage/import', 'POST', await a.data('/api/storage/export'))).ok, false);
        assert.deepEqual(
          (await b.data(notes)).map(n => n.id),
          [other.note.id]
        );
      });
    }
  },
  {
    name: '备份预检、恢复令牌和保护备份目录只属于当前账号',
    async run() {
      await withAccounts(async (a, b, { accounts }) => {
        const archive = '/api/storage/archive';
        const snapshot = await a.data('/api/storage/export');
        const preview = await a.data(archive + '/inspect', 'POST', snapshot);
        const location = accounts.db.prepare('SELECT location FROM accounts WHERE id=?').get(a.id).location;
        assert.ok(fs.readdirSync(path.join(location, 'temp')).some(name => name.startsWith('pdf-archive-')));
        const confirmation = { token: preview.token, confirmToken: preview.token };
        assert.equal((await b.request(archive + '/restore', 'POST', confirmation)).status, 409);
        const restored = await a.data(archive + '/restore', 'POST', confirmation);
        const backup = archive + '/backups/' + restored.backupId;
        assert.ok(fs.statSync(path.join(location, 'exports', restored.backupId + '.zip')).size > 0);
        assert.equal((await b.request(backup)).status, 404);
        const download = await a.request(backup);
        assert.equal(download.status, 200);
        assert.equal(Buffer.from(await download.arrayBuffer()).readUInt32LE(), 0x04034b50);
      });
    }
  },
  {
    name: 'PDF 流式上传中退出，原请求只进入发起账号，另一个账号不能下载原件',
    async run() {
      await withAccounts(async (a, b, { accounts, origin, login }) => {
        const { location } = accounts.db.prepare('SELECT location FROM accounts WHERE id=?').get(a.id);
        const watch = fs.promises.watch(path.join(location, 'uploads'), { signal: AbortSignal.timeout(8000) });
        const staged = (async () => {
          for await (const event of watch) if (event.filename?.startsWith('.pdf-upload-')) return;
        })();
        const bodyStream = new TransformStream();
        const writer = bodyStream.writable.getWriter();
        const params = new URLSearchParams({ spaceId: a.spaceId, fileName: 'same.pdf', operationId: 'stream-one' });
        const upload = fetch(origin + '/api/storage/pdf-imports?' + params, {
          method: 'POST',
          headers: { ...a.headers, 'Content-Type': 'application/pdf' },
          body: bodyStream.readable,
          duplex: 'half'
        });
        try {
          await writer.write(Buffer.from('%PDF-1.7\n'));
          await staged;
          await a.data('/api/auth/logout', 'POST');
          assert.deepEqual(await b.data('/api/knowledge/notes'), []);
          await writer.write(Buffer.alloc(1024 * 1024, 32));
        } finally {
          await writer.close();
        }
        const result = await upload;
        assert.equal(result.status, 201);
        const pdf = (await result.json()).data;
        const route = '/api/storage/pdf-files/' + pdf.pdfSource.attachmentId;
        assert.equal((await b.request(route)).status, 404);
        assert.equal((await a.request(route)).status, 401);
        const current = await login('甲');
        const range = await current.request(route, 'GET', undefined, { range: 'bytes=0-3' });
        assert.equal(range.status, 206);
        assert.equal(range.headers.get('cache-control'), 'no-store');
        assert.equal(await range.text(), '%PDF');
      });
    }
  },
  {
    name: '已接纳的 AI 回合在切换账号后完成收尾并只写回原库',
    async run() {
      await withAccounts(async (a, b, { accounts, login }) => {
        const started = Promise.withResolvers(),
          resume = Promise.withResolvers(),
          completed = Promise.withResolvers();
        const open = accounts.openRuntime;
        accounts.openRuntime = id => {
          const library = open(id);
          if (id === a.id) {
            const store = library.context.ai.conversationStore;
            const claim = store.claimTurn.bind(store),
              fail = store.failTurn.bind(store);
            store.claimTurn = async (...args) => {
              started.resolve();
              await resume.promise;
              return claim(...args);
            };
            store.failTurn = async (...args) => {
              const result = await fail(...args);
              completed.resolve();
              return result;
            };
          }
          return library;
        };
        const root = '/api/ai/conversations',
          headers = { 'x-knowra-ai-conversation': '1' };
        const conversation = await a.data(root, 'POST', { spaceId: a.spaceId }, headers);
        const route = root + '/' + conversation.conversationId;
        const turn = await a.data(
          route + '/messages',
          'POST',
          { content: '合成任务', idempotencyKey: randomUUID(), execute: true },
          headers
        );
        try {
          await waitFor(started.promise);
          await a.data('/api/auth/logout', 'POST');
          const other = await b.data(root, 'POST', { spaceId: b.spaceId }, headers);
          assert.deepEqual(
            (await b.data(root + '?spaceId=' + b.spaceId)).map(c => c.conversationId),
            [other.conversationId]
          );
          assert.equal((await b.request(route + '/messages')).status, 404);
          assert.equal((await b.request(route + '/turns/' + turn.turnId)).status, 404);
        } finally {
          resume.resolve();
        }
        await waitFor(completed.promise);
        const current = await login('甲');
        const done = await current.data(route + '/turns/' + turn.turnId);
        assert.equal(done.ownerId, a.id);
        assert.equal(done.status, 'failed');
        assert.equal((await b.request(route)).status, 404);
      });
    }
  },
  {
    name: '账号库等待请求与后台任务结束后回收，再次访问重新建实例',
    async run() {
      const finish = Promise.withResolvers(),
        closed = Promise.withResolvers();
      let opens = 0,
        closes = 0,
        busy = true;
      const pool = createAccountWorkspacePool(
        {
          openRuntime: () => {
            opens++;
            return { context: {}, checkBinding() {} };
          }
        },
        () => ({
          async dispatch() {
            await finish.promise;
          },
          busy: () => busy,
          async close() {
            closes++;
            closed.resolve();
          }
        }),
        5
      );
      const invoke = () => pool.dispatch('a', {}, { writableFinished: true }, new URL('http://localhost/'), () => {});
      try {
        const first = invoke(),
          second = invoke();
        await delay(15);
        assert.equal(opens, 1);
        assert.equal(closes, 0);
        finish.resolve();
        await Promise.all([first, second]);
        await delay(15);
        assert.equal(closes, 0);
        busy = false;
        // 定时器不保持生产进程存活，测试显式保持等待上限。
        await waitFor(closed.promise);
        await invoke();
        assert.equal(opens, 2);
      } finally {
        finish.resolve();
        await pool.close();
      }
      assert.equal(closes, 2);
    }
  },
  {
    name: '账号库空闲回收失败后，并发访问等待关闭结束并共享重开的实例',
    async run() {
      const closing = Promise.withResolvers();
      const stopped = Promise.withResolvers();
      let opens = 0;
      const dispatched = [];
      const pool = createAccountWorkspacePool(
        {
          openRuntime: () => ({ context: { instance: ++opens }, checkBinding() {} })
        },
        ({ instance }) => ({
          async dispatch() {
            dispatched.push(instance);
          },
          async close() {
            if (instance === 1) {
              closing.resolve();
              await stopped.promise;
            }
          }
        }),
        5
      );
      const invoke = () => pool.dispatch('a', {}, { writableFinished: true }, new URL('http://localhost/'), () => {});
      try {
        await invoke();
        await waitFor(closing.promise);
        const recovered = Promise.all([invoke(), invoke()]);
        assert.equal(opens, 1);
        assert.deepEqual(dispatched, [1]);
        stopped.reject(new Error('模拟暂时无法关闭资料库'));
        await waitFor(recovered);
        assert.equal(opens, 2);
        assert.deepEqual(dispatched, [1, 2, 2]);
      } finally {
        stopped.resolve();
        await pool.close();
      }
    }
  }
];
