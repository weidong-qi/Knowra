export const FILE_ICON_STYLES = ['wrap', 'wrap-v2', 'poster', 'italic'];
export const ACCENT_COLORS = [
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
export const DIALOG_STYLES = ['float', 'tray'];
export const INSPECTOR_STYLES = ['float', 'docked'];
export const STAGE_STYLES = ['soft', 'flat'];
export const DEFAULT_NOTES_INDEX_APPEARANCE = {
  mode: 'light',
  theme: 'orange',
  shape: 'pill',
  overlayMaterial: 'paper',
  dialogStyle: 'float',
  inspectorStyle: 'float',
  stageStyle: 'soft',
  fileIconStyle: 'wrap',
  accentColor: 'ink',
  topbarColorLight: null,
  topbarColorDark: null,
  railColorLight: null,
  railColorDark: null,
  shellColorLight: null,
  shellColorDark: null,
  sidebarColorLight: null,
  sidebarColorDark: null,
  sidebarCard: false,
  sidebarRounded: false,
  sidebarBorder: false
};
function parseColor(value) {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : null;
}

export function parseNotesIndexAppearance(value) {
  const candidate = value && typeof value === 'object' ? value : {};
  return {
    mode: candidate.mode === 'dark' ? 'dark' : 'light',
    // 保留旧外观存储格式及明暗偏好；pill 仅作为兼容值，实际形状由组件用途决定。
    theme: 'orange',
    shape: 'pill',
    overlayMaterial: candidate.overlayMaterial === 'acrylic' ? 'acrylic' : 'paper',
    dialogStyle: DIALOG_STYLES.includes(candidate.dialogStyle) ? candidate.dialogStyle : 'float',
    inspectorStyle: INSPECTOR_STYLES.includes(candidate.inspectorStyle) ? candidate.inspectorStyle : 'float',
    stageStyle: STAGE_STYLES.includes(candidate.stageStyle) ? candidate.stageStyle : 'soft',
    fileIconStyle: FILE_ICON_STYLES.includes(candidate.fileIconStyle)
      ? candidate.fileIconStyle
      : DEFAULT_NOTES_INDEX_APPEARANCE.fileIconStyle,
    accentColor: ACCENT_COLORS.includes(candidate.accentColor) ? candidate.accentColor : 'ink',
    topbarColorLight: parseColor(candidate.topbarColorLight),
    topbarColorDark: parseColor(candidate.topbarColorDark),
    railColorLight: parseColor(candidate.railColorLight),
    railColorDark: parseColor(candidate.railColorDark),
    shellColorLight: parseColor(candidate.shellColorLight),
    shellColorDark: parseColor(candidate.shellColorDark),
    sidebarColorLight: parseColor(candidate.sidebarColorLight),
    sidebarColorDark: parseColor(candidate.sidebarColorDark),
    sidebarCard: candidate.sidebarCard === true,
    sidebarRounded: candidate.sidebarRounded === true,
    sidebarBorder: candidate.sidebarBorder === true
  };
}

export function readAccountPreferences(value) {
  return {
    noteFontSize: [15, 17, 19].includes(value?.noteFontSize) ? value.noteFontSize : 15,
    reduceMotion: value?.reduceMotion === true,
    appearance: parseNotesIndexAppearance(value?.appearance)
  };
}

// 只接受客户端明确编辑的字段，嵌套外观同样使用字段级合并。
export function validPreferencePatch(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || !Object.keys(input).length) return false;
  return Object.entries(input).every(([key, value]) => {
    if (key === 'noteFontSize') return [15, 17, 19].includes(value);
    if (key === 'reduceMotion') return typeof value === 'boolean';
    if (
      key !== 'appearance' ||
      !value ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      !Object.keys(value).length
    )
      return false;
    const parsed = parseNotesIndexAppearance(value);
    return Object.entries(value).every(
      ([field, candidate]) =>
        Object.hasOwn(parsed, field) &&
        parsed[field] ===
          (typeof candidate === 'string' && candidate.startsWith('#') ? candidate.toLowerCase() : candidate)
    );
  });
}
