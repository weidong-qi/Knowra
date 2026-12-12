import { test } from './fixtures/syntheticTest';
import { expect, type Locator } from '@playwright/test';
import {
  addDays,
  applyTodoCommand,
  localDateOf,
  mergeTodoChanges,
  type Todo,
  type TodoCommand
} from '@study-accelerator/web-core';
import { createNote, mockEditorWorkspace } from './fixtures/editorWorkspace';

async function selectedControlContrast(locator: Locator, thumb = false) {
  return locator.evaluate((element, isThumb) => {
    const luminance = (color: string) => {
      const channels = color
        .match(/[\d.]+/g)!
        .slice(0, 3)
        .map(Number);
      return channels.reduce((sum, value, index) => {
        const channel = value / 255;
        const linear = channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
        return sum + linear * [0.2126, 0.7152, 0.0722][index];
      }, 0);
    };
    const style = getComputedStyle(element);
    const foreground = luminance(isThumb ? style.backgroundColor : style.color);
    const background = luminance(
      isThumb ? getComputedStyle(element.parentElement!).backgroundColor : style.backgroundColor
    );
    return (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
  }, thumb);
}

test('手机可直接选择最后一个强调色，深色模式下开关圆点清晰可见', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockEditorWorkspace(page, []);
  await page.addInitScript(() =>
    localStorage.setItem('knowra:notes-index-appearance:v1', JSON.stringify({ mode: 'dark' }))
  );
  await page.goto('/#/settings');
  await page.getByRole('navigation', { name: '设置分类' }).getByRole('button', { name: /外观/ }).click();
  const nebula = page.getByRole('button', { name: '星云蓝紫' });
  const bounds = await nebula.boundingBox();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(390);
  await nebula.click();
  await expect(nebula).toHaveAttribute('aria-pressed', 'true');
  const toggle = page.getByRole('switch', { name: '独立间距' });
  const label = toggle.locator('xpath=ancestor::label');
  if (!(await toggle.isChecked())) await label.click();
  await expect(toggle).toBeChecked();
  const thumb = label.locator('[class*="switchThumb"]');
  await expect.poll(() => selectedControlContrast(thumb, true)).toBeGreaterThanOrEqual(3);
});

for (const mode of ['light', 'dark'] as const) {
  test(`${mode} 强调底色上的标签勾选保持可见`, async ({ page }) => {
    await mockEditorWorkspace(page, []);
    await page.addInitScript(value => {
      localStorage.setItem('knowra:notes-index-appearance:v1', JSON.stringify({ mode: value }));
    }, mode);
    await page.goto('/#/materials');
    await page.getByRole('button', { name: '筛选', exact: true }).click();
    await page.getByRole('menu', { name: '筛选维度' }).getByRole('menuitem', { name: /^标签/ }).click();
    const tag = page.getByRole('menu', { name: '标签', exact: true }).getByRole('menuitemcheckbox', { name: /^学习/ });
    await tag.click();
    await expect(tag).toHaveAttribute('aria-checked', 'true');
    const box = tag.locator('[aria-hidden="true"][data-selected]');
    await expect(box.locator('svg')).toBeVisible();
    await expect.poll(() => selectedControlContrast(box)).toBeGreaterThanOrEqual(3);
  });

  test(`${mode} 强调底色上的显示开关圆点保持可见`, async ({ page }) => {
    await mockEditorWorkspace(page, []);
    await page.addInitScript(value => {
      localStorage.setItem('knowra:notes-index-appearance:v1', JSON.stringify({ mode: value }));
    }, mode);
    await page.goto('/#/materials');
    await page.getByRole('button', { name: /^显示选项/ }).click();
    const toggle = page
      .getByRole('dialog', { name: '索引显示选项' })
      .getByRole('switch', { name: '标签', exact: true });
    if (!(await toggle.isChecked())) await toggle.click();
    await expect(toggle).toBeChecked();
    const thumb = toggle.locator('xpath=ancestor::label').locator('[class*="switchThumb"]');
    await expect(thumb).toBeVisible();
    await expect.poll(() => selectedControlContrast(thumb, true)).toBeGreaterThanOrEqual(3);
  });
}

for (const mode of ['light', 'dark'] as const) {
  test(`笔记侧栏快速入口和文件夹在${mode === 'light' ? '浅色' : '深色'}模式显示主题选中卡片`, async ({
    page
  }, testInfo) => {
    await mockEditorWorkspace(page, []);
    await page.addInitScript(
      mode => localStorage.setItem('knowra:notes-index-appearance:v1', JSON.stringify({ mode })),
      mode
    );
    await page.goto('/#/materials');
    const sidebar = page.getByRole('complementary', { name: '资料上下文导航' });
    const allNotes = sidebar.getByRole('button', { name: /全部资料/ });
    await allNotes.click();
    await expect(allNotes).toHaveAttribute('aria-current', 'page');
    const folder = sidebar.locator('[data-folder-id="folder-1"]');
    for (const entry of [allNotes, folder]) {
      if (entry === folder) await folder.click();
      await expect(entry).toHaveAttribute('aria-current', 'page');
      if (mode === 'light') {
        await expect(entry).toHaveCSS('background-color', 'rgb(255, 255, 255)');
        await expect(entry).toHaveCSS('background-image', 'none');
      } else {
        await expect(entry).toHaveCSS('background-image', /linear-gradient/);
      }
      await expect(entry).not.toHaveCSS('box-shadow', 'none');
    }
    await page.screenshot({ path: testInfo.outputPath(`侧栏选中态-${mode}.png`), animations: 'disabled' });
  });
}

