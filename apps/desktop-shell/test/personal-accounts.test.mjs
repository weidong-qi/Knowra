import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import test from 'node:test';
import { _electron as electron, expect } from '@playwright/test';
import { withAccounts } from '../../api/test/account-workspace.test.js';
import { executablePath } from './packaged-app-path.mjs';
import { closeTestApplication, launchTestApplication } from './app-lifecycle.mjs';

test('候选 Mac 应用用钥匙串恢复离线账号，取消退出及换号均保护待传笔记', { timeout: 100000 }, async () => {
  await withAccounts(async (a, b, { origin }) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'knowra-account-shell-'));
    let online = false,
      app;
    const gateway = http.createServer((req, res) => {
      if (!online) {
        res.writeHead(503);
        res.end();
        return;
      }
      const upstream = http.request(
        new URL(req.url, origin),
        { method: req.method, headers: { ...req.headers, host: new URL(origin).host } },
        reply => {
          res.writeHead(reply.statusCode, reply.headers);
          reply.pipe(res);
        }
      );
      upstream.on('error', () => res.destroy());
      req.pipe(upstream);
    });
    gateway.listen(0, '127.0.0.1');
    await once(gateway, 'listening');
    const launch = async () => {
      app = await launchTestApplication(electron, {
        executablePath,
        timeout: 25000,
        env: {
          ...process.env,
          KNOWRA_DESKTOP_SMOKE_DIR: root,
          KNOWRA_DESKTOP_ACCOUNT_SERVER: 'http://127.0.0.1:' + gateway.address().port
        }
      });
      return app.firstWindow();
    };
    const login = async (page, name) => {
      await page.getByLabel('用户名').fill(name);
      await page.getByLabel(/^密码/).fill('synthetic-password');
      await page.getByRole('button', { name: '登录', exact: true }).click();
      await expect(page.getByRole('heading', { name: '个人工作区' })).toBeVisible();
    };
    const leave = async page => {
      await page.getByRole('button', { name: '退出登录' }).click();
      await page.getByRole('button', { name: '继续退出' }).click();
      await expect(page.getByRole('heading', { name: '登录知境' })).toBeVisible();
    };
    try {
      let page = await launch();
      await expect(page.getByRole('heading', { name: '登录知境' })).toBeVisible();
      assert.equal(fs.existsSync(path.join(root, 'offline/local.sqlite')), false);
      online = true;
      await a.data('/api/account/preferences', 'PATCH', { noteFontSize: 19 });
      await login(page, '甲');
      const body = page.getByRole('textbox', { name: '正文' });
      await expect(body).toHaveCSS('font-size', '19px');
      online = false;
      await page.getByLabel('笔记标题').fill('只属于甲');
      await body.fill('断网后保存的正文');
      await page.getByRole('button', { name: '保存笔记' }).click();
      await expect(page.getByRole('button', { name: '只属于甲' })).toBeVisible();
      await closeTestApplication(app);
      app = null;
      page = await launch();
      await page.getByRole('button', { name: '只属于甲' }).click();
      await expect(page.getByLabel('正文')).toHaveValue('断网后保存的正文');
      await expect(page.getByLabel('正文')).toHaveCSS('font-size', '19px');
      await page.getByRole('button', { name: '账号设置' }).click();
      await expect(page.getByText(/当前显示本机缓存/)).toBeVisible();
      await expect(page.getByRole('textbox', { name: '十六进制颜色' })).toBeDisabled();
      await page.getByRole('button', { name: '账号设置' }).click();
      await page.getByRole('button', { name: '退出登录' }).click();
      await page.getByRole('button', { name: '取消' }).click();
      await expect(page.getByLabel('正文')).toHaveValue('断网后保存的正文');
      await leave(page);
      online = true;
      await login(page, '乙');
      await expect(page.getByText('还没有笔记')).toBeVisible();
      assert.deepEqual(await b.data('/api/knowledge/notes'), []);
      assert.deepEqual(await a.data('/api/knowledge/notes'), []);
      await leave(page);
      await login(page, '甲');
      await page.getByRole('button', { name: '立即同步' }).click();
      await expect
        .poll(async () => (await a.data('/api/knowledge/notes')).map(note => note.title))
        .toEqual(['只属于甲']);
      await page.getByLabel('正文').fill('编辑中的草稿');
      await a.data('/api/knowledge/notes', 'POST', { title: '另一台设备新建', rawMarkdown: '云端正文' });
      await page.getByRole('button', { name: '立即同步' }).click();
      await expect(page.getByRole('button', { name: '另一台设备新建' })).toBeVisible({ timeout: 15000 });
      await expect(page.getByLabel('正文')).toHaveValue('编辑中的草稿');
      assert.deepEqual(await b.data('/api/knowledge/notes'), []);
    } finally {
      try {
        await closeTestApplication(app);
      } finally {
        await new Promise(resolve => gateway.close(resolve));
        fs.rmSync(root, { recursive: true, force: true });
      }
    }
  });
});
