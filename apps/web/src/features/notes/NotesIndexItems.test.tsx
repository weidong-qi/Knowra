import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps, ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { createEmptyWorkspaceSnapshot, type Note, type WorkspaceApi } from '@study-accelerator/web-core';
import { AppStoreProvider } from '../../store/AppStoreProvider';
import { createAppStore } from '../../store/createAppStore';
import { IndexTile, NotesTable } from './NotesIndexItems';
import { ItemFavorite, notePreview } from './NotesIndexItemMeta';
import { NotesIndexArt } from './NotesIndexArt';
import { formatUpdatedAt } from './notesIndexModel';
import { DEFAULT_DISPLAY_PROPERTIES } from './notesIndexPresentation';

const note: Note = {
  id: 'note',
  title: '真实笔记',
  folderId: null,
  rawMarkdown: '# 研究\n正文 **重点** [链接](https://example.com)',
  tagIds: ['tag'],
  internalLinks: [],
  favorite: true,
  deleted: false,
  contentLoaded: true,
  status: 'draft'
};
const tags = [
  { id: 'tag', name: '研究', color: 'blue' as const },
  { id: 'other', name: '不相关', color: 'red' as const }
];
function tileProps(overrides: Partial<ComponentProps<typeof IndexTile>> = {}): ComponentProps<typeof IndexTile> {
  return {
    item: { kind: 'note', note },
    notes: [note],
    onSelectFolder: vi.fn(),
    onSelectNote: vi.fn(),
    isRecycleView: false,
    recyclePendingId: null,
    onRestore: vi.fn(),
    onRequestPermanentDelete: vi.fn(),
    selectionMode: false,
    selected: false,
    onToggleSelection: vi.fn(),
    canWrite: true,
    onItemAction: vi.fn(),
    view: 'card',
    tags,
    ...overrides
  };
}
function mount(ui: ReactNode) {
  const dependencies = {
    api: {} as WorkspaceApi,
    cacheKey: 'index-items',
    mockSnapshot: createEmptyWorkspaceSnapshot()
  };
  const store = createAppStore(dependencies);
  store.setState({ dataMode: 'api', workspaceLoadState: 'ready' });
  return render(
    <AppStoreProvider dependencies={dependencies} store={store}>
      {ui}
    </AppStoreProvider>
  );
}