for (const width of [1280, 390]) {
  test(`全局搜索在 ${width}px 下展示范围、命中和空结果`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 800 });
    await mockEditorWorkspace(page, []);
    await page.route('**/api/knowledge/tags?*', route =>
      route.fulfill({ json: { data: [{ id: 'tag-study', name: '学习', spaceId: 'space-1' }] } })
    );
    await page.goto('/#/materials');
    const trigger =
      width < 768
        ? page.getByRole('navigation', { name: '移动端模块导航' }).getByRole('button', { name: '打开全局搜索' })
        : page.getByRole('navigation', { name: '工作域导航' }).getByRole('button', { name: '全局搜索' });
    await trigger.click();
    const dialog = page.getByRole('dialog', { name: '全局搜索' });
    const input = dialog.getByRole('combobox');
    const scopePicker = dialog.getByRole('button', { name: /搜索范围/ });
    const pickScope = async (name: string) => {
      await scopePicker.click();
      await page.getByRole('option', { name, exact: true }).click();
      await expect(input).toBeFocused();
    };
    await expect(input).toBeFocused();
    await expect(dialog.getByRole('option', { name: /编辑器验收笔记/ })).toContainText('工作');
    await dialog.screenshot({ path: info.outputPath(`全局搜索-打开-${width}.png`) });
    const inputTop = (await input.boundingBox())!.y;
    await pickScope('资料');
    // 让光标离开结果区，以第一项为键盘导航的起点。
    await input.hover();
    await input.fill('验收');
    await expect(dialog.getByRole('option')).toHaveCount(2);
    await expect(dialog.locator('mark').first()).toHaveText('验收');
    await expect.poll(async () => Math.abs((await input.boundingBox())!.y - inputTop)).toBeLessThanOrEqual(1);
    await expect(dialog.getByRole('option').first()).toHaveAttribute('aria-selected', 'true');
    await input.press('ArrowDown');
    await expect(dialog.getByRole('option').nth(1)).toHaveAttribute('aria-selected', 'true');
    await expect.poll(() => dialog.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    await dialog.screenshot({ path: info.outputPath(`全局搜索-结果-${width}.png`) });
    await pickScope('标签');
    await expect(input).toHaveValue('验收');
    await expect(dialog.getByRole('option')).toHaveCount(0);
    await expect(dialog.getByText('没有匹配「验收」的结果')).toBeVisible();
    await input.fill('学习');
    await expect(dialog.getByRole('option', { name: /#学习/ })).toBeVisible();
    await input.press('Escape');
    await expect(trigger).toBeFocused();
    await trigger.click();
    await expect(scopePicker).toHaveText('全部类型');
  });
}

test('全局定稿外观跨页面和浮层生效，明暗切换在刷新后保留', async ({ page }, info) => {
  await mockEditorWorkspace(page, []);
  await page.route('**/api/ai/model-settings', route =>
    route.fulfill({
      json: {
        data: {
          configured: false,
          modelId: 'deepseek-flash',
          modelSupported: true,
          supportedModelIds: ['deepseek-flash']
        }
      }
    })
  );
  await page.addInitScript(() => {
    if (!localStorage.getItem('knowra:notes-index-appearance:v1')) {
      localStorage.setItem(
        'knowra:notes-index-appearance:v1',
        JSON.stringify({ mode: 'light', theme: 'mono', shape: 'rounded', deco: 'off' })
      );
    }
  });
  await page.goto('/');
  const shell = page.locator('[data-ni-mode]:has(> #feature-stage)');
  const mode = page.getByRole('button', { name: '切换深色模式' });
  await expect(mode).toBeVisible();
  const skip = page.getByRole('link', { name: '跳到主内容', exact: true });
  await skip.focus();
  await expect(skip).toBeFocused();
  await expect(skip).toHaveCSS('outline-style', 'solid');
  await expect(skip).toHaveCSS('outline-width', '2px');
  for (const name of ['素', '完整', '圆角', '胶囊', '黑白配色', '橙色配色']) {
    await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0);
  }
  await mode.click();
  for (const route of ['/', '/materials', '/materials/notes/note-1', '/knowledge', '/training', '/settings']) {
    await page.goto(`/#${route}`);
    await expect(shell).toHaveAttribute('data-ni-mode', 'dark');
    await expect(shell).toHaveAttribute('data-ni-shape', 'pill');
    await expect(shell).not.toHaveAttribute('data-ni-deco');
    await expect(shell).toHaveAttribute('data-ni-theme', 'orange');
    await expect(page.getByRole('button', { name: '切换浅色模式' })).toBeVisible();
    await expect(shell).toHaveAttribute('data-stage-style', 'soft');
    await expect(page.locator('#feature-stage')).toHaveCSS('background-color', 'rgb(24, 25, 29)');
    const radius = await shell.evaluate(element =>
      getComputedStyle(element).getPropertyValue('--radius-control').trim()
    );
    expect(radius).toBe('6px');
  }
  const appearance = page.getByRole('navigation', { name: '设置分类' }).getByRole('button', { name: /外观/ });
  await appearance.click();
  await page.getByRole('button', { name: '经典平面', exact: true }).click();
  await expect(shell).toHaveAttribute('data-stage-style', 'flat');
  await expect(page.locator('#feature-stage')).toHaveCSS('background-color', 'rgb(26, 28, 32)');
  await page.reload();
  await expect(shell).toHaveAttribute('data-stage-style', 'flat');
  await expect(page.locator('#feature-stage')).toHaveCSS('background-color', 'rgb(26, 28, 32)');
  await appearance.click();
  await page.getByRole('button', { name: '纸面柔影', exact: true }).click();
  await expect(shell).toHaveAttribute('data-stage-style', 'soft');
  await expect(page.locator('#feature-stage')).toHaveCSS('background-color', 'rgb(24, 25, 29)');
  await page.getByRole('button', { name: '暖橙', exact: true }).click();
  await expect(shell).toHaveAttribute('data-accent-color', 'orange');
  expect(await shell.evaluate(element => getComputedStyle(element).getPropertyValue('--brand-base-dark').trim())).toBe(
    '#f08346'
  );
  await page.reload();
  await expect(shell).toHaveAttribute('data-ni-mode', 'dark');
  await appearance.click();
  await expect(page.getByRole('button', { name: '暖橙', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: '预览对话框', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '新建文件夹', exact: true });
  await expect(dialog.locator('xpath=ancestor::*[@data-accent-color][1]')).toHaveAttribute(
    'data-accent-color',
    'orange'
  );
  const folderName = dialog.getByRole('textbox', { name: '文件夹名称' });
  const inputShell = dialog.locator('[class*="inputShell"]');
  await folderName.focus();
  await expect(folderName).toBeFocused();
  await expect(inputShell).not.toHaveCSS('box-shadow', 'none');
  await page.emulateMedia({ forcedColors: 'active' });
  await expect(inputShell).toHaveCSS('outline-style', 'solid');
  await expect(inputShell).toHaveCSS('outline-width', '2px');
  await page.emulateMedia({ forcedColors: 'none' });
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await page.screenshot({ path: info.outputPath('settings-dark.png'), animations: 'disabled' });
  await page.goto('/#/materials');
  const create = page
    .getByRole('article', { name: '笔记索引' })
    .getByRole('toolbar', { name: '笔记索引工具栏' })
    .getByRole('button', { name: '新建', exact: true });
  await create.click();
  const menu = page.getByRole('menu', { name: '新建', exact: true });
  await expect(menu).toBeVisible();
  await expect(menu.locator('..')).toHaveAttribute('data-ni-mode', 'dark');
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(create).toBeFocused();
  await page.getByRole('button', { name: '切换浅色模式' }).click();
  await expect(shell).toHaveAttribute('data-ni-mode', 'light');
  await expect(page.locator('#feature-stage')).toHaveCSS('background-color', 'rgb(251, 252, 253)');
  await page.screenshot({ path: info.outputPath('notes-light.png'), animations: 'disabled' });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('button', { name: '切换深色模式' })).toBeVisible();
});

