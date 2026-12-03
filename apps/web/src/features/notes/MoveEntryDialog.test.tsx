import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { Folder } from '@study-accelerator/web-core';
import { MoveEntryDialog, moveDestinations } from './MoveEntryDialog';

describe('移动目录可选范围', () => {
  const folder = (id: string, parentId: string | null): Folder => ({
    id,
    parentId,
    name: id,
    spaceId: 's',
    children: []
  });
  const folders = { a: folder('a', null), b: folder('b', 'a'), c: folder('c', 'b'), d: folder('d', null) };
  it('文件夹不能移动到自身及任意层级子目录', () => {
    expect(moveDestinations(folders, { kind: 'folder', id: 'a', name: 'a' }).map(item => item.id)).toEqual(['d']);
  });
  it('笔记可以选择所有目录', () => {
    expect(moveDestinations(folders, { kind: 'note', id: 'n', name: 'n' })).toHaveLength(4);
  });
  it('逐层浏览、返回根目录，并通过跨层搜索进入目标', async () => {
    const user = userEvent.setup();
    const onMove = vi.fn().mockResolvedValue(undefined);
    render(
      <MoveEntryDialog
        target={{ kind: 'note', id: 'n', name: '笔记' }}
        currentParentId="a"
        folders={folders}
        onMove={onMove}
        onClose={() => {}}
      />
    );
    const search = screen.getByRole('searchbox', { name: '搜索目标目录' });
    const confirm = screen.getByRole('button', { name: '移动到这里' });
    expect(confirm).toBeDisabled();
    expect(screen.queryByRole('button', { name: '进入「c」' })).toBeNull();
    await user.click(screen.getByRole('button', { name: '进入「b」' }));
    expect(screen.getByRole('button', { name: '进入「c」' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '跳转到「根目录」' }));
    expect(screen.getByRole('button', { name: '进入「d」' })).toBeInTheDocument();
    await user.type(search, 'a c');
    await user.click(screen.getByRole('button', { name: '根目录 / a / b / c' }));
    await user.type(search, 'x');
    expect(confirm).toBeDisabled();
    await user.clear(search);
    await user.click(confirm);
    expect(onMove).toHaveBeenCalledWith('c');
  });
});
