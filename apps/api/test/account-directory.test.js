import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAccountDirectory } from '../src/modules/accounts/directory.ts';

export const accountDirectoryTests = [
  {
    name: '个人账号独立存储同名笔记，重启保持归属，缺库拒绝重建',
    async run() {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), 'knowra-accounts-'));
      let directory = createAccountDirectory(root);
      try {
        const ids = [];
        for (const username of ['甲', '乙']) {
          const account = await directory.register({ username, password: 'synthetic-password' });
          ids.push(account.id);
          const library = directory.libraryFor(account.id);
          assert.deepEqual(library.listNotes({}), []);
          library.createNote({
            id: 'same-id',
            title: '同名笔记',
            rawMarkdown: username,
            spaceId: 'space-' + account.id
          });
        }
        directory.close();
        directory = createAccountDirectory(root);
        assert.deepEqual(
          ids.map(id => directory.libraryFor(id).getNote({ id: 'same-id' }).rawMarkdown),
          ['甲', '乙']
        );
        const { location } = directory.db.prepare('SELECT location FROM accounts WHERE id=?').get(ids[0]);
        const file = path.join(location, 'knowledge-base.json');
        fs.unlinkSync(file);
        assert.throws(() => directory.libraryFor(ids[0]), { code: 'ACCOUNT_LIBRARY_MISSING' });
        assert.equal(fs.existsSync(file), false);
      } finally {
        directory.close();
        fs.rmSync(root, { recursive: true, force: true });
      }
    }
  },
  {
    name: '并发注册只发布一次，中断后凭原密码继续相同的分配',
    async run() {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), 'knowra-allocation-'));
      const directory = createAccountDirectory(root);
      try {
        const input = { username: 'Example', password: 'synthetic-password' };
        const results = await Promise.allSettled([directory.register(input), directory.register(input)]);
        assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
        assert.equal(results.find(result => result.status === 'rejected').reason.code, 'ACCOUNT_USERNAME_TAKEN');
        const original = directory.db.prepare('SELECT * FROM accounts').get();
        for (const published of [true, false]) {
          directory.db.exec("UPDATE accounts SET state='pending'");
          if (!published) fs.rmSync(original.location, { recursive: true });
          await assert.rejects(directory.register({ ...input, password: 'different-password' }), {
            code: 'ACCOUNT_USERNAME_TAKEN'
          });
          assert.equal((await directory.register(input)).id, original.id);
          assert.deepEqual(directory.db.prepare('SELECT * FROM accounts').all(), [original]);
        }
      } finally {
        directory.close();
        fs.rmSync(root, { recursive: true, force: true });
      }
    }
  }
];