test('默认图标布局与卡片文件夹按原型展示，类型筛选收进显示选项', async ({ page }, info) => {
  await mockEditorWorkspace(page, []);
  await page.route('**/api/ai/model-settings', route =>
    route.fulfill({
      json: {
        data: {
          configured: false,
          modelId: 'deepseek-flash',
          modelSupported: true,
          supportedModelIds: ['deepseek-flash']
        }
      }
    })
  );
  const folders = ['工作', '灵感箱', '学习资料', '生活'].map((name, index) => ({
    id: `folder-${index + 1}`,
    name,
    parentId: null,
    children: []
  }));
  const notes = [14, 7, 10, 3].flatMap((count, index) =>
    Array.from({ length: count }, (_, number) =>
      createNote('', false, `note-${index}-${number}`, `资料 ${index + 1}-${number + 1}`, folders[index].id)
    )
  );
  await page.route(
    url => url.pathname === '/api/knowledge/folders/tree',
    route => route.fulfill({ json: { data: folders } })
  );
  await page.route(
    url => url.pathname === '/api/knowledge/notes',
    route => route.fulfill({ json: { data: notes } })
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#/materials?scope=root');
  const index = page.getByRole('article', { name: '笔记索引' });
  const toolbar = index.getByRole('toolbar', { name: '笔记索引工具栏' });
  await expect(toolbar.getByRole('button', { name: '图标视图' })).toHaveAttribute('aria-pressed', 'true');
  await expect(toolbar.getByRole('button', { name: '图标视图' })).toHaveCSS('min-height', '22px');
  await toolbar.getByRole('button', { name: /^显示选项/ }).click();
  await page
    .getByRole('group', { name: '类型' })
    .getByRole('button', { name: /^文件夹/ })
    .click();
  await page.keyboard.press('Escape');
  await expect(index.locator('[data-entry-item]')).toHaveCount(4);
  await expect(index.locator('[data-folder-style="illustrated"]')).toHaveCount(4);
  await expect(
    index.locator('[data-kind="folder"]').filter({ hasText: '工作' }).locator('[data-folder-paper]')
  ).toHaveCount(3);
  const heading = index.getByRole('button', { name: /^文件夹\s*4$/ });
  await expect(heading.locator('span > i')).toHaveCount(0);
  await heading.click();
  await expect(index.locator('[data-entry-item]')).toHaveCount(0);
  await heading.click();
  await page.screenshot({ path: info.outputPath('folder-icons.png'), animations: 'disabled' });
  await toolbar.getByRole('button', { name: '卡片视图' }).click();
  const paper = index.locator('[data-folder-style="paper"]');
  await expect(paper).toHaveCount(4);
  await expect(paper.first()).toHaveCSS('height', '74px');
  await page.screenshot({ path: info.outputPath('folder-cards.png'), animations: 'disabled' });
  await page.getByRole('button', { name: '切换深色模式' }).click();
  await page.screenshot({ path: info.outputPath('folder-cards-dark.png'), animations: 'disabled' });
  await page.setViewportSize({ width: 390, height: 844 });
  // 窄屏：标题与工具合为一行，类型筛选与布局切换收进“显示选项”。
  const displayOptions = toolbar.getByRole('button', { name: /^显示选项/ });
  await expect(displayOptions).toHaveCSS('min-height', '44px');
  await expect(paper.first()).toBeInViewport();
  await page.screenshot({ path: info.outputPath('folder-cards-mobile.png'), animations: 'disabled' });
  await page.reload();
  await toolbar.getByRole('button', { name: /^显示选项/ }).click();
  await expect(page.getByRole('group', { name: '类型' }).getByRole('button', { name: /^全部/ })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  await expect(page.getByRole('group', { name: '布局' }).getByRole('button', { name: '图标' })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
});

test('文档与 PDF 图标统一使用胶囊徽标，设置页不再提供切换并在明暗模式中保留', async ({ page }, info) => {
  await mockEditorWorkspace(page, []);
  await page.route('**/api/ai/model-settings', route =>
    route.fulfill({
      json: {
        data: {
          configured: false,
          modelId: 'deepseek-flash',
          modelSupported: true,
          supportedModelIds: ['deepseek-flash']
        }
      }
    })
  );
  const notes = [
    createNote('', false, 'icon-note', '图标笔记', null),
    { ...createNote('', false, 'icon-pdf', '图标 PDF', null), contentKind: 'pdf' }
  ];
  await page.route(
    url => url.pathname === '/api/knowledge/notes',
    route => route.fulfill({ json: { data: notes } })
  );
  await page.goto('/#/settings');
  await page.getByRole('navigation', { name: '设置分类' }).getByRole('button', { name: /外观/ }).click();
  await expect(page.getByRole('heading', { name: '文档图标风格' })).toHaveCount(0);
  await page.goto('/#/materials');
  const document = page.locator('[data-art-kind="document"]');
  const pdf = page.locator('[data-art-kind="pdf"]');
  await expect(document).toContainText('NOTE');
  await expect(pdf).toContainText('PDF');
  await page.screenshot({ path: info.outputPath('icons-capsule-light.png'), animations: 'disabled' });
  await page.getByRole('button', { name: '切换深色模式' }).click();
  await expect(document).toContainText('NOTE');
  await expect(pdf).toContainText('PDF');
  await page.screenshot({ path: info.outputPath('icons-capsule-dark.png'), animations: 'disabled' });
});

test('外栏和侧栏颜色及外形可独立调整并持久保存', async ({ page }, info) => {
  await mockEditorWorkspace(page, []);
  await page.route('**/api/ai/model-settings', route =>
    route.fulfill({
      json: {
        data: {
          configured: false,
          modelId: 'deepseek-flash',
          modelSupported: true,
          supportedModelIds: ['deepseek-flash']
        }
      }
    })
  );
  await page.goto('/#/settings');
  await page.getByRole('navigation', { name: '设置分类' }).getByRole('button', { name: /外观/ }).click();
  const outer = page.getByRole('heading', { name: '外栏背景', exact: true }).locator('xpath=../..');
  const topbarSetting = page.getByRole('heading', { name: '顶部栏背景', exact: true }).locator('xpath=../..');
  const railSetting = page.getByRole('heading', { name: '左侧模块栏背景', exact: true }).locator('xpath=../..');
  const sidebarSetting = page.getByRole('heading', { name: '上下文侧栏背景', exact: true }).locator('xpath=../..');
  await outer.getByRole('textbox', { name: '十六进制颜色' }).fill('#cdd9e6');
  await topbarSetting.getByRole('textbox', { name: '十六进制颜色' }).fill('#ddeeff');
  await railSetting.getByRole('textbox', { name: '十六进制颜色' }).fill('#ccddee');
  await sidebarSetting.getByRole('textbox', { name: '十六进制颜色' }).fill('#f4f0e8');
  await page.getByRole('switch', { name: '独立间距' }).locator('xpath=ancestor::label').click();
  await page.getByRole('switch', { name: '四角圆角' }).locator('xpath=ancestor::label').click();
  await page.getByRole('switch', { name: '细边线' }).locator('xpath=ancestor::label').click();
  await page.reload();
  await page.getByRole('navigation', { name: '设置分类' }).getByRole('button', { name: /外观/ }).click();
  await expect(page.getByRole('switch', { name: '四角圆角' })).toBeChecked();
  await expect(outer.getByRole('textbox', { name: '十六进制颜色' })).toHaveValue('#cdd9e6');
  await page.goto('/#/materials');
  const shell = page.locator('[data-ni-mode]:has(> #feature-stage)');
  const sidebar = page.getByRole('complementary', { name: '资料上下文导航' });
  const stage = page.locator('#feature-stage');
  await expect(shell).toHaveAttribute('data-sidebar-card', 'true');
  await expect(page.getByRole('banner', { name: '全局顶栏' })).toHaveCSS('background-color', 'rgb(221, 238, 255)');
  await expect(page.getByRole('navigation', { name: '工作域导航' })).toHaveCSS(
    'background-color',
    'rgb(204, 221, 238)'
  );
  await expect(sidebar).toHaveCSS('background-color', 'rgb(244, 240, 232)');
  await expect(sidebar).toHaveCSS('border-top-right-radius', '12px');
  await expect(sidebar).toHaveCSS('outline-width', '1px');
  const gap = await sidebar.evaluate(element => {
    const main = document.getElementById('feature-stage')!;
    return main.getBoundingClientRect().left - element.getBoundingClientRect().right;
  });
  expect(gap).toBeGreaterThan(0);
  await expect(stage).toHaveCSS('border-top-left-radius', '12px');
  await page.screenshot({ path: info.outputPath('sidebar-independent.png'), animations: 'disabled' });
  await page.getByRole('button', { name: '切换深色模式' }).click();
  await expect(sidebar).not.toHaveCSS('background-color', 'rgb(244, 240, 232)');
  await page.screenshot({ path: info.outputPath('sidebar-independent-dark.png'), animations: 'disabled' });
});

test('侧栏内容独立滚动，桌面和窄屏新建入口保持尺寸及完整菜单', async ({ page }, info) => {
  await mockEditorWorkspace(page, []);
  await page.route(
    url => url.pathname === '/api/knowledge/folders/tree',
    route =>
      route.fulfill({
        json: {
          data: Array.from({ length: 30 }, (_, index) => ({
            id: `folder-${index + 1}`,
            name: `目录 ${index + 1}`,
            parentId: null,
            children: []
          }))
        }
      })
  );
  await page.setViewportSize({ width: 1440, height: 700 });
  await page.goto('/#/materials');
  const sidebar = page.getByRole('complementary', { name: '资料上下文导航' });
  const lastFolder = sidebar.getByRole('treeitem').last();
  const scroll = sidebar.locator('[class*="scrollBody"]');
  const trash = sidebar.getByRole('button', { name: /回收站/ });
  await expect(sidebar.getByRole('region', { name: '已加载笔记 · 最近更新时间分布' })).toHaveCount(0);
  await expect(sidebar.getByRole('treeitem')).toHaveCount(30);
  const position = await lastFolder.boundingBox();
  const trashBefore = await trash.boundingBox();
  await scroll.evaluate(element => {
    element.scrollTop = element.scrollHeight;
  });
  const moved = await lastFolder.boundingBox();
  expect(position!.y - moved!.y).toBeGreaterThan(100);
  expect((await trash.boundingBox())!.y).toBe(trashBefore!.y);
  await expect(lastFolder).toBeInViewport();
  await page.screenshot({ path: info.outputPath('sidebar-scroll.png') });
  for (const { width, targetSize } of [
    { width: 1440, targetSize: 28 },
    { width: 390, targetSize: 44 }
  ]) {
    await page.setViewportSize({ width, height: 844 });
    const toolbar = page.getByRole('article', { name: '笔记索引' }).getByRole('toolbar', { name: '笔记索引工具栏' });
    const create = toolbar.getByRole('button', { name: '新建', exact: true });
    await expect(create).toBeVisible();
    const box = await create.boundingBox();
    expect(box!.width).toBe(targetSize);
    expect(box!.height).toBe(targetSize);
    await create.click();
    const menu = page.getByRole('menu', { name: '新建', exact: true });
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('menuitem')).toHaveText(['新建笔记', '新建文件夹', '导入 PDF', '导入 Markdown']);
    for (const name of ['新建笔记', '新建文件夹', '导入 PDF', '导入 Markdown']) {
      await expect(menu.getByRole('menuitem', { name, exact: true })).toBeEnabled();
    }
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(create).toBeFocused();
    // 关闭后仍可通过键盘重新打开，不遗留失效触发器或焦点。
    await page.keyboard.press('Space');
    await expect(menu).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(create).toBeFocused();
  }
});

for (const { label, hasTouch, viewport } of [
  { label: '手机鼠标', hasTouch: false, viewport: { width: 390, height: 844 } },
  { label: '手机触屏', hasTouch: true, viewport: { width: 390, height: 844 } },
  { label: '767px 手机边界鼠标', hasTouch: false, viewport: { width: 767, height: 900 } },
  { label: '767px 手机边界触屏', hasTouch: true, viewport: { width: 767, height: 900 } },
  { label: '768px 平板边界鼠标', hasTouch: false, viewport: { width: 768, height: 900 } },
  { label: '768px 平板边界触屏', hasTouch: true, viewport: { width: 768, height: 900 } },
  { label: '宽屏鼠标', hasTouch: false, viewport: { width: 1024, height: 900 } },
  { label: '宽屏触屏', hasTouch: true, viewport: { width: 1024, height: 900 } }
]) {
  test.describe(`${label}共享图标按钮`, () => {
    // 复用 fixture context，确保 syntheticNetwork 的请求和 WebSocket 隔离始终生效。
    test.use({ hasTouch, viewport });
    test(viewport.width < 768 ? '手机宽度保留44px点击区域' : '宽屏使用图标按钮声明尺寸', async ({ page }) => {
      await mockEditorWorkspace(page, []);
      await page.goto('/#/materials');
      const index = page.getByRole('article', { name: '笔记索引' });
      for (const [button, regularSize] of [
        [index.getByRole('button', { name: '筛选', exact: true }), 28],
        [index.getByRole('button', { name: /^显示选项/ }), 28],
        [index.getByRole('button', { name: '上一页', exact: true }), 24],
        [index.getByRole('button', { name: '下一页', exact: true }), 24]
      ] as const) {
        await expect(button).toBeVisible();
        const box = await button.boundingBox();
        if (viewport.width < 768) {
          expect(Number(box!.width.toFixed(3))).toBeGreaterThanOrEqual(44);
          expect(Number(box!.height.toFixed(3))).toBeGreaterThanOrEqual(44);
        } else {
          expect(box!.width).toBeCloseTo(regularSize, 3);
          expect(box!.height).toBeCloseTo(regularSize, 3);
        }
      }
    });
  });
}

test('强制色保留页签和表单焦点，错误字段继续报告校验错误', async ({ page }) => {
  await mockEditorWorkspace(page, []);
  await page.goto('/#/showcase');
  await page.emulateMedia({ forcedColors: 'active', reducedMotion: 'reduce' });
  await page.keyboard.press('Tab');
  const title = page.getByRole('textbox', { name: '标题', exact: true });
  const invalid = page.getByRole('textbox', { name: '路径', exact: true });
  const search = page.getByRole('searchbox', { name: '搜索', exact: true });
  const select = page.getByRole('button', { name: /排序方式/ });
  const tab = page.getByRole('tab', { name: '概览', exact: true });
  for (const control of [title, invalid, search, select, tab]) {
    await control.focus();
    await expect(control).toBeFocused();
    const ring = control === title || control === invalid || control === search ? control.locator('..') : control;
    await expect(ring).toHaveCSS('outline-style', 'solid');
    await expect(ring).toHaveCSS('outline-width', '2px');
  }
  await expect(invalid).toHaveAttribute('aria-invalid', 'true');
  await expect(invalid).toHaveAccessibleDescription(/路径已被占用/);
});

for (const mode of ['light', 'dark']) {
  test(`${mode}：主按钮纸感样式不覆盖禁用反馈`, async ({ page }) => {
    await mockEditorWorkspace(page, []);
    await page.addInitScript(
      appearance => {
        localStorage.setItem('knowra:notes-index-appearance:v1', JSON.stringify(appearance));
      },
      { mode }
    );
    await page.goto('/#/showcase');
    const shell = page.locator('[data-ni-mode]:has(> #feature-stage)');
    await expect(shell).not.toHaveAttribute('data-button-style');
    for (const name of ['默认', '保存']) {
      const button = page.getByRole('button', { name, exact: true, disabled: true });
      await expect(button).toBeDisabled();
      await expect(button).toHaveCSS('box-shadow', 'none');
      await expect(button).toHaveCSS('opacity', '0.65');
      await expect(button).toHaveCSS('cursor', 'not-allowed');
      const colors = await button.evaluate(element => {
        const computed = getComputedStyle(element);
        const probe = document.createElement('span');
        probe.style.cssText =
          'color:var(--text-muted);background:var(--surface-hover);border:1px solid var(--border-subtle)';
        element.append(probe);
        const neutral = getComputedStyle(probe);
        const result = {
          actual: [computed.color, computed.backgroundColor, computed.borderTopColor],
          expected: [neutral.color, neutral.backgroundColor, neutral.borderTopColor]
        };
        probe.remove();
        return result;
      });
      expect(colors.actual).toEqual(colors.expected);
    }
    // 默认按钮使用主题浮层底色、细边和轻投影；禁用态仍须清除投影。
    const pill = page.getByRole('button', { name: '默认胶囊', exact: true });
    const raisedColor = await pill.evaluate(element => {
      const probe = document.createElement('span');
      probe.style.backgroundColor = 'var(--surface-raised)';
      element.append(probe);
      const color = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return color;
    });
    await expect(pill).toHaveCSS('background-color', raisedColor);
    await expect(pill).toHaveCSS('border-top-width', '1px');
    await expect(pill).not.toHaveCSS('box-shadow', 'none');
    await expect(page.getByRole('button', { name: '发布', exact: true })).not.toHaveCSS('box-shadow', 'none');
  });
}

test('待办详情预览可从顶栏切换场景', async ({ page }) => {
  await mockEditorWorkspace(page, []);
  await page.goto('/#/showcase/todo-detail');
  const group = page.getByRole('group', { name: '预览场景' });
  for (const [label, title] of [
    ['主线任务', 'Knowra 待办侧栏视觉改版'],
    ['暂停 / 逾期', '补充 API 权限集成测试']
  ]) {
    const button = group.getByRole('button', { name: label });
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('complementary', { name: '待办详情预览：' + title })).toBeVisible();
  }
});

for (const width of [1280, 390]) {
  test(`待办在 ${width}px 下逐项成卡，展开的步骤归入所属支线`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 840 });
    await mockEditorWorkspace(page, []);
    const now = new Date('2026-12-09T12:00:00');
    await page.clock.setFixedTime(now);
    const plannedDate = localDateOf(now);
    const tomorrow = addDays(plannedDate, 1);
    let todos: Todo[] = [];
    for (const command of [
      { type: 'create', id: 'print', parentId: null, title: '打印课程材料', plannedDate },
      { type: 'create', id: 'organize', parentId: 'print', title: '整理打印清单' },
      { type: 'create', id: 'read', parentId: null, title: '阅读收藏文章', plannedDate },
      { type: 'create', id: 'review', parentId: null, title: '复习课程笔记', plannedDate: tomorrow },
      { type: 'create', id: 'practice', parentId: null, title: '完成课后练习', plannedDate: tomorrow }
    ] as const) {
      todos = mergeTodoChanges(todos, applyTodoCommand(todos, command, { now: now.toISOString() }).changed);
    }
    await page.route('**/api/todos', route => route.fulfill({ json: { data: { todos } } }));
    const card = (title: string) =>
      page.getByRole('listitem').filter({ has: page.getByRole('button', { name: `打开「${title}」详情` }) });
    const expectCards = async (first: Locator, second: Locator) => {
      await expect(first).toBeVisible();
      await expect(second).toBeVisible();
      const a = (await first.boundingBox())!;
      const b = (await second.boundingBox())!;
      expect(Math.max(b.y - a.y - a.height, a.y - b.y - b.height)).toBeGreaterThanOrEqual(8);
      for (const box of [a, b]) {
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(width);
      }
      await expect(first).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    };
    await page.goto('/#/learning/plan');
    const group = page.locator('section').filter({ has: page.getByRole('button', { name: /^明天 ·/ }) });
    const list = group.locator(':scope > [role="list"]');
    await expectCards(list.locator(card('复习课程笔记')), list.locator(card('完成课后练习')));
    await page.screenshot({ path: info.outputPath('计划日期分组.png') });

    const parent = card('打印课程材料');
    const sibling = card('阅读收藏文章');
    for (const route of ['/learning', '/learning/sidelines']) {
      await page.goto(`/#${route}`);
      await expect(parent).toBeVisible();
      await expect(sibling).toBeVisible();
      if (route.endsWith('sidelines')) {
        await parent.getByRole('button', { name: '展开「打印课程材料」的步骤' }).click();
        await expect(parent.getByRole('checkbox', { name: '完成「整理打印清单」' })).toBeVisible();
        await expect(parent.getByRole('textbox', { name: '添加步骤' })).toBeVisible();
      }
      await expectCards(parent, sibling);
      await page.screenshot({
        path: info.outputPath(route.endsWith('sidelines') ? '支线步骤展开.png' : '今日安排.png')
      });
    }
    await parent.getByRole('button', { name: '收起「打印课程材料」的步骤' }).click();
    await expect(parent.getByRole('checkbox', { name: '完成「整理打印清单」' })).toHaveCount(0);
  });
}

