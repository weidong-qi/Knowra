import { type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { itemKey, type IndexItem } from './notesIndexPresentation';

interface KeyboardOptions {
  peekKey: string | null;
  peekOpen: boolean;
  setPeekOpen(value: boolean): void;
  setPeekKey(value: string): void;
  allItems: IndexItem[];
  selectFolder(id: string): void;
  openNote(id: string): void;
}

/** 索引主条目的快捷键；菜单、复选框和回收站操作保留各自的键盘行为。 */
export function useNotesIndexKeyboard({
  peekKey,
  peekOpen,
  setPeekOpen,
  setPeekKey,
  allItems,
  selectFolder,
  openNote
}: KeyboardOptions) {
  function handleEntryKeys(event: ReactKeyboardEvent<HTMLElement>) {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    const target = event.target as Element;
    if (target.closest('input, textarea, select, [contenteditable="true"], [role="menu"], [role="dialog"]')) return;
    const entry = target.closest<HTMLElement>('[data-entry-item]');
    if (!entry || !target.closest('[data-index-primary]')) return;
    if (event.key !== ' ' && event.key !== 'Enter') return;
    const item = allItems.find(value => itemKey(value) === entry.dataset.entryKey);
    if (event.key === 'Enter' && peekOpen && item && target === entry.querySelector('[data-index-primary]')) {
      // 预览栏开着时点击只切换预览；Enter 始终是“打开”。
      event.preventDefault();
      event.stopPropagation();
      if (item.kind === 'folder') selectFolder(item.folder.id);
      else openNote(item.note.id);
      return;
    }
    if (event.key === ' ') {
      // 阻止按钮把空格当作“按下”，改为预览。
      event.preventDefault();
      event.stopPropagation();
      if (!item) return;
      const itemId = itemKey(item);
      if (peekOpen && peekKey === itemId) setPeekOpen(false);
      else {
        setPeekOpen(true);
        setPeekKey(itemId);
      }
    }
  }
  function swallowEntrySpace(event: ReactKeyboardEvent<HTMLElement>) {
    if (event.key !== ' ' || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    const target = event.target as Element;
    if (
      target.closest('input, textarea, select, [role="menu"], [role="dialog"]') ||
      !target.closest('[data-index-primary]')
    )
      return;
    event.preventDefault();
    event.stopPropagation();
  }
  return { handleEntryKeys, swallowEntrySpace };
}
