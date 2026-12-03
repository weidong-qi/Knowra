import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ScopedAppearanceProvider } from '../../components/ui/overlay/ScopedAppearance';
import { notesIndexAppearanceProps } from '../notes/NotesIndexAppearance';
import {
  DEFAULT_NOTES_INDEX_APPEARANCE,
  NOTES_INDEX_APPEARANCE_KEY,
  setNotesIndexAppearance,
  useNotesIndexAppearance
} from '../notes/notesIndexAppearanceModel';
import { OverlayMaterialSettings } from './OverlayMaterialSettings';

function SettingsSurface() {
  const appearance = useNotesIndexAppearance();
  return (
    <ScopedAppearanceProvider value={notesIndexAppearanceProps(appearance)}>
      <OverlayMaterialSettings />
    </ScopedAppearanceProvider>
  );
}

beforeEach(() => {
  localStorage.clear();
  act(() => setNotesIndexAppearance(DEFAULT_NOTES_INDEX_APPEARANCE));
});
afterEach(cleanup);

describe('浮层材质设置', () => {
  it('默认使用硫酸纸腰封并保存所选图标样式', async () => {
    render(<SettingsSurface />);
    expect(screen.getByRole('button', { name: '硫酸纸腰封' })).toHaveAttribute('aria-pressed', 'true');
    for (const [name, style] of [
      ['硫酸纸腰封 V2', 'wrap-v2'],
      ['纯粹画报', 'poster'],
      ['日晕纸刊 · 斜体版', 'italic'],
      ['硫酸纸腰封', 'wrap']
    ]) {
      await userEvent.click(screen.getByRole('button', { name }));
      expect(screen.getByRole('button', { name })).toHaveAttribute('aria-pressed', 'true');
      expect(JSON.parse(localStorage.getItem(NOTES_INDEX_APPEARANCE_KEY)!)).toMatchObject({ fileIconStyle: style });
    }
  });
  it('切换后保存，并让菜单及子菜单 portal 复用当前材质与明暗模式', async () => {
    const user = userEvent.setup();
    const { container } = render(<SettingsSurface />);
    expect(screen.getByRole('button', { name: '素净纸白' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: '磨砂亚克力' }));
    expect(screen.getByRole('button', { name: '磨砂亚克力' })).toHaveAttribute('aria-pressed', 'true');
    expect(JSON.parse(localStorage.getItem(NOTES_INDEX_APPEARANCE_KEY)!)).toMatchObject({ overlayMaterial: 'acrylic' });
    act(() => setNotesIndexAppearance({ mode: 'dark' }));
    const trigger = screen.getByRole('button', { name: '预览菜单' });
    await user.click(trigger);
    const menu = await screen.findByRole('menu', { name: '预览菜单' });
    expect(container).not.toContainElement(menu);
    expect(menu.closest('[data-overlay-material]')).toHaveAttribute('data-overlay-material', 'acrylic');
    expect(menu.closest('[data-ni-mode]')).toHaveAttribute('data-ni-mode', 'dark');
    await user.click(screen.getByRole('menuitem', { name: '状态' }));
    const submenu = await screen.findByRole('menu', { name: '状态' });
    expect(submenu.closest('[data-overlay-material]')).toHaveAttribute('data-overlay-material', 'acrylic');
    expect(submenu.closest('[data-ni-mode]')).toHaveAttribute('data-ni-mode', 'dark');
    expect(screen.getByRole('menuitem', { name: '不可用选项' })).toHaveAttribute('aria-disabled', 'true');
    const status = screen.getByRole('menuitem', { name: '状态' });
    expect(status).toHaveFocus();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
    await waitFor(() => expect(trigger).toHaveFocus());
    await user.keyboard(' ');
    await waitFor(() => expect(screen.getByRole('menuitem', { name: '状态' })).toHaveFocus());
    for (const key of ['{ArrowLeft}', '{Escape}']) {
      await user.keyboard('{ArrowRight}');
      await waitFor(() => expect(screen.getByRole('menuitem', { name: '草稿' })).toHaveFocus());
      await user.keyboard(key);
      await waitFor(() => expect(screen.queryByRole('menu', { name: '状态' })).not.toBeInTheDocument());
      expect(screen.getByRole('menu', { name: '预览菜单' })).toBeInTheDocument();
      expect(screen.getByRole('menuitem', { name: '状态' })).toHaveFocus();
    }
    await user.keyboard('{Escape}');
    await waitFor(() => expect(trigger).toHaveFocus());
    await user.click(screen.getByRole('button', { name: '素净纸白' }));
    await user.click(screen.getByRole('button', { name: '预览菜单' }));
    expect(screen.getByRole('menu').closest('[data-overlay-material]')).toHaveAttribute(
      'data-overlay-material',
      'paper'
    );
  });
});