describe('Notes index item views', () => {
  it.each(['list', 'grid', 'card'] as const)('主按钮名称只包含标题，日期独立作为描述（%s）', async view => {
    const dated = { ...note, updatedAt: '2026-08-31T02:32:00.000Z' };
    const props = tileProps({ item: { kind: 'note', note: dated }, view: view === 'list' ? 'grid' : view });
    const { container } = mount(
      view === 'list' ? (
        <NotesTable {...props} items={[props.item]} selectedNoteIds={new Set()} foldersById={{}} />
      ) : (
        <IndexTile {...props} />
      )
    );
    const primary = screen.getByRole('button', { name: '真实笔记' });
    expect(primary).toHaveAttribute('data-index-primary');
    expect(primary).toHaveAccessibleDescription(expect.stringContaining('最近更新'));
    expect(primary.getAttribute('aria-description')).toContain(formatUpdatedAt(dated.updatedAt));
    expect(container.textContent).toContain(formatUpdatedAt(dated.updatedAt));
    await userEvent.click(primary);
    expect(props.onSelectNote).toHaveBeenCalledExactlyOnceWith('note');
  });

  it('关闭日期属性不改变主按钮名称，也不读出隐藏日期', () => {
    mount(<IndexTile {...tileProps({ properties: { ...DEFAULT_DISPLAY_PROPERTIES, updated: false } })} />);
    const primary = screen.getByRole('button', { name: '真实笔记' });
    expect(primary.getAttribute('aria-description')).not.toContain('最近更新');
  });

  it('opens a real card and renders only its associated tags and plain preview', async () => {
    const props = tileProps();
    const { container } = mount(<IndexTile {...props} />);
    await userEvent.click(screen.getByRole('button', { name: '真实笔记' }));
    expect(props.onSelectNote).toHaveBeenCalledWith('note');
    expect(screen.getByText('研究 正文 重点 链接')).toBeInTheDocument();
    expect(screen.getByText('研究', { selector: 'span' })).toBeInTheDocument();
    expect(screen.queryByText('不相关')).not.toBeInTheDocument();
    expect(container.querySelector('[data-art-kind="document"]')).toHaveAttribute('aria-hidden', 'true');
    expect(container.querySelector('button button')).toBeNull();
  });

  it('keeps card keyboard context menus and read-only action protections', async () => {
    mount(<IndexTile {...tileProps({ canWrite: false })} />);
    const card = screen.getByRole('button', { name: '真实笔记' });
    expect(card).toHaveAttribute('draggable', 'false');
    fireEvent.keyDown(card, { key: 'F10', shiftKey: true });
    expect(await screen.findByRole('menu')).toHaveAttribute('aria-label', '真实笔记笔记操作');
    expect(screen.getByRole('menuitem', { name: '删除' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('uses selection instead of opening the note in selection mode', async () => {
    const props = tileProps({ selectionMode: true });
    mount(<IndexTile {...props} />);
    await userEvent.click(screen.getByRole('button', { name: '真实笔记' }));
    expect(props.onToggleSelection).toHaveBeenCalledWith('note', true);
    expect(props.onSelectNote).not.toHaveBeenCalled();
    expect(screen.getByRole('checkbox', { name: '选择真实笔记' })).toBeInTheDocument();
  });

  it('offers direct selection before entering batch mode and hides it in read-only and trash views', async () => {
    const props = tileProps();
    const { unmount } = mount(<IndexTile {...props} />);
    await userEvent.click(screen.getByRole('checkbox', { name: '选择真实笔记' }));
    expect(props.onToggleSelection).toHaveBeenCalledWith('note', true);
    expect(props.onSelectNote).not.toHaveBeenCalled();
    unmount();
    const readOnly = mount(<IndexTile {...tileProps({ canWrite: false })} />);
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    readOnly.unmount();
    mount(
      <IndexTile {...tileProps({ isRecycleView: true, item: { kind: 'note', note: { ...note, deleted: true } } })} />
    );
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });

  it('retains list table semantics, real metadata and independent open actions', async () => {
    const props = tileProps();
    mount(
      <NotesTable
        {...props}
        items={[props.item]}
        selectedNoteIds={new Set()}
        foldersById={{}}
        properties={DEFAULT_DISPLAY_PROPERTIES}
      />
    );
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(screen.getByRole('table').querySelectorAll('colgroup > col')).toHaveLength(7);
    expect(screen.getByRole('columnheader', { name: '标签' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: '选择真实笔记' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '真实笔记' }));
    expect(props.onSelectNote).toHaveBeenCalledWith('note');
  });

  it('never interprets raw source markup or emits HTML in a preview', () => {
    const unsafe = { ...note, summary: '<img src=x onerror=alert(1)>实际内容<script>alert(1)</script>' };
    const { container } = mount(<IndexTile {...tileProps({ item: { kind: 'note', note: unsafe } })} />);
    expect(container.querySelector('img, script')).toBeNull();
    expect(notePreview(unsafe)).toContain('实际内容');
    expect(notePreview({ ...note, summary: '  ', plainText: '保存的纯文本' })).toBe('保存的纯文本');
  });

  it('gives every folder its own gradient and removes extra paper in plain mode', () => {
    const item = { kind: 'folder' as const, folder: { id: 'folder', name: '资料', parentId: null, children: [] } };
    const { container, rerender } = render(
      <>
        <NotesIndexArt item={item} noteCount={1} />
        <NotesIndexArt item={item} noteCount={1} />
      </>
    );
    const ids = new Set<string>();
    const folders = container.querySelectorAll('[data-art-kind="folder"]');
    expect(folders).toHaveLength(2);
    for (const folder of folders) {
      const gradients = folder.querySelectorAll('linearGradient');
      expect(gradients).toHaveLength(2);
      for (const gradient of gradients) {
        expect(gradient.id).toBeTruthy();
        expect(ids.has(gradient.id)).toBe(false);
        ids.add(gradient.id);
        expect(gradient.querySelectorAll('stop')).toHaveLength(2);
        expect(folder.querySelector(`[fill="url(#${gradient.id})"]`)).not.toBeNull();
      }
    }
    expect(container.querySelectorAll('[data-folder-paper]')).toHaveLength(2);
    rerender(
      <>
        <NotesIndexArt item={item} noteCount={2} />
        <NotesIndexArt item={item} noteCount={8} />
        <NotesIndexArt item={item} />
      </>
    );
    expect(container.querySelectorAll('[data-folder-paper]')).toHaveLength(1 + 3 + 0);
  });

  it('文档和 PDF 图标渲染日晕纸刊样式并独立标识径向渐变', () => {
    const pdf = { ...note, id: 'pdf', title: '示例 PDF', contentKind: 'pdf' as const, tagIds: [] };
    const { container } = render(
      <>
        <NotesIndexArt item={{ kind: 'note', note }} tags={tags} />
        <NotesIndexArt item={{ kind: 'note', note: pdf }} />
      </>
    );
    const document = container.querySelector('[data-art-kind="document"]');
    const pdfArt = container.querySelector('[data-art-kind="pdf"]');
    expect(document).toHaveAttribute('data-has-tag-color', 'true');
    expect(document?.querySelector('svg')).not.toHaveAttribute('data-document-style');
    expect(pdfArt?.querySelector('svg')).not.toHaveAttribute('data-document-style');
    expect(document).toHaveTextContent('Aa');
    expect(pdfArt).toHaveTextContent('PDF');
    expect(document?.querySelector('[class*="pdfBack"]')).toBeNull();
    expect(pdfArt?.querySelector('[class*="pdfBack"]')).not.toBeNull();
    const gradients = [...container.querySelectorAll('radialGradient')];
    expect(gradients).toHaveLength(4);
    expect(new Set(gradients.map(gradient => gradient.id)).size).toBe(4);
    gradients.forEach(gradient => expect(container.querySelector(`[fill="url(#${gradient.id})"]`)).not.toBeNull());
  });

  it('硫酸纸腰封 V2 为笔记和 PDF 渲染磨砂腰封滤镜与独立标识', () => {
    const pdf = { ...note, id: 'pdf', title: '示例 PDF', contentKind: 'pdf' as const, tagIds: [] };
    const { container } = render(
      <>
        <NotesIndexArt item={{ kind: 'note', note }} tags={tags} fileIconStyle="wrap-v2" />
        <NotesIndexArt item={{ kind: 'note', note: pdf }} fileIconStyle="wrap-v2" />
      </>
    );
    const document = container.querySelector('[data-art-kind="document"]');
    const pdfArt = container.querySelector('[data-art-kind="pdf"]');
    expect(document).toHaveAttribute('data-file-icon-style', 'wrap-v2');
    expect(pdfArt).toHaveAttribute('data-file-icon-style', 'wrap-v2');
    expect(document).toHaveTextContent('AaNOTE');
    expect(pdfArt).toHaveTextContent('PDFARCHIVE');
    expect(container.querySelectorAll('filter feGaussianBlur')).toHaveLength(2);
    const bandGradients = [...container.querySelectorAll('linearGradient')];
    expect(bandGradients).toHaveLength(2);
    expect(bandGradients[0].id).not.toBe(bandGradients[1].id);
  });

  it('网格文件随指针倾斜，离开时复位', () => {
    const { container } = mount(<IndexTile {...tileProps({ view: 'grid' })} />);
    const tile = container.querySelector<HTMLElement>('[data-entry-item]')!;
    const art = tile.querySelector('[data-art-kind]')!;
    vi.spyOn(art, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 20, 100, 100));
    fireEvent(tile, new MouseEvent('pointermove', { bubbles: true, clientX: 85, clientY: 45 }));
    expect(tile.style.getPropertyValue('--paper-x')).toBe('0.5');
    expect(tile.style.getPropertyValue('--paper-y')).toBe('-0.5');
    fireEvent.pointerOut(tile);
    expect(tile.style.getPropertyValue('--paper-x')).toBe('');
    expect(tile.style.getPropertyValue('--paper-y')).toBe('');
  });

  it('卡片视图的 PDF 使用叠页封面，图标视图仍是单页图标', () => {
    const pdf = { ...note, id: 'pdf', title: '示例 PDF', contentKind: 'pdf' as const, tagIds: [] };
    const { container, unmount } = mount(
      <IndexTile {...tileProps({ item: { kind: 'note', note: pdf }, notes: [pdf] })} />
    );
    const cover = container.querySelector('[data-pdf-style="stack"]');
    expect(cover).toHaveAttribute('aria-hidden', 'true');
    expect(cover?.querySelectorAll('[class*="pdfPage"] em')).toHaveLength(1);
    expect(cover?.querySelectorAll('[class*="pdfPageShadow"]')).toHaveLength(3);
    unmount();
    const grid = mount(<IndexTile {...tileProps({ item: { kind: 'note', note: pdf }, notes: [pdf], view: 'grid' })} />);
    expect(grid.container.querySelector('[data-pdf-style]')).toBeNull();
    expect(grid.container.querySelector('[data-art-kind="pdf"]')).not.toBeNull();
  });

  it('卡片封面：没有标签的笔记不带行内颜色（由样式给青色），有标签的笔记保留标签色', () => {
    const plain = { ...note, id: 'plain', tagIds: [] };
    const first = mount(<IndexTile {...tileProps({ item: { kind: 'note', note: plain }, notes: [plain] })} />);
    const cover = first.container.querySelector('[data-art-kind="document"]') as HTMLElement;
    expect(cover.getAttribute('data-color')).toBe('neutral');
    expect(cover.style.getPropertyValue('--art-color')).toBe('');
    first.unmount();
    const second = mount(<IndexTile {...tileProps()} />);
    const tagged = second.container.querySelector('[data-art-kind="document"]') as HTMLElement;
    expect(tagged.getAttribute('data-color')).toBe('blue');
    expect(tagged.style.getPropertyValue('--art-color')).not.toBe('');
    second.unmount();
    const custom = mount(<IndexTile {...tileProps({ tags: [{ id: 'tag', name: '研究', color: '#ff00aa' }] })} />);
    const hex = custom.container.querySelector('[data-art-kind="document"]') as HTMLElement;
    expect(hex.getAttribute('data-color')).toBe('#ff00aa');
    expect(hex.style.getPropertyValue('--art-color')).toBe('#ff00aa');
  });

  it('卡片视图的文件夹用纸质文件夹、类型胶囊和最近内容摘要，不再显示“n 项”', () => {
    const folder = { id: 'folder', name: '论文', parentId: null, children: [], updatedAt: '2026-11-01T00:00:00.000Z' };
    const inside = [
      { ...note, id: 'a', title: '较早笔记', folderId: 'folder', updatedAt: '2026-11-02T08:00:00.000Z' },
      {
        ...note,
        id: 'b',
        title: '最新 PDF',
        folderId: 'folder',
        contentKind: 'pdf' as const,
        updatedAt: '2026-11-04T08:00:00.000Z'
      }
    ];
    const { container } = mount(<IndexTile {...tileProps({ item: { kind: 'folder', folder }, notes: inside })} />);
    expect(container.querySelector('[data-folder-style="paper"]')).toHaveAttribute('aria-hidden', 'true');
    expect(container.querySelectorAll('[data-folder-style="paper"] > span').length).toBeGreaterThan(0);
    expect(screen.getByText('最近：最新 PDF、较早笔记')).toBeInTheDocument();
    expect(screen.getByText('笔记', { selector: 'span' }).textContent).toBe('1笔记');
    expect(screen.getByText('PDF', { selector: 'span' }).textContent).toBe('1PDF');
    expect(container.textContent).not.toContain('2 项');
    expect(container.textContent).toContain(formatUpdatedAt('2026-11-04T08:00:00.000Z'));
  });

  it('空文件夹没有叠放的纸，并提示还没有内容', () => {
    const folder = {
      id: 'folder',
      name: '待整理',
      parentId: null,
      children: [],
      updatedAt: '2026-11-06T01:12:00.000Z'
    };
    const { container } = mount(<IndexTile {...tileProps({ item: { kind: 'folder', folder }, notes: [] })} />);
    expect(screen.getByText('还没有内容')).toBeInTheDocument();
    expect(screen.getByText('空文件夹')).toBeInTheDocument();
    expect(container.querySelector('[data-folder-style="paper"]')?.children).toHaveLength(1);
  });

  it('always renders the favorite emphasis', () => {
    render(<ItemFavorite />);
    expect(screen.getByLabelText('已收藏')).toBeInTheDocument();
  });
});