test('待办行的今日快捷操作使用主题强调色，窄屏收起，键盘可加入今天', async ({ page }) => {
  await mockEditorWorkspace(page, []);
  const desktop = { width: 1280, height: 800 };
  await page.setViewportSize(desktop);
  let todos = applyTodoCommand(
    [],
    { type: 'create', id: 'carryover', parentId: null, title: '整理笔记', plannedDate: '2020-01-01' },
    { now: new Date().toISOString() }
  ).changed;
  await page.route('**/api/todos', route => route.fulfill({ json: { data: { todos } } }));
  await page.route('**/api/todos/commands', route => {
    const { command } = route.request().postDataJSON() as { command: TodoCommand };
    const { changed } = applyTodoCommand(todos, command, { now: new Date().toISOString() });
    todos = mergeTodoChanges(todos, changed);
    return route.fulfill({ json: { data: { changed } } });
  });

  await page.goto('/#/learning');
  const action = page.getByRole('button', { name: '把「整理笔记」加入今天' });
  await expect(action).toHaveText('今天继续');
  const tint = await action.evaluate(button => {
    const probe = document.createElement('span');
    probe.style.backgroundColor = 'var(--accent-soft)';
    button.append(probe);
    const color = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return color;
  });
  await expect(action).toHaveCSS('background-color', tint);
  await action.hover();
  await expect(action).not.toHaveCSS('background-color', tint);
  await page.setViewportSize({ ...desktop, width: 850 });
  await expect(action).toBeHidden();
  await expect(page.getByRole('button', { name: '把「整理笔记」改到明天' })).toBeVisible();

  await page.mouse.move(0, 0);
  await page.setViewportSize(desktop);
  await page.goto('/#/learning/sidelines');
  await expect(action).toHaveText('加入今天');
  await expect(action).toHaveCSS('background-color', tint);
  await action.press('Enter');
  await expect(page.getByRole('button', { name: '把「整理笔记」改到明天' })).toBeVisible();
});

