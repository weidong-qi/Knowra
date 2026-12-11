import { useEffect, useState } from 'react';
import { CalendarIcon, StatusRingIcon, TagIcon } from '../../components/icons/knowra';
import { Button } from '../../components/ui/button/Button';
import { SegmentedButton, SegmentedControl } from '../../components/ui/button/SegmentedControl';
import { Dialog, DialogBody, DialogClose, DialogFooter, DialogTrigger } from '../../components/ui/overlay/Dialog';
import { ColorPicker, Switch, TextField } from '../../components/ui/input';
import { Menu, MenuItem, MenuPopover, MenuTrigger, SubmenuTrigger } from '../../components/ui/overlay/Menu';
import {
  ACCENT_COLORS,
  DIALOG_STYLES,
  FILE_ICON_STYLES,
  type NotesIndexAppearance,
  type FileIconStyle,
  INSPECTOR_STYLES,
  STAGE_STYLES,
  setNotesIndexAppearance,
  useNotesIndexAppearance,
  type AccentColor,
  type DialogStyle,
  type InspectorStyle,
  type StageStyle
} from '../notes/notesIndexAppearanceModel';
import { useCompactLayout } from '../../shell/useCompactLayout';
import styles from './SettingsView.module.css';

const FILE_ICON_LABELS: Record<FileIconStyle, string> = {
  wrap: '硫酸纸腰封',
  'wrap-v2': '硫酸纸腰封 V2',
  poster: '纯粹画报',
  italic: '日晕纸刊 · 斜体版'
};
const ACCENT_COLOR_LABELS: Record<AccentColor, string> = {
  ink: '墨黑',
  orange: '暖橙',
  cobalt: '电光钴蓝',
  tangerine: '炽烈赤橙',
  violet: '宝石紫罗兰',
  emerald: '翡翠森绿',
  raspberry: '树莓洋红',
  azure: '晴空蔚蓝',
  aura: '日晕蓝红',
  nebula: '星云蓝紫'
};
const DIALOG_STYLE_LABELS: Record<DialogStyle, string> = { float: '浮起卡片', tray: '内嵌托盘' };
const INSPECTOR_STYLE_LABELS: Record<InspectorStyle, string> = { float: '浮岛卡片', docked: '贴边分栏' };
const STAGE_STYLE_LABELS: Record<StageStyle, string> = { soft: '纸面柔影', flat: '经典平面' };

