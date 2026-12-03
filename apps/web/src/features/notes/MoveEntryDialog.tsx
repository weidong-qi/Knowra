import { useMemo, useState } from 'react';
import type { Folder } from '@study-accelerator/web-core';
import { Button, Dialog, DialogBody, DialogClose, DialogFooter, SearchBox, SideNavItem } from '../../components/ui';
import { ChevronRightIcon, FolderIcon, SearchIcon } from '../../components/icons/knowra';
import styles from './MoveEntryDialog.module.css';
import type { TreeEntryTarget } from './TreeEntryDialogs';
import { PathTrail } from '../../shell/PathTrail';
import { folderAncestors, folderLocation } from './notesIndexNavigation';
import { isFolderWithin } from './entryMove';

export function moveDestinations(folders: Record<string, Folder>, target: TreeEntryTarget) {
  return Object.values(folders)
    .filter(folder => {
      if (target.kind !== 'folder') return true;
      return !isFolderWithin(folder.id, target.id, folders);
    })
    .sort((a, b) => folderLocation(a.id, folders).localeCompare(folderLocation(b.id, folders), 'zh-CN'));
}

export function MoveEntryDialog({
  target,
  currentParentId,
  folders,
  onClose,
  onMove
}: {
  target: TreeEntryTarget;
  currentParentId: string | null;
  folders: Record<string, Folder>;
  onClose(): void;
  onMove(parentId: string | null): Promise<void>;
}) {
  const [destination, setDestination] = useState(currentParentId);
  const [query, setQuery] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const options = useMemo(() => moveDestinations(folders, target), [folders, target]);
  const keywords = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const searching = keywords.length > 0;
  const visible = options.filter(folder => {
    if (!searching) return folder.parentId === destination;
    const path = folderLocation(folder.id, folders).toLocaleLowerCase();
    return keywords.every(word => path.includes(word));
  });
  function enter(id: string | null) {
    setDestination(id);
    setQuery('');
    setError('');
  }
  const path = [
    { id: '', label: '根目录', onNavigate: pending ? undefined : () => enter(null) },
    ...folderAncestors(destination, folders).map(folder => ({
      id: folder.id,
      label: folder.name,
      onNavigate: pending ? undefined : () => enter(folder.id)
    }))
  ];
  const validDestination = destination === null || options.some(folder => folder.id === destination);
  return (
    <Dialog
      title={`移动${target.kind === 'folder' ? '文件夹' : '笔记'}`}
      isOpen
      isPending={pending}
      onOpenChange={open => {
        if (!open) onClose();
      }}
    >
      <DialogBody>
        <SearchBox
          size="field"
          autoFocus
          label="搜索目标目录"
          placeholder="搜索文件夹名称或路径"
          icon={<SearchIcon size={16} />}
          value={query}
          disabled={pending}
          onChange={event => setQuery(event.target.value)}
          onClear={query && !pending ? () => setQuery('') : undefined}
        />
        <nav className={styles.path} aria-label="目标位置">
          <PathTrail path={path} variant="top" currentAria="location" />
        </nav>
        <div className={styles.destinations} role="group" aria-label={searching ? '搜索结果' : '子文件夹'}>
          {visible.map(folder => (
            <SideNavItem
              key={folder.id}
              title={folderLocation(folder.id, folders)}
              aria-label={searching ? folderLocation(folder.id, folders) : `进入「${folder.name}」`}
              isDisabled={pending}
              icon={<FolderIcon size={18} />}
              label={
                <>
                  {folder.name}
                  {searching && <small className={styles.parent}>{folderLocation(folder.parentId, folders)}</small>}
                </>
              }
              count={<ChevronRightIcon size={14} />}
              onPress={() => enter(folder.id)}
            />
          ))}
          {!visible.length && (
            <p className={styles.empty} role="status">
              {searching ? '没有匹配的文件夹' : '没有可进入的子文件夹'}
            </p>
          )}
        </div>
        {error ? <p role="alert">{error}</p> : null}
      </DialogBody>
      <DialogFooter>
        <DialogClose variant="ghost">取消</DialogClose>
        <Button
          variant="primary"
          isPending={pending}
          isDisabled={searching || !validDestination || destination === currentParentId}
          onPress={() => {
            setPending(true);
            setError('');
            void onMove(destination)
              .then(onClose)
              .catch(cause => setError(cause instanceof Error ? cause.message : '移动失败'))
              .finally(() => setPending(false));
          }}
        >
          移动到这里
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