test('原窗口在系统通知返回前关闭后，第二个窗口展示提醒并回写', async ({ page, context }) => {
  const first = await context.newPage();
  const at = new Date(Date.now() - 1000).toISOString();
  const title = '跨窗口提醒';
  let todos = applyTodoCommand([], { type: 'create', id: 'cross-window', parentId: null, title }, { now: at }).changed;
  todos = applyTodoCommand(
    todos,
    {
      type: 'setReminder',
      id: 'cross-window',
      expectedRevision: todos[0]!.revision,
      reminder: { kind: 'fixed', at }
    },
    { now: at }
  ).changed;
  const commands: TodoCommand[] = [];
  for (const tab of [first, page]) {
    await mockEditorWorkspace(tab, []);
    await tab.route('**/api/todos', route => route.fulfill({ json: { data: { todos } } }));
    await tab.route('**/api/todos/commands', route => {
      const { command } = route.request().postDataJSON() as { command: TodoCommand };
      commands.push(command);
      const { changed } = applyTodoCommand(todos, command, { now: new Date().toISOString() });
      todos = mergeTodoChanges(todos, changed);
      return route.fulfill({ json: { data: { changed } } });
    });
  }
  await first.addInitScript(() => {
    window.knowraDesktop = {
      onPrepareClose() {},
      onCancelClose() {},
      notify: () => {
        document.documentElement.dataset.notificationPending = 'true';
        return new Promise<boolean>(() => {});
      }
    };
  });
  await page.clock.install();
  await first.goto('/#/learning/sidelines');
  await expect(first.locator('html')).toHaveAttribute('data-notification-pending', 'true');
  await page.goto('/#/learning/sidelines');
  await expect(page.getByRole('checkbox', { name: '完成「跨窗口提醒」' })).toBeVisible();
  await page.clock.fastForward(30_000);
  await expect(page.getByRole('alert').filter({ hasText: title })).toHaveCount(0);
  expect(commands).toEqual([]);
  await first.close();
  await expect
    .poll(() =>
      page.evaluate(
        async () =>
          (await navigator.locks.query()).held?.filter(lock => lock.name?.includes('cross-window')).length ?? 0
      )
    )
    .toBe(0);
  await page.clock.fastForward(30_000);
  await expect(page.getByRole('alert').filter({ hasText: title })).toBeVisible();
  await expect.poll(() => commands).toEqual([{ type: 'ackReminder', id: 'cross-window', dueAt: at, outcome: 'fired' }]);
});