it('对话框与外观偏好持久化，弹窗继承深色模式并在关闭后恢复焦点', async () => {
  const user = userEvent.setup();
  render(<SettingsSurface />);
  expect(screen.queryByRole('heading', { name: '按钮样式' })).not.toBeInTheDocument();
  expect(screen.queryByRole('group', { name: '按钮样式' })).not.toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: '文档图标风格' })).not.toBeInTheDocument();
  expect(screen.queryByRole('group', { name: '文档图标风格' })).not.toBeInTheDocument();
  for (const name of ['暖橙', '内嵌托盘']) {
    await user.click(screen.getByRole('button', { name }));
    expect(screen.getByRole('button', { name })).toHaveAttribute('aria-pressed', 'true');
  }
  expect(JSON.parse(localStorage.getItem(NOTES_INDEX_APPEARANCE_KEY)!)).toMatchObject({
    accentColor: 'orange',
    dialogStyle: 'tray'
  });
  act(() => setNotesIndexAppearance({ mode: 'dark' }));
  const trigger = screen.getByRole('button', { name: '预览对话框' });
  await user.click(trigger);
  const scope = screen.getByRole('dialog', { name: '新建文件夹' }).closest('[data-dialog-style]');
  expect(scope).toHaveAttribute('data-accent-color', 'orange');
  expect(scope).toHaveAttribute('data-dialog-style', 'tray');
  expect(scope).not.toHaveAttribute('data-button-style');
  expect(scope).not.toHaveAttribute('data-default-button-style');
  expect(scope).toHaveAttribute('data-ni-mode', 'dark');
  await user.keyboard('{Escape}');
  await waitFor(() => expect(trigger).toHaveFocus());
  cleanup();
  render(<SettingsSurface />);
  for (const name of ['暖橙', '内嵌托盘']) {
    expect(screen.getByRole('button', { name })).toHaveAttribute('aria-pressed', 'true');
  }
});

it('侧栏外形和每种模式的背景分别保存', async () => {
  const user = userEvent.setup();
  render(<SettingsSurface />);
  const outer = screen.getByRole('heading', { name: '外栏背景' }).parentElement!.parentElement!;
  const sidebar = screen.getByRole('heading', { name: '上下文侧栏背景' }).parentElement!.parentElement!;
  const outerInput = within(outer).getByRole('textbox', { name: '十六进制颜色' });
  const sidebarInput = within(sidebar).getByRole('textbox', { name: '十六进制颜色' });
  await user.clear(outerInput);
  await user.type(outerInput, '#123456');
  await user.clear(sidebarInput);
  await user.type(sidebarInput, '#abcdef');
  await user.click(screen.getByRole('switch', { name: '独立间距' }));
  await user.click(screen.getByRole('switch', { name: '细边线' }));
  expect(JSON.parse(localStorage.getItem(NOTES_INDEX_APPEARANCE_KEY)!)).toMatchObject({
    shellColorLight: '#123456',
    sidebarColorLight: '#abcdef',
    sidebarCard: true,
    sidebarRounded: false,
    sidebarBorder: true
  });
  act(() => setNotesIndexAppearance({ mode: 'dark' }));
  const darkOuter = screen.getByRole('heading', { name: '外栏背景' }).parentElement!.parentElement!;
  expect(within(darkOuter).getByRole('textbox', { name: '十六进制颜色' })).toHaveValue('#101114');
  expect(JSON.parse(localStorage.getItem(NOTES_INDEX_APPEARANCE_KEY)!)).toMatchObject({
    shellColorDark: null,
    sidebarColorDark: null
  });
});

