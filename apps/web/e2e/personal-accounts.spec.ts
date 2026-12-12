import { chromium, expect, test, type Page } from '@playwright/test';
import type { Server } from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAccountDirectory } from '../../api/src/modules/accounts/directory.ts';
import { createServer } from '../../api/src/server.ts';
import { createV4WebServer } from '../server/app.mjs';

async function listen(server: Server) {
  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('未取得临时端口');
  return 'http://127.0.0.1:' + address.port;
}

test('个人账号通过 Web 代理切换账号，跨设备恢复偏好及模型配置', async () => {
  test.setTimeout(90000);
  const root = mkdtempSync(path.join(tmpdir(), 'knowra-account-browser-'));
  const accounts = createAccountDirectory(path.join(root, 'accounts'));
  const api = createServer({ accounts, secureCookies: false });
  const apiOrigin = await listen(api);
  const web = createV4WebServer({
    getApiOrigin: () => apiOrigin,
    personalAccounts: true,
    distRoot: fileURLToPath(new URL('../dist/', import.meta.url))
  });
  const origin = await listen(web);
  const launch = async (profile = 'browser') => {
    const browser = await chromium.launchPersistentContext(path.join(root, profile), {
      channel: 'chrome',
      chromiumSandbox: true,
      serviceWorkers: 'block'
    });
    browser.setDefaultTimeout(12_000);
    browser.setDefaultNavigationTimeout(15_000);
    browser.on('weberror', event => console.error('账号页面异常', event.error().message));
    return browser;
  };
  let context = await launch();
  async function credentials(page: Page, username: string, register: boolean) {
    if (register) await page.getByRole('button', { name: '注册新账号' }).click();
    await page.getByLabel('用户名').fill(username);
    await page.getByLabel(/^密码/).fill('synthetic-password');
    await page.getByRole('button', { name: register ? '注册' : '登录', exact: true }).click();
    await expect(page.getByRole('heading', { name: '个人工作区' })).toBeVisible();
  }
  const toolbar = (page: Page) =>
    page.locator('header').filter({ has: page.getByRole('heading', { name: '个人工作区' }) });
  const retrySession = (page: Page) => page.getByRole('button', { name: '重试', exact: true });
  const preferencesPath = '**/api/account/preferences';
  async function holdFailedPreferenceRead(page: Page) {
    let finishRead!: () => void;
    const pendingRead = new Promise<void>(resolve => {
      finishRead = resolve;
    });
    await page.route(preferencesPath, async route => {
      if (route.request().method() !== 'GET') return route.continue();
      await pendingRead;
      await route.fulfill({ status: 503, json: { error: { message: '偏好暂不可用' } } });
    });
    return finishRead;
  }
  try {
    let page = await context.newPage();
    await page.goto(origin);
    await credentials(page, '测试甲', true);
    await page.getByLabel('笔记标题').fill('甲的合成笔记');
    await page.getByLabel('正文').fill('只属于甲的正文');
    await page.getByRole('button', { name: '保存笔记' }).click();
    await expect(page.getByRole('button', { name: '甲的合成笔记' })).toBeVisible();
    const uploadField = page.getByLabel('上传附件');
    await expect(uploadField).toBeEnabled();
    await uploadField.setInputFiles({
      name: '笔记附件.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('甲的附件正文')
    });
    const downloadButton = page.getByRole('button', { name: '下载 笔记附件.txt' });
    await expect(downloadButton).toBeEnabled();
    const [download] = await Promise.all([page.waitForEvent('download'), downloadButton.click()]);
    expect(download.suggestedFilename()).toBe('笔记附件.txt');
    const saved = path.join(root, 'browser-download.txt');
    await download.saveAs(saved);
    expect(readFileSync(saved, 'utf8')).toBe('甲的附件正文');

    await page.getByLabel('正文').fill('原笔记未保存的修改');
    await page.getByRole('button', { name: '新建笔记' }).click();
    await page.getByLabel('笔记标题').fill('新笔记草稿');
    await page.getByRole('button', { name: '甲的合成笔记（草稿）' }).click();
    await expect(page.getByLabel('正文')).toHaveValue('原笔记未保存的修改');
    await page.getByRole('button', { name: '新建笔记' }).click();
    await expect(page.getByLabel('笔记标题')).toHaveValue('新笔记草稿');

    const sessionPath = '**/api/auth/session';
    await page.route(sessionPath, route => route.fulfill({ status: 503, json: { error: { message: '暂不可用' } } }));
    await page.evaluate(() =>
      window.dispatchEvent(new StorageEvent('storage', { key: 'knowra-account-session-change' }))
    );
    await expect(page.getByRole('heading', { name: '个人工作区' })).toBeHidden();
    await expect(retrySession(page)).toBeVisible();
    await page.unroute(sessionPath);
    await retrySession(page).click();
    await expect(page.getByLabel('笔记标题')).toHaveValue('新笔记草稿');
    await page.getByRole('button', { name: '甲的合成笔记（草稿）', exact: true }).click();
    await expect(page.getByLabel('正文', { exact: true })).toHaveValue('原笔记未保存的修改');
    await page.getByLabel('正文', { exact: true }).fill('只属于甲的正文');
    await page.getByLabel('笔记标题').fill('甲本地改过的标题');

    const other = await context.newPage();
    await other.goto(origin);
    await other.getByRole('button', { name: '甲的合成笔记', exact: true }).click();
    await other.getByLabel('正文', { exact: true }).fill('另一标签页先保存的正文');
    await other.getByRole('button', { name: '保存笔记' }).click();
    await expect(other.getByText('有未保存的修改')).toBeHidden();
    await page.bringToFront();
    await page.getByRole('button', { name: '保存笔记' }).click();
    await page.getByRole('button', { name: '查看服务器最新版' }).click();
    await expect(page.getByLabel('服务器正文')).toHaveValue('另一标签页先保存的正文');
    await expect(page.getByLabel('笔记标题')).toHaveValue('甲本地改过的标题');
    await expect(page.getByRole('button', { name: '保存笔记' })).toBeDisabled();
    const merge = page.getByRole('button', { name: '合并到草稿' });
    await merge.click();
    await expect(page.getByLabel('笔记标题')).toHaveValue('甲本地改过的标题');
    await expect(page.getByLabel('正文', { exact: true })).toHaveValue('另一标签页先保存的正文');
    await page.getByRole('button', { name: '保存笔记' }).click();
    await expect(page.getByText('有未保存的修改')).toBeHidden();

    await page.getByLabel('笔记标题').fill('甲核对后保留的标题');
    await page.getByLabel('正文', { exact: true }).fill('甲的正文草稿');
    await other.bringToFront();
    await other.reload();
    await other.getByRole('button', { name: '甲本地改过的标题', exact: true }).click();
    await other.getByLabel('笔记标题').fill('另一标签页的标题');
    await other.getByLabel('正文', { exact: true }).fill('核对后保留的服务器正文');
    await other.getByRole('button', { name: '保存笔记' }).click();
    await expect(other.getByText('有未保存的修改')).toBeHidden();
    await other.close();
    await page.bringToFront();
    await page.getByRole('button', { name: '保存笔记' }).click();
    await page.getByRole('button', { name: '查看服务器最新版' }).click();
    await expect(page.getByLabel('服务器标题')).toHaveValue('另一标签页的标题');
    await expect(page.getByLabel('正文', { exact: true })).toHaveValue('甲的正文草稿');
    await expect(merge).toBeDisabled();
    await page.getByRole('group', { name: '标题冲突处理' }).getByRole('button', { name: '保留草稿' }).click();
    await expect(merge).toBeDisabled();
    await page.getByRole('group', { name: '正文冲突处理' }).getByRole('button', { name: '采用服务器版本' }).click();
    await merge.click();
    await expect(page.getByLabel('笔记标题')).toHaveValue('甲核对后保留的标题');
    await expect(page.getByLabel('正文', { exact: true })).toHaveValue('核对后保留的服务器正文');
    await page.getByRole('button', { name: '保存笔记' }).click();
    await expect(page.getByText('有未保存的修改')).toBeHidden();
    await context.close();
    context = await launch();
    page = await context.newPage();
    await page.goto(origin);
    await page.getByRole('button', { name: '甲核对后保留的标题' }).click();
    await expect(page.getByLabel('正文')).toHaveValue('核对后保留的服务器正文');
    await page.goto(origin + '/?second=1');
    await page.getByRole('button', { name: '退出登录' }).click();
    await expect(page.getByRole('heading', { name: '登录知境' })).toBeVisible();
    await page.goBack();
    await expect(page.getByRole('heading', { name: '登录知境' })).toBeVisible();
    await expect(page.getByText('甲核对后保留的标题')).toHaveCount(0);
    await credentials(page, '测试乙', true);
    await expect(page.getByText('还没有笔记')).toBeVisible();
    await expect(page.getByRole('button', { name: '下载 笔记附件.txt' })).toHaveCount(0);
    await page.getByRole('button', { name: '退出登录' }).click();
    await credentials(page, '测试甲', false);
    await page.getByRole('button', { name: '甲核对后保留的标题' }).click();
    await expect(page.getByLabel('正文')).toHaveValue('核对后保留的服务器正文');
    await page.getByRole('button', { name: '收起笔记侧栏' }).click();
    await page.getByRole('button', { name: '账号设置' }).click();
    await page.getByRole('button', { name: /笔记字号/ }).click();
    await page.getByRole('option', { name: '19 px' }).click();
    await page.getByText('减少动效', { exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('data-reduce-motion', 'true');
    await page.getByText('深色外观', { exact: true }).click();
    await expect(page.locator('[aria-label="账号设置"]').first()).toBeVisible();
    await expect(page.locator('[data-ni-mode="dark"]').first()).toBeVisible();
    await expect(page.getByRole('heading', { name: '工作台布局', exact: true })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: '左侧模块栏背景', exact: true })).toHaveCount(0);
    const color = page.getByRole('textbox', { name: '十六进制颜色' });
    await color.fill('#324d68');
    await expect(toolbar(page)).toHaveCSS('background-color', 'rgb(50, 77, 104)');
    const apiKey = page.getByLabel('API Key', { exact: true });
    await apiKey.fill('synthetic-browser-credential');
    await page.getByRole('button', { name: '保存配置' }).click();
    await expect(page.getByText('已配置 · deepseek-flash', { exact: true })).toBeVisible();
    await apiKey.fill('synthetic-unsaved-replacement');
    await color.fill('#32');

    await page.getByRole('button', { name: '移除配置' }).click();
    const confirmation = page.locator('[role="dialog"][aria-label="移除已保存的密钥？"]');
    await expect(confirmation).toBeVisible();
    let finishVerification!: () => void;
    const pendingVerification = new Promise<void>(resolve => {
      finishVerification = resolve;
    });
    await page.route(
      sessionPath,
      async route => {
        await pendingVerification;
        await route.fulfill({ status: 503, json: { error: { message: '暂不可用' } } });
      },
      { times: 1 }
    );
    try {
      const checkStarted = page.waitForRequest(request => new URL(request.url()).pathname === '/api/auth/session');
      await page.evaluate(() =>
        window.dispatchEvent(new StorageEvent('storage', { key: 'knowra-account-session-change' }))
      );
      await checkStarted;
      await expect(confirmation).toHaveCount(0);
    } finally {
      finishVerification();
    }
    await expect(retrySession(page)).toBeVisible();
    await retrySession(page).click();
    await expect(page.getByText('已配置 · deepseek-flash', { exact: true })).toBeVisible();
    await expect(confirmation).toHaveCount(0);
    await expect(apiKey).toHaveValue('synthetic-unsaved-replacement');
    await expect(color).toHaveValue('#32');

    await page.getByRole('button', { name: '保存配置' }).click();
    const replacement = page.locator('[role="dialog"][aria-label="替换已保存的密钥？"]');
    await expect(replacement).toBeVisible();
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { value: true, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    try {
      await expect(replacement).toHaveCount(0);
    } finally {
      await page.evaluate(() => {
        Reflect.deleteProperty(document, 'hidden');
        document.dispatchEvent(new Event('visibilitychange'));
      });
    }
    await expect(toolbar(page)).toBeVisible();
    await expect(replacement).toHaveCount(0);
    await expect(apiKey).toHaveValue('synthetic-unsaved-replacement');
    await expect(color).toHaveValue('#32');

    const accountId = await page.evaluate(async () => {
      const response = await fetch('/api/auth/session');
      return (await response.json()).data.id as string;
    });
    const second = await launch('second-device');
    try {
      const device = await second.newPage();
      await device.addInitScript(id => {
        localStorage.setItem(
          'knowra:account-preferences:v1:' + id,
          JSON.stringify({ appearance: { mode: 'light', topbarColorLight: '#ffeecc' } })
        );
      }, accountId);
      const finishRead = await holdFailedPreferenceRead(device);
      const deviceColor = device.getByRole('textbox', { name: '十六进制颜色' });
      const deviceDark = device.getByRole('checkbox', { name: '深色外观' });
      try {
        await device.goto(origin);
        await credentials(device, '测试甲', false);
        await expect(device.getByRole('button', { name: '收起笔记侧栏' })).toBeVisible();
        await device.getByRole('button', { name: '账号设置' }).click();
        await expect(device.getByText('正在读取账号偏好…')).toBeVisible();
        await expect(deviceColor).toBeDisabled();
        await expect(deviceColor).toHaveValue('#ffeecc');
        await expect(deviceDark).toBeDisabled();
        await expect(deviceDark).not.toBeChecked();
        await expect(device.getByRole('button', { name: /笔记字号/ })).toBeDisabled();
      } finally {
        finishRead();
      }
      const retryPreferences = device.getByRole('button', { name: '重新读取偏好' });
      await expect(retryPreferences).toBeVisible();
      await expect(deviceColor).toBeDisabled();
      await device.unroute(preferencesPath);
      await retryPreferences.click();
      await expect(deviceDark).toBeChecked();
      await expect(deviceColor).toBeEnabled();
      await expect(toolbar(device)).toHaveCSS('background-color', 'rgb(50, 77, 104)');
      await expect(device.locator('html')).toHaveAttribute('data-reduce-motion', 'true');

      await device.getByText('深色外观', { exact: true }).click();
      await expect(deviceDark).not.toBeChecked();
      const finishRefresh = await holdFailedPreferenceRead(device);
      try {
        const status = await page.evaluate(async () => {
          const session = await (await fetch('/api/auth/session')).json();
          const saved = await fetch('/api/account/preferences', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', 'X-Knowra-Session': session.data.sessionId },
            body: JSON.stringify({ appearance: { mode: 'dark' } })
          });
          return saved.status;
        });
        expect(status).toBe(200);
        await device.evaluate(() => window.dispatchEvent(new Event('focus')));
        await expect(device.getByText('正在读取账号偏好…')).toBeVisible();
        await expect(deviceColor).toBeDisabled();
        await expect(deviceDark).not.toBeChecked();
      } finally {
        finishRefresh();
      }
      await expect(retryPreferences).toBeVisible();
      await expect(deviceColor).toBeDisabled();
      await device.unroute(preferencesPath);
      await retryPreferences.click();
      await expect(deviceDark).toBeChecked();
      await expect(deviceColor).toBeEnabled();

      const updatedColor = device.waitForRequest(
        request => new URL(request.url()).pathname === '/api/account/preferences' && request.method() === 'PATCH'
      );
      await deviceColor.fill('#456789');
      expect((await updatedColor).postDataJSON()).toEqual({ appearance: { topbarColorDark: '#456789' } });
      await expect(toolbar(device)).toHaveCSS('background-color', 'rgb(69, 103, 137)');
      await expect(device.getByText('已配置 · deepseek-flash', { exact: true })).toBeVisible();
      await expect(device.getByLabel('API Key', { exact: true })).toHaveValue('');
      await device.getByRole('button', { name: '账号设置' }).click();
      await expect(device.getByLabel('正文')).toHaveCSS('font-size', '19px');
      await device.getByRole('button', { name: '退出登录' }).click();
      await credentials(device, '测试乙', false);
      await expect(device.getByLabel('正文')).toHaveCSS('font-size', '15px');
      await expect(toolbar(device)).not.toHaveCSS('background-color', 'rgb(69, 103, 137)');
      await device.getByRole('button', { name: '账号设置' }).click();
      await expect(device.getByRole('checkbox', { name: '减少动效' })).not.toBeChecked();
      await expect(device.getByRole('checkbox', { name: '深色外观' })).not.toBeChecked();
      await expect(device.getByText('尚未配置', { exact: true })).toBeVisible();
    } finally {
      await second.close();
    }
    await page.reload();
    await expect(page.getByRole('button', { name: '展开笔记侧栏' })).toBeVisible();
    await expect(page.getByLabel('正文')).toHaveCSS('font-size', '19px');
  } finally {
    await context.close();
    for (const server of [web, api]) await new Promise<void>(resolve => server.close(() => resolve()));
    await api.closeAi();
    accounts.close();
    rmSync(root, { recursive: true, force: true });
  }
});