test('短视口内可透过提醒间隙点击、滚动提醒并使用限时撤销', async ({ page }) => {
  await mockEditorWorkspace(page, []);
  await page.setViewportSize({ width: 960, height: 480 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  let todos: Todo[] = [];
  const now = Date.now();
  const apply = (command: TodoCommand, time = Date.now()) => {
    const { changed } = applyTodoCommand(todos, command, { now: new Date(time).toISOString() });
    todos = mergeTodoChanges(todos, changed);
    return changed;
  };
  apply({ type: 'create', id: 'target', parentId: null, title: '测试撤销' });
  for (let i = 0; i < 12; i++) {
    const id = 'notice-' + i;
    const [created] = apply({ type: 'create', id, parentId: null, title: '提醒 ' + i }, now - 2000);
    apply(
      {
        type: 'setReminder',
        id,
        expectedRevision: created!.revision,
        reminder: { kind: 'fixed', at: new Date(now - 1000).toISOString() }
      },
      now - 2000
    );
  }
  await page.route('**/api/todos', route => route.fulfill({ json: { data: { todos } } }));
  await page.route('**/api/todos/commands', route =>
    route.fulfill({ json: { data: { changed: apply(route.request().postDataJSON().command) } } })
  );
  await page.goto('/#/learning/sidelines');
  const notifications = page.getByRole('region', { name: '通知', exact: true });
  await expect(notifications.getByRole('alert')).toHaveCount(12);
  // 在通知下方放一个按钮，真实点击两张卡片之间的空白。
  const gap = await notifications.evaluate(stack => {
    const [first, second] = stack.querySelectorAll('[role="alert"]');
    const upper = first!.getBoundingClientRect();
    const lower = second!.getBoundingClientRect();
    const x = upper.x + upper.width / 2;
    const y = (upper.bottom + lower.top) / 2;
    const button = document.createElement('button');
    button.textContent = '通知下方的按钮';
    Object.assign(button.style, {
      position: 'fixed',
      left: x - 15 + 'px',
      top: y - 12 + 'px',
      width: '30px',
      height: '24px',
      zIndex: String(Number(getComputedStyle(stack).zIndex) - 1)
    });
    stack.before(button);
    return { x, y };
  });
  await page.mouse.click(gap.x, gap.y);
  const underlying = page.getByRole('button', { name: '通知下方的按钮' });
  await expect(underlying).toBeFocused();
  await underlying.evaluate(button => button.remove());
  await page.getByRole('checkbox', { name: '完成「测试撤销」', exact: true }).click();
  const undo = notifications.getByRole('button', { name: '撤销', exact: true });
  await expect(undo).toBeInViewport();
  await notifications.getByRole('alert').first().hover();
  await page.mouse.wheel(0, 600);
  await expect.poll(() => notifications.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  await expect(undo).toBeInViewport();
  await undo.click();
  await expect(page.getByRole('checkbox', { name: '完成「测试撤销」', exact: true })).toBeVisible();
});

test('工作台全高三岛与贴边分栏在笔记预览、编辑检查器与知识库检查器间保持一致', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1280, height: 800 });
  await mockEditorWorkspace(page, []);

  await page.goto('/#/settings');
  await page.getByRole('navigation', { name: '设置分类' }).getByRole('button', { name: /外观/ }).click();
  await page.getByRole('button', { name: '全高三岛', exact: true }).click();
  await expect(page.getByRole('button', { name: '全高三岛', exact: true })).toHaveAttribute('aria-pressed', 'true');

  // 笔记索引：左侧目录岛、中间索引岛与右侧全高预览岛之间均有外栏间隙，舞台外壳透明。
  await page.goto('/#/materials');
  const stage = page.locator('#feature-stage');
  await page.getByRole('button', { name: '预览栏', exact: true }).click();
  const preview = page.getByRole('complementary', { name: '笔记预览' });
  await expect(preview).toBeVisible();
  await expect(stage).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(preview).toHaveCSS('border-top-left-radius', '12px');
  const indexRects = await preview.evaluate(aside => {
    const main = aside.previousElementSibling!;
    return {
      mainHeight: main.getBoundingClientRect().height,
      asideHeight: aside.getBoundingClientRect().height,
      gap: aside.getBoundingClientRect().left - main.getBoundingClientRect().right
    };
  });
  expect(Math.abs(indexRects.mainHeight - indexRects.asideHeight)).toBeLessThanOrEqual(2);
  expect(indexRects.gap).toBeGreaterThanOrEqual(4);
  expect(indexRects.gap).toBeLessThanOrEqual(6);

  // 笔记编辑：打开检查器后同样形成全高三岛。
  await page.goto('/#/materials/notes/note-1');
  const editorToggle = page.getByRole('button', { name: '切换文档检查器', exact: true });
  if ((await editorToggle.getAttribute('aria-pressed')) !== 'true') await editorToggle.click();
  const editorInspector = page.getByRole('complementary', { name: '文档检查器' });
  await expect(editorInspector).toBeVisible();
  await expect(stage).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(editorInspector).toHaveCSS('border-top-left-radius', '12px');

  // 知识库：检查器随「贴边分栏」切换为 0px 圆角贴边分隔。
  await page.goto('/#/knowledge');
  await page.getByRole('button', { name: '详情栏', exact: true }).click();
  const knowledgeInspector = page.getByRole('complementary', { name: '知识检查器' });
  await expect(knowledgeInspector).toBeVisible();
  await expect(stage).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(knowledgeInspector).toHaveCSS('border-top-left-radius', '12px');

  await page.goto('/#/settings');
  await page.getByRole('navigation', { name: '设置分类' }).getByRole('button', { name: /外观/ }).click();
  await page.getByRole('button', { name: '连体贴边', exact: true }).click();
  await page.goto('/#/knowledge');
  await expect(knowledgeInspector).toHaveCSS('border-top-left-radius', '0px');
  await expect(stage).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
});
