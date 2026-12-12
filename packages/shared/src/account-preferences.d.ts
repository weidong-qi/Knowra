export interface NotesIndexAppearance {
  mode: 'light' | 'dark';
  theme: 'orange';
  shape: 'pill';
  overlayMaterial: 'paper' | 'acrylic';
  dialogStyle: DialogStyle;
  inspectorStyle: InspectorStyle;
  stageStyle: StageStyle;
  fileIconStyle: FileIconStyle;
  accentColor: AccentColor;
  topbarColorLight: string | null;
  topbarColorDark: string | null;
  railColorLight: string | null;
  railColorDark: string | null;
  shellColorLight: string | null;
  shellColorDark: string | null;
  sidebarColorLight: string | null;
  sidebarColorDark: string | null;
  sidebarCard: boolean;
  sidebarRounded: boolean;
  sidebarBorder: boolean;
}

export const FILE_ICON_STYLES: readonly ['wrap', 'wrap-v2', 'poster', 'italic'];
export type FileIconStyle = (typeof FILE_ICON_STYLES)[number];

export const ACCENT_COLORS: readonly [
  'ink',
  'orange',
  'cobalt',
  'tangerine',
  'violet',
  'emerald',
  'raspberry',
  'azure',
  'aura',
  'nebula'
];
export type AccentColor = (typeof ACCENT_COLORS)[number];

/** 对话框面板外观：浮起卡片、内嵌托盘。 */
export const DIALOG_STYLES: readonly ['float', 'tray'];
export type DialogStyle = (typeof DIALOG_STYLES)[number];

/** 文档检查器外壳形态：浮岛卡片、贴边分栏。 */
export const INSPECTOR_STYLES: readonly ['float', 'docked'];
export type InspectorStyle = (typeof INSPECTOR_STYLES)[number];

/** 中间功能页面质感：纸面柔影（#fbfcfd/#18191d + 四层投影）、经典平面（#fefefe/#1a1c20 + 短描边投影）。 */
export const STAGE_STYLES: readonly ['soft', 'flat'];
export type StageStyle = (typeof STAGE_STYLES)[number];

export const DEFAULT_NOTES_INDEX_APPEARANCE: Readonly<NotesIndexAppearance>;
export function parseNotesIndexAppearance(value: unknown): NotesIndexAppearance;
export interface AccountPreferences {
  noteFontSize: 15 | 17 | 19;
  reduceMotion: boolean;
  appearance: NotesIndexAppearance;
}
export type PreferencePatch = Partial<Omit<AccountPreferences, 'appearance'>> & {
  appearance?: Partial<NotesIndexAppearance>;
};
export interface SavedPreferences {
  revision: number;
  preferences: AccountPreferences;
}
export function readAccountPreferences(value: unknown): AccountPreferences;
export function validPreferencePatch(value: unknown): value is PreferencePatch;