function ShellColorSetting({
  title,
  value,
  fallback,
  onChange
}: {
  title: string;
  value: string | null;
  fallback: string;
  onChange(value: string | null): void;
}) {
  const [draft, setDraft] = useState(value ?? fallback);
  useEffect(() => setDraft(value ?? fallback), [value, fallback]);
  return (
    <div className={`${styles.settingRow} ${styles.materialRow}`}>
      <div className={styles.settingCopy}>
        <h4>{title}</h4>
        <p>单独设置当前浅色或深色模式的背景，输入有效颜色后即时保存。</p>
      </div>
      <div className={`${styles.settingControl} ${styles.materialControl}`}>
        <ColorPicker
          value={draft}
          presets={[]}
          onChange={next => {
            setDraft(next);
            if (/^#[0-9a-f]{6}$/i.test(next)) onChange(next);
          }}
        />
        <Button
          size="compact"
          onPress={() => {
            setDraft(fallback);
            onChange(null);
          }}
        >
          恢复默认
        </Button>
      </div>
    </div>
  );
}

export function OverlayMaterialSettings() {
  const appearance = useNotesIndexAppearance();
  return <AppearanceSettings appearance={appearance} onChange={setNotesIndexAppearance} />;
}

export function AppearanceSettings({
  appearance,
  onChange,
  showShellSettings = true,
  suspendOverlays = false
}: {
  appearance: NotesIndexAppearance;
  onChange: (patch: Partial<NotesIndexAppearance>) => void;
  showShellSettings?: boolean;
  suspendOverlays?: boolean;
}) {
  const { mode, overlayMaterial, dialogStyle, inspectorStyle, stageStyle, accentColor } = appearance;
  const topbarColorKey = mode === 'dark' ? 'topbarColorDark' : 'topbarColorLight';
  const railColorKey = mode === 'dark' ? 'railColorDark' : 'railColorLight';
  const shellColorKey = mode === 'dark' ? 'shellColorDark' : 'shellColorLight';
  const sidebarColorKey = mode === 'dark' ? 'sidebarColorDark' : 'sidebarColorLight';
  const compact = useCompactLayout();
  // 预览浮层有自己的打开状态，重置触发器即可关闭浮层并保留外观表单。
  const previewKey = String(suspendOverlays);
  const isThreeIslandPreset = appearance.sidebarCard && appearance.sidebarRounded && inspectorStyle === 'float';
  const isDockedPreset = !appearance.sidebarCard && !appearance.sidebarRounded && inspectorStyle === 'docked';
  return (
    <section className={styles.group} aria-labelledby="settings-appearance-heading">
      <h3 id="settings-appearance-heading">外观</h3>
      <div className={styles.settingList}>
        {showShellSettings && (
          <>
            <div className={`${styles.settingRow} ${styles.materialRow}`}>
              <div className={styles.settingCopy}>
                <h4>工作台布局</h4>
                <p>
                  一键切换整体三栏形态。「全高三岛」将上下文侧栏、功能页面与右侧检查器完全分离，透出外栏间隙；「连体贴边」将三栏贴合为整张画布。
                </p>
              </div>
              <div className={`${styles.settingControl} ${styles.materialControl}`}>
                <div
                  className={styles.layoutPreview}
                  aria-hidden="true"
                  data-sidebar-card={String(appearance.sidebarCard)}
                  data-sidebar-rounded={String(appearance.sidebarRounded)}
                  data-sidebar-border={String(appearance.sidebarBorder)}
                  data-inspector-style={inspectorStyle}
                  data-stage-style={stageStyle}
                >
                  <span className={styles.layoutPreviewRail} />
                  <span className={styles.layoutPreviewSidebar} />
                  <span className={styles.layoutPreviewMain} />
                  <span className={styles.layoutPreviewInspector} />
                </div>
                <SegmentedControl aria-label="工作台布局">
                  <SegmentedButton
                    aria-pressed={isThreeIslandPreset}
                    onPress={() =>
                      onChange({
                        sidebarCard: true,
                        sidebarRounded: true,
                        inspectorStyle: 'float'
                      })
                    }
                  >
                    全高三岛
                  </SegmentedButton>
                  <SegmentedButton
                    aria-pressed={isDockedPreset}
                    onPress={() =>
                      onChange({
                        sidebarCard: false,
                        sidebarRounded: false,
                        inspectorStyle: 'docked'
                      })
                    }
                  >
                    连体贴边
                  </SegmentedButton>
                </SegmentedControl>
              </div>
            </div>
            <ShellColorSetting
              key={`shell-${mode}`}
              title="外栏背景"
              value={appearance[shellColorKey]}
              fallback={mode === 'dark' ? '#101114' : '#f1f2f5'}
              onChange={value => onChange({ [shellColorKey]: value })}
            />
          </>
        )}
        <ShellColorSetting
          key={`topbar-${mode}`}
          title="顶部栏背景"
          value={appearance[topbarColorKey]}
          fallback={appearance[shellColorKey] ?? (mode === 'dark' ? '#101114' : '#f1f2f5')}
          onChange={value => onChange({ [topbarColorKey]: value })}
        />
        {showShellSettings && (
          <>
            <ShellColorSetting
              key={`rail-${mode}`}
              title="左侧模块栏背景"
              value={appearance[railColorKey]}
              fallback={appearance[shellColorKey] ?? (mode === 'dark' ? '#101114' : '#f1f2f5')}
              onChange={value => onChange({ [railColorKey]: value })}
            />
            <ShellColorSetting
              key={`sidebar-${mode}`}
              title="上下文侧栏背景"
              value={appearance[sidebarColorKey]}
              fallback={mode === 'dark' ? '#1e2025' : '#fafafb'}
              onChange={value => onChange({ [sidebarColorKey]: value })}
            />
            <div className={`${styles.settingRow} ${styles.materialRow}`}>
              <div className={styles.settingCopy}>
                <h4>上下文侧栏外形</h4>
                <p>
                  独立调整侧栏与主工作区的间距、圆角和细边线；开启独立间距与四角圆角即可分离为独立左岛，窄屏仍使用弹层。
                </p>
              </div>
              <div className={`${styles.settingControl} ${styles.materialControl}`}>
                <Switch isSelected={appearance.sidebarCard} onChange={sidebarCard => onChange({ sidebarCard })}>
                  独立间距
                </Switch>
                <Switch
                  isSelected={appearance.sidebarRounded}
                  onChange={sidebarRounded => onChange({ sidebarRounded })}
                >
                  四角圆角
                </Switch>
                <Switch isSelected={appearance.sidebarBorder} onChange={sidebarBorder => onChange({ sidebarBorder })}>
                  细边线
                </Switch>
              </div>
            </div>
            <div className={`${styles.settingRow} ${styles.materialRow}`}>
              <div className={styles.settingCopy}>
                <h4>文档检查器样式</h4>
                <p>
                  调整笔记编辑、笔记预览、PDF
                  侧栏、知识库与待办右侧检查器的呈现方式。浮岛卡片会与主工作区分离为全高右岛，贴边分栏紧贴右侧边缘并以细线分隔，切换后即时保存。
                </p>
              </div>
              <div className={`${styles.settingControl} ${styles.materialControl}`}>
                <SegmentedControl aria-label="文档检查器样式">
                  {INSPECTOR_STYLES.map(style => (
                    <SegmentedButton
                      key={style}
                      aria-pressed={inspectorStyle === style}
                      onPress={() => onChange({ inspectorStyle: style })}
                    >
                      {INSPECTOR_STYLE_LABELS[style]}
                    </SegmentedButton>
                  ))}
                </SegmentedControl>
              </div>
            </div>
            <div className={`${styles.settingRow} ${styles.materialRow}`}>
              <div className={styles.settingCopy}>
                <h4>功能页面质感</h4>
                <p>
                  调整所有工作区浮岛与主舞台的纸面底色与外框投影。纸面柔影带多层柔和环境阴影，经典平面为轻描边短投影，切换后即时保存。
                </p>
              </div>
              <div className={`${styles.settingControl} ${styles.materialControl}`}>
                <SegmentedControl aria-label="功能页面质感">
                  {STAGE_STYLES.map(style => (
                    <SegmentedButton
                      key={style}
                      aria-pressed={stageStyle === style}
                      onPress={() => onChange({ stageStyle: style })}
                    >
                      {STAGE_STYLE_LABELS[style]}
                    </SegmentedButton>
                  ))}
                </SegmentedControl>
              </div>
            </div>
            <div className={`${styles.settingRow} ${styles.materialRow}`}>
              <div className={styles.settingCopy}>
                <h4>笔记与 PDF 图标样式</h4>
                <p>应用于笔记网格视图。</p>
              </div>
              <div className={`${styles.settingControl} ${styles.materialControl}`}>
                <SegmentedControl aria-label="笔记与 PDF 图标样式">
                  {FILE_ICON_STYLES.map(style => (
                    <SegmentedButton
                      key={style}
                      aria-pressed={appearance.fileIconStyle === style}
                      onPress={() => onChange({ fileIconStyle: style })}
                    >
                      {FILE_ICON_LABELS[style]}
                    </SegmentedButton>
                  ))}
                </SegmentedControl>
              </div>
            </div>
          </>
        )}
        <div className={`${styles.settingRow} ${styles.materialRow}`}>
          <div className={styles.settingCopy}>
            <h4>强调色</h4>
            <p>切换全局强调色，浅色与深色模式自动适配，切换后即时保存。</p>
          </div>
          <div className={`${styles.settingControl} ${styles.materialControl}`}>
            <SegmentedControl aria-label="强调色" className={styles.accentChoices}>
              {ACCENT_COLORS.map(color => (
                <SegmentedButton
                  key={color}
                  aria-pressed={accentColor === color}
                  onPress={() => onChange({ accentColor: color })}
                >
                  {ACCENT_COLOR_LABELS[color]}
                </SegmentedButton>
              ))}
            </SegmentedControl>
          </div>
        </div>
        <div className={`${styles.settingRow} ${styles.materialRow}`}>
          <div className={styles.settingCopy}>
            <h4>浮层材质</h4>
            <p>素净纸白纯净利落，磨砂亚克力柔和朦胧。应用于下拉菜单与弹出面板，切换后即时保存。</p>
          </div>
          <div className={`${styles.settingControl} ${styles.materialControl}`}>
            <SegmentedControl aria-label="浮层材质">
              <SegmentedButton
                aria-pressed={overlayMaterial === 'paper'}
                onPress={() => onChange({ overlayMaterial: 'paper' })}
              >
                素净纸白
              </SegmentedButton>
              <SegmentedButton
                aria-pressed={overlayMaterial === 'acrylic'}
                onPress={() => onChange({ overlayMaterial: 'acrylic' })}
              >
                磨砂亚克力
              </SegmentedButton>
            </SegmentedControl>
            <MenuTrigger key={previewKey}>
              <Button size="compact">预览菜单</Button>
              <MenuPopover>
                <Menu ariaLabel="材质预览">
                  <SubmenuTrigger>
                    <MenuItem id="status" icon={<StatusRingIcon size={16} />}>
                      状态
                    </MenuItem>
                    <MenuPopover placement={compact ? 'bottom start' : 'right top'}>
                      <Menu ariaLabel="状态预览">
                        <MenuItem id="draft">草稿</MenuItem>
                        <MenuItem id="active">进行中</MenuItem>
                        <MenuItem id="done">已完成</MenuItem>
                      </Menu>
                    </MenuPopover>
                  </SubmenuTrigger>
                  <MenuItem id="tags" icon={<TagIcon size={16} />}>
                    标签
                  </MenuItem>
                  <MenuItem id="updated" icon={<CalendarIcon size={16} />}>
                    更新时间
                  </MenuItem>
                  <MenuItem id="disabled" isDisabled>
                    不可用选项
                  </MenuItem>
                </Menu>
              </MenuPopover>
            </MenuTrigger>
          </div>
        </div>
        <div className={`${styles.settingRow} ${styles.materialRow}`}>
          <div className={styles.settingCopy}>
            <h4>对话框样式</h4>
            <p>
              影响「新建」「重命名」等对话框的外形。浮起卡片圆润柔和，内嵌托盘把按钮放在卡片外的托盘上，切换后即时保存。
            </p>
          </div>
          <div className={`${styles.settingControl} ${styles.materialControl}`}>
            <SegmentedControl aria-label="对话框样式">
              {DIALOG_STYLES.map(style => (
                <SegmentedButton
                  key={style}
                  aria-pressed={dialogStyle === style}
                  onPress={() => onChange({ dialogStyle: style })}
                >
                  {DIALOG_STYLE_LABELS[style]}
                </SegmentedButton>
              ))}
            </SegmentedControl>
            <DialogTrigger key={previewKey}>
              <Button size="compact">预览对话框</Button>
              <Dialog title="新建文件夹" description="这是对话框样式预览，不会创建任何内容。">
                <DialogBody>
                  <TextField label="文件夹名称" isRequired />
                </DialogBody>
                <DialogFooter>
                  <DialogClose variant="ghost">取消</DialogClose>
                  <DialogClose variant="primary">创建</DialogClose>
                </DialogFooter>
              </Dialog>
            </DialogTrigger>
          </div>
        </div>
      </div>
    </section>
  );
}
