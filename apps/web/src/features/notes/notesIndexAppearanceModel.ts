import { useSyncExternalStore } from 'react';

import {
  DEFAULT_NOTES_INDEX_APPEARANCE,
  parseNotesIndexAppearance,
  type NotesIndexAppearance
} from '@study-accelerator/shared/account-preferences';
export {
  DEFAULT_NOTES_INDEX_APPEARANCE,
  parseNotesIndexAppearance,
  ACCENT_COLORS,
  FILE_ICON_STYLES,
  DIALOG_STYLES,
  STAGE_STYLES,
  INSPECTOR_STYLES
} from '@study-accelerator/shared/account-preferences';
export type {
  NotesIndexAppearance,
  AccentColor,
  FileIconStyle,
  DialogStyle,
  StageStyle,
  InspectorStyle
} from '@study-accelerator/shared/account-preferences';

export const NOTES_INDEX_APPEARANCE_KEY = 'knowra:notes-index-appearance:v1';
const LEGACY_SHELL_V2_KEY = 'knowra:notes-index-appearance:shell-v2';
const listeners = new Set<() => void>();
let snapshot =
  typeof document !== 'undefined' && document.documentElement.hasAttribute('data-personal-accounts')
    ? DEFAULT_NOTES_INDEX_APPEARANCE
    : readAppearance();
let hasUnsavedChanges = false;

function readAppearance(): NotesIndexAppearance {
  try {
    const parsed = parseNotesIndexAppearance(JSON.parse(localStorage.getItem(NOTES_INDEX_APPEARANCE_KEY) ?? 'null'));
    if (localStorage.getItem(LEGACY_SHELL_V2_KEY) !== null) {
      // 撤销临时分层外壳升级留下的本地开关缓存，恢复默认贴边分栏。
      const reverted: NotesIndexAppearance = {
        ...parsed,
        sidebarCard: false,
        sidebarRounded: false,
        sidebarBorder: false
      };
      try {
        localStorage.setItem(NOTES_INDEX_APPEARANCE_KEY, JSON.stringify(reverted));
        localStorage.removeItem(LEGACY_SHELL_V2_KEY);
      } catch {
        // 无存储权限时仅在当前会话生效。
      }
      return reverted;
    }
    return parsed;
  } catch {
    return { ...DEFAULT_NOTES_INDEX_APPEARANCE };
  }
}

function publish(next: NotesIndexAppearance) {
  if (
    Object.keys(next).every(
      key => next[key as keyof NotesIndexAppearance] === snapshot[key as keyof NotesIndexAppearance]
    )
  )
    return;
  snapshot = next;
  listeners.forEach(listener => listener());
}

function onStorage(event: StorageEvent) {
  if (event.key === NOTES_INDEX_APPEARANCE_KEY || event.key === null) {
    hasUnsavedChanges = false;
    publish(readAppearance());
  }
}

function subscribe(listener: () => void) {
  if (listeners.size === 0 && typeof window !== 'undefined') {
    window.addEventListener('storage', onStorage);
    if (!hasUnsavedChanges) publish(readAppearance());
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && typeof window !== 'undefined') window.removeEventListener('storage', onStorage);
  };
}

export function setNotesIndexAppearance(patch: Partial<NotesIndexAppearance>) {
  const next = parseNotesIndexAppearance({ ...snapshot, ...patch });
  try {
    localStorage.setItem(NOTES_INDEX_APPEARANCE_KEY, JSON.stringify(next));
    hasUnsavedChanges = false;
  } catch {
    hasUnsavedChanges = true; // 无存储权限时保留本次会话的外观，包括组件重新挂载。
  }
  publish(next);
}

export function useNotesIndexAppearance() {
  return useSyncExternalStore(
    subscribe,
    () => snapshot,
    () => DEFAULT_NOTES_INDEX_APPEARANCE
  );
}