it('文档检查器样式切换后即时保存并在重新挂载后保留', async () => {
  const user = userEvent.setup();
  render(<SettingsSurface />);
  const floatBtn = screen.getByRole('button', { name: '浮岛卡片' });
  const dockedBtn = screen.getByRole('button', { name: '贴边分栏' });
  expect(floatBtn).toHaveAttribute('aria-pressed', 'true');
  expect(dockedBtn).toHaveAttribute('aria-pressed', 'false');
  await user.click(dockedBtn);
  expect(dockedBtn).toHaveAttribute('aria-pressed', 'true');
  expect(floatBtn).toHaveAttribute('aria-pressed', 'false');
  expect(JSON.parse(localStorage.getItem(NOTES_INDEX_APPEARANCE_KEY)!)).toMatchObject({
    inspectorStyle: 'docked'
  });
  cleanup();
  render(<SettingsSurface />);
  expect(screen.getByRole('button', { name: '贴边分栏' })).toHaveAttribute('aria-pressed', 'true');
});

it('功能页面质感切换后即时保存并在重新挂载后保留', async () => {
  const user = userEvent.setup();
  render(<SettingsSurface />);
  const softBtn = screen.getByRole('button', { name: '纸面柔影' });
  const flatBtn = screen.getByRole('button', { name: '经典平面' });
  expect(softBtn).toHaveAttribute('aria-pressed', 'true');
  expect(flatBtn).toHaveAttribute('aria-pressed', 'false');
  await user.click(flatBtn);
  expect(flatBtn).toHaveAttribute('aria-pressed', 'true');
  expect(softBtn).toHaveAttribute('aria-pressed', 'false');
  expect(JSON.parse(localStorage.getItem(NOTES_INDEX_APPEARANCE_KEY)!)).toMatchObject({
    stageStyle: 'flat'
  });
  cleanup();
  render(<SettingsSurface />);
  expect(screen.getByRole('button', { name: '经典平面' })).toHaveAttribute('aria-pressed', 'true');
});

it('工作台布局预设可一键切换全高三岛与连体贴边，自定义组合时取消预设高亮', async () => {
  const user = userEvent.setup();
  render(<SettingsSurface />);
  const threeIslandBtn = screen.getByRole('button', { name: '全高三岛' });
  const dockedPresetBtn = screen.getByRole('button', { name: '连体贴边' });
  expect(threeIslandBtn).toHaveAttribute('aria-pressed', 'false');
  expect(dockedPresetBtn).toHaveAttribute('aria-pressed', 'false');

  await user.click(threeIslandBtn);
  expect(threeIslandBtn).toHaveAttribute('aria-pressed', 'true');
  expect(JSON.parse(localStorage.getItem(NOTES_INDEX_APPEARANCE_KEY)!)).toMatchObject({
    sidebarCard: true,
    sidebarRounded: true,
    inspectorStyle: 'float'
  });

  await user.click(screen.getByRole('button', { name: '贴边分栏' }));
  expect(threeIslandBtn).toHaveAttribute('aria-pressed', 'false');
  expect(dockedPresetBtn).toHaveAttribute('aria-pressed', 'false');

  await user.click(dockedPresetBtn);
  expect(dockedPresetBtn).toHaveAttribute('aria-pressed', 'true');
  expect(JSON.parse(localStorage.getItem(NOTES_INDEX_APPEARANCE_KEY)!)).toMatchObject({
    sidebarCard: false,
    sidebarRounded: false,
    inspectorStyle: 'docked'
  });
});
