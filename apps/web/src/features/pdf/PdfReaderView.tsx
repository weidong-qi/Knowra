import { useCallback, useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Note } from '@study-accelerator/web-core';
import type { PdfAnnotation, PdfSegment } from '@study-accelerator/shared/pdf';
import { Button, Dialog, DialogBody, DialogFooter, FileDropField, TextField } from '../../components/ui';
import { useAppStore } from '../../store/AppStoreProvider';
import { useDesktopTitlebar } from '../../shell/DesktopTitlebarContext';
import { readRuntimeConfig } from '../../app/runtimeConfig';
import { registerDesktopSave } from '../../app/desktopLifecycle';
import { registerNavigationGuard } from '../../app/navigationGuard';
import { useNavigate, useLocation } from '../../app/router';
import { downloadTextFile } from '../../browser/downloadFile';
import { writeClipboardText } from '../../browser/clipboard';
import { EditorTabs } from '../editor/EditorTabs';
import { downloadAttachment } from '../editor/attachmentAccess';
import { indexRoute } from '../notes/notesIndexNavigation';
import { listPdfAnnotations, pdfFileUrl, pdfRequest, randomId } from './pdfApi';
import { usePdfViewer } from './usePdfViewer';
import { PdfConflictDialog, type PdfConflictReview } from './PdfConflictDialog';
import { PdfSession } from './pdfSession';
import { PdfHistory } from './pdfHistory';
import { exportPdfExcerpt, noteRectAt, rectToPdf, type PdfSelection } from './pdfGeometry';
import { usePdfNoteDrag } from './usePdfNoteDrag';
import { paintPdfAnnotations, pdfAnnotationsAtPoint, readPdfSelection } from './pdfOverlay';
import { buildPdfExtractNote } from './pdfExtract';
import { PdfAnnotationTooltip } from './PdfAnnotationTooltip';
import { PdfAnnotationActions } from './PdfAnnotationActions';
import { PdfAnnotationPicker } from './PdfAnnotationPicker';
import { PdfCommentEditor } from './PdfCommentEditor';
import { PdfDictionaryPopover } from './PdfDictionaryPopover';
import { PdfTranslationPopover } from './PdfTranslationPopover';
import { normalizeDictionaryWord } from '../dictionary/localDictionary';
import { PdfSelectionBar, type PdfBarAnchor, type PdfTextMode } from './PdfSelectionBar';
import { PdfPageBar } from './PdfPageBar';
import { PdfReaderToolbar } from './PdfReaderToolbar';
import { PdfSidePanel, type PdfPanelTab } from './PdfSidePanel';
import { pdfViewerCss } from './pdfRuntime';
import { usePdfAnnotationInteraction } from './usePdfAnnotationInteraction';
import styles from './PdfReader.module.css';

/** 跳转到标注时为顶部浮动工具栏预留的空间（px）。 */
const JUMP_TOP_CLEARANCE = 96;

export function PdfReaderView({
  note,
  canWrite,
  panelOpen,
  onPanelOpenChange,
  onOpenNote
}: {
  note: Note;
  canWrite: boolean;
  panelOpen?: boolean;
  onPanelOpenChange?(open: boolean): void;
  onOpenNote(id: string): void;
}) {
  const source = note.pdfSource!;
  const viewer = usePdfViewer(source.attachmentId, note.id, source.sha256);
  const navigate = useNavigate(),
    location = useLocation();
  const titlebar = useDesktopTitlebar();
  const store = useAppStore(state => state);
  const [, render] = useState(0);
  const [loaded, setLoaded] = useState(false),
    [error, setError] = useState('');
  const pointerPosition = useRef<{ x: number; y: number } | undefined>(undefined);
  const {
    selected,
    setSelected,
    selectionRevision,
    selectFromPage,
    annotationAction,
    setAnnotationAction,
    annotationPicker,
    setAnnotationPicker,
    commentEditor,
    setCommentEditor,
    openComment,
    moveComment,
    toggleActions
  } = usePdfAnnotationInteraction(note.id, viewer.containerRef);
  const annotationPress = useRef<{
    ids: string[];
    pointerId: number;
    x: number;
    y: number;
    selectedBefore: string | null;
  } | null>(null);
  const skipTextMouseUp = useRef(false);
  const scrollPosition = useRef({ top: 0, left: 0 });
  const [pending, setPending] = useState<{ value: PdfSelection; anchor: PdfBarAnchor } | null>(null);
  const [dictionary, setDictionary] = useState<{ value: PdfSelection; anchor: PdfBarAnchor } | null>(null);
  const [translation, setTranslation] = useState<{ value: PdfSelection; anchor: PdfBarAnchor } | null>(null);
  const [tool, setTool] = useState('text'),
    [localPanel, setLocalPanel] = useState(true);
  const panel = panelOpen ?? localPanel;
  const setPanel = useCallback(
    (open: boolean) => {
      if (onPanelOpenChange) onPanelOpenChange(open);
      else setLocalPanel(open);
    },
    [onPanelOpenChange]
  );
  const [ghost, setGhost] = useState<PdfSegment | null>(null);
  const [password, setPassword] = useState('');
  const [outline, setOutline] = useState<Array<{ title: string; dest: unknown; depth: number }>>([]);
  const [panelTab, setPanelTab] = useState<PdfPanelTab>('marks');
  const [saveDialog, setSaveDialog] = useState(false);
  const [review, setReview] = useState<PdfConflictReview | null>(null);
  const drag = useRef<{ index: number; x: number; y: number } | null>(null);
  const [textMode, setTextMode] = useState<PdfTextMode>('highlight');
  const [annotationKind, setAnnotationKind] = useState('supplement');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alive = useRef(true);
  const permission = useRef(canWrite);
  permission.current = canWrite;
  const sessionRef = useRef<PdfSession | null>(null);
  if (!sessionRef.current) {
    const cacheSuffix = readRuntimeConfig().cacheSuffix;
    const scope = `${cacheSuffix}:${note.spaceId ?? ''}`;
    sessionRef.current = new PdfSession(
      note.id,
      source.sha256,
      `knowra:pdf-draft:v1:${JSON.stringify([scope, note.id])}`,
      () => {
        if (alive.current) render(value => value + 1);
      },
      () => permission.current && alive.current,
      true,
      saved => {
        if (readRuntimeConfig().cacheSuffix === cacheSuffix)
          store.recordPdfAnnotationActivity(note.id, source.sha256, saved.updatedAt);
      }
    );
  }
  const session = sessionRef.current;
  const historyRef = useRef<PdfHistory | null>(null);
  if (!historyRef.current)
    historyRef.current = new PdfHistory(
      session,
      () => {
        if (alive.current) render(value => value + 1);
      },
      () => permission.current && alive.current
    );
  const history = historyRef.current;
  const items = session.values();
  const editable = canWrite && loaded && Boolean(viewer.document) && !history.busy;
  const noteDrag = usePdfNoteDrag(viewer.viewerRef, editable, (id, segment) => change(id, { segments: [segment] }));
  const noteMove = noteDrag.preview;
  const isTextSelection = pending?.value.type === 'highlight' || pending?.value.type === 'underline';
  const canLookup = isTextSelection && Boolean(normalizeDictionaryWord(pending!.value.quoteText));
  const canTranslate = isTextSelection && Boolean(pending!.value.quoteText.trim());
  const actionItem = annotationAction ? items.find(item => item.id === annotationAction.id) : undefined;
  const editingItem = commentEditor ? items.find(item => item.id === commentEditor.id) : undefined;
  const pickerItems = annotationPicker?.ids.flatMap(id => items.filter(item => item.id === id)) ?? [];
  useEffect(() => {
    if (!loaded) return;
    const ids = new Set(items.map(item => item.id));
    if (annotationPicker && !pickerItems.length) setAnnotationPicker(null);
    if (annotationAction && !ids.has(annotationAction.id)) setAnnotationAction(null);
    if (commentEditor && !ids.has(commentEditor.id)) setCommentEditor(null);
    if (selected && !ids.has(selected)) setSelected(null);
  }, [
    loaded,
    items,
    selected,
    annotationAction,
    annotationPicker,
    commentEditor,
    pickerItems.length,
    setSelected,
    setAnnotationAction,
    setAnnotationPicker,
    setCommentEditor
  ]);
  useEffect(() => {
    setAnnotationPicker(null);
    setAnnotationAction(null);
    setDictionary(null);
    setTranslation(null);
  }, [viewer.viewportRevision, setAnnotationAction, setAnnotationPicker]);
  useEffect(() => {
    alive.current = true;
    void listPdfAnnotations(note.id)
      .then(values => {
        if (!alive.current) return;
        session.items = new Map(values.map(item => [item.id, item]));
        session.recover();
        setLoaded(true);
        render(value => value + 1);
        if (session.drafts.size) setError('已恢复未保存的 PDF 标注草稿，请核对后点击重试保存。');
      })
      .catch(reason => {
        if (alive.current) setError(reason instanceof Error ? reason.message : '标注加载失败');
      });
    const detachSave = registerDesktopSave(async mode => {
      await session.persist();
      if (mode !== 'recovery') await session.flush();
    });
    const detachGuard = registerNavigationGuard(() => {
      if (!session.drafts.size) return true;
      setSaveDialog(true);
      return false;
    });
    const unload = (event: BeforeUnloadEvent) => {
      if (session.drafts.size) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', unload);
    return () => {
      alive.current = false;
      if (timer.current) clearTimeout(timer.current);
      detachSave();
      detachGuard();
      window.removeEventListener('beforeunload', unload);
      void session.persist().catch(() => undefined);
    };
  }, [note.id, session]);

  useEffect(() => {
    if (!viewer.document) return;
    let active = true;
    void viewer.document.getOutline().then(value => {
      const flatten = (nodes: NonNullable<typeof value>, depth = 0): typeof outline =>
        nodes.flatMap(node => [{ title: node.title, dest: node.dest, depth }, ...flatten(node.items, depth + 1)]);
      if (active) setOutline(flatten(value ?? []));
    });
    return () => {
      active = false;
    };
  }, [viewer.document]);
  useEffect(() => {
    if (!viewer.viewerRef.current) return;
    const painted = noteMove
      ? items.map(item => (item.id === noteMove.id ? { ...item, segments: [noteMove.segment] } : item))
      : items;
    paintPdfAnnotations(viewer.viewerRef.current, painted, selected, ghost);
    // 目标页可能在滚动停止后才绘制完成；静止指针也要接续到新就绪的纸面。
    noteDrag.refresh();
  });
  const pendingJump = useRef<string | null>(null);
  const jump = useCallback(
    (item: PdfAnnotation) => {
      const first = item.segments[0],
        engine = viewer.viewerRef.current;
      if (!engine) return;
      if (!engine.pagesCount) {
        // PDF 页面尚未初始化：先选中并展开面板，页面就绪后由下方 effect 完成定位。
        pendingJump.current = item.id;
        setSelected(item.id);
        setPanel(true);
        setPanelTab('marks');
        return;
      }
      pendingJump.current = null;
      if (first.pageIndex >= engine.pagesCount) {
        setError('标注页码不在当前 PDF 内，草稿与原文件均已保留。');
        return;
      }
      engine.scrollPageIntoView({
        pageNumber: first.pageIndex + 1,
        destArray: [null, { name: 'XYZ' }, first.rect[0], first.rect[3], null],
        allowNegativeOffset: false
      });
      // 定位后把目标往下让出浮动工具栏的高度，避免标注被顶部操作栏遮住。
      const scroller = engine.container;
      if (scroller) scroller.scrollTop = Math.max(0, scroller.scrollTop - JUMP_TOP_CLEARANCE);
      setSelected(item.id);
      setPanel(true);
      setPanelTab('marks');
    },
    [setPanel, viewer.viewerRef, setSelected]
  );
  useEffect(() => {
    if (!loaded || !viewer.count) return;
    const id = pendingJump.current ?? new URLSearchParams(location.pathname.split('?')[1]).get('pdfAnnotation');
    const item = session.values().find(value => value.id === id);
    if (item) jump(item);
  }, [loaded, viewer.count, location.pathname, session, jump]);
  async function flush() {
    try {
      await session.flush();
      setError('');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '保存失败');
    }
  }
  async function reviewConflict() {
    try {
      const latest = await listPdfAnnotations(note.id);
      const conflictId = session.conflictId();
      const draft = (conflictId && session.drafts.get(conflictId)) || session.drafts.values().next().value;
      if (draft) setReview({ draft, remote: latest.find(item => item.id === draft.id) ?? null });
    } catch (reason) {
      setError(String(reason));
    }
  }
  function change(id: string, fields: Partial<PdfAnnotation>, remove = false) {
    if (!editable) return;
    void history.stage(id, fields, remove).catch(reason => setError(String(reason)));
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      void flush();
    }, 450);
  }
  async function moveHistory(redo = false) {
    if (!editable) return;
    if (timer.current) clearTimeout(timer.current);
    setAnnotationPicker(null);
    setAnnotationAction(null);
    setDictionary(null);
    setTranslation(null);
    setPending(null);
    setGhost(null);
    try {
      const id = await history.move(redo);
      setSelected(id);
      await flush();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '撤销或重做失败，草稿已保留。');
    }
  }
  const historyActionRef = useRef(moveHistory);
  historyActionRef.current = moveHistory;
  useEffect(
    () =>
      window.knowraDesktop?.onPdfHistory?.(redo => {
        void historyActionRef.current(redo);
      }),
    []
  );
  function activateAnnotation(id: string, point: { x: number; y: number }, intent: 'actions' | 'edit' = 'actions') {
    if (!session.values().some(item => item.id === id)) return;
    if (panel) setPanelTab('marks');
    if (intent === 'edit') openComment(id, true, point.x || point.y ? point : undefined);
    else toggleActions(id, point);
  }
  function pickAnnotation(
    ids: string[],
    point: { x: number; y: number },
    selectedBefore: string | null,
    intent: 'actions' | 'edit' = 'actions'
  ) {
    const currentIds = new Set(session.values().map(item => item.id));
    const candidates = ids.filter(id => currentIds.has(id));
    if (candidates.length === 1) activateAnnotation(candidates[0], point, intent);
    else if (candidates.length > 1) {
      setSelected(selectedBefore);
      setAnnotationPicker({ ids: candidates, ...point, intent });
    }
  }
  function selectFromSidebar(item: PdfAnnotation) {
    jump(item);
    openComment(item.id, false);
  }
  function createMark(value: PdfSelection, kind: string, comment = '') {
    if (!editable) return;
    if (value.segments.length > 2000 || value.quoteText.length > 100000) {
      setError('本次选区过长，请分成几条标注保存。');
      return;
    }
    const id = randomId();
    setAnnotationKind(kind);
    change(id, { ...value, kind, comment, ...(value.type === 'note' ? { title: '' } : {}) });
    selectFromPage(id);
    if (value.type === 'note') {
      openComment(id, true, pending ? { x: pending.anchor.x, y: pending.anchor.bottom } : undefined);
      setTool('text');
    } else {
      setPanel(true);
      setPanelTab('marks');
    }
    setPending(null);
    setDictionary(null);
    setTranslation(null);
    setGhost(null);
    window.getSelection()?.removeAllRanges();
  }
  function saveSelectionComment(source: { value: PdfSelection } | null, comment: string, kind = 'supplement') {
    if (!source || !editable) return;
    const value = { ...source.value, type: textMode };
    const existing = items.find(
      item =>
        item.type === value.type &&
        item.kind === kind &&
        item.quoteText === value.quoteText &&
        JSON.stringify(item.segments) === JSON.stringify(value.segments) &&
        item.comment === comment
    );
    if (existing) {
      setSelected(existing.id);
      setPanel(true);
      setPanelTab('marks');
      setDictionary(null);
      setTranslation(null);
      window.getSelection()?.removeAllRanges();
      return;
    }
    createMark(value, kind, comment);
  }
  function textAnchor(): PdfBarAnchor | null {
    const selection = window.getSelection();
    if (!selection?.rangeCount) return null;
    const rects = selection.getRangeAt(0).getClientRects();
    const last = rects[rects.length - 1],
      first = rects[0];
    if (!first || !last) return null;
    return { x: (first.left + first.right) / 2, top: first.top, bottom: last.bottom };
  }

  function pageGeometry(index: number) {
    const page = viewer.viewerRef.current?.getPageView(index);
    const canvas = page && (page.div as HTMLElement).querySelector<HTMLElement>('.canvasWrapper');
    if (!page?.viewport || !canvas) return null;
    return { viewport: page.viewport, bounds: canvas.getBoundingClientRect() };
  }
  function syncScrollPosition(element: HTMLElement) {
    const { scrollTop: top, scrollLeft: left } = element;
    const moved = scrollPosition.current.top !== top || scrollPosition.current.left !== left;
    scrollPosition.current = { top, left };
    return moved;
  }
  function pointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    syncScrollPosition(event.currentTarget);
    setAnnotationPicker(null);
    setDictionary(null);
    setTranslation(null);
    annotationPress.current = null;
    skipTextMouseUp.current = false;
    if (!(event.target instanceof Element)) return;
    const ids = pdfAnnotationsAtPoint(event.target, event.clientX, event.clientY).filter(id =>
      items.some(item => item.id === id)
    );
    if (!ids.length) setAnnotationAction(null);
    const icon = (event.target as Element).closest<SVGElement>('[data-note-id]');
    const iconItem = icon && items.find(item => item.id === icon.dataset.noteId);
    if (
      ids.length &&
      (tool === 'text' ||
        iconItem ||
        (tool === 'region' && items.some(item => ids.includes(item.id) && item.type === 'region')))
    ) {
      annotationPress.current = {
        ids,
        pointerId: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        selectedBefore: selected
      };
    }
    if (iconItem) {
      setPending(null);
      setGhost(null);
      setSelected(iconItem.id);
      noteDrag.begin(event, iconItem);
      return;
    }
    // 点到页面任意空白处都先收起候选色条和预览框，再按当前工具决定是否开始新的标注。
    setPending(null);
    setGhost(null);
    if (!editable || (tool !== 'region' && tool !== 'note')) return;
    const element = (event.target as Element).closest<HTMLElement>('.page');
    if (!element) return;
    if (tool === 'note') {
      const index = Number(element.dataset.pageNumber) - 1,
        geo = pageGeometry(index);
      if (!geo) return;
      const segment = { pageIndex: index, rect: noteRectAt(geo.viewport, geo.bounds, event.clientX, event.clientY) };
      setGhost(segment);
      setPending({
        value: { type: 'note', segments: [segment], quoteText: '' },
        anchor: { x: event.clientX, top: event.clientY - 12, bottom: event.clientY + 12 }
      });
      event.preventDefault();
      return;
    }
    drag.current = { index: Number(element.dataset.pageNumber) - 1, x: event.clientX, y: event.clientY };
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
  }
  function dragSegment(event: PointerEvent<HTMLDivElement>) {
    const start = drag.current,
      engine = viewer.viewerRef.current;
    if (!start || !engine) return null;
    const page = engine.getPageView(start.index),
      canvas = (page.div as HTMLElement).querySelector<HTMLElement>('.canvasWrapper');
    if (!canvas) return null;
    const bounds = canvas.getBoundingClientRect();
    const clampX = (value: number) => Math.max(bounds.left, Math.min(bounds.right, value));
    const clampY = (value: number) => Math.max(bounds.top, Math.min(bounds.bottom, value));
    const left = clampX(Math.min(start.x, event.clientX)),
      right = clampX(Math.max(start.x, event.clientX));
    const top = clampY(Math.min(start.y, event.clientY)),
      bottom = clampY(Math.max(start.y, event.clientY));
    if (right - left < 5 || bottom - top < 5) return null;
    return { pageIndex: start.index, rect: rectToPdf(page.viewport, bounds, { left, right, top, bottom }) };
  }
  async function exportExcerpt() {
    try {
      await session.flush();
      downloadTextFile(
        `${note.title}.标注.md`,
        exportPdfExcerpt(note.title, note.id, session.values()),
        'text/markdown;charset=utf-8'
      );
    } catch (reason) {
      setError(String(reason));
    }
  }
  async function extractToNote() {
    try {
      await session.flush();
      const markdown = buildPdfExtractNote(note.title, note.id, session.values());
      if (!markdown) {
        setError('还没有可提取的标注。');
        return;
      }
      const id = await store.createNote(note.folderId, `${note.title} · 摘录`);
      await store.saveNoteContent(id, markdown);
      onOpenNote(id);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  }
  async function downloadOriginal() {
    try {
      const attachments = await store.listNoteAttachments(note.id);
      const attachment = attachments.find(item => item.id === source.attachmentId);
      if (attachment) await downloadAttachment(attachment);
    } catch (reason) {
      setError(String(reason));
    }
  }
  const openNotes = store.navigation.openNoteTabs.flatMap(id =>
    store.serverData.notes.filter(item => item.id === id && !item.deleted)
  );
  const foldersById = store.serverData.foldersById;
  const backFolderId = note.folderId && (!foldersById || foldersById[note.folderId]) ? note.folderId : null;
  function returnToFolder() {
    if (backFolderId) store.selectNotesFolder?.(backFolderId);
    else store.selectNotesScope?.('all');
    navigate(indexRoute('all', backFolderId));
  }
  const tabs: ReactNode = (
    <EditorTabs
      notes={openNotes}
      activeNoteId={note.id}
      canWrite={canWrite}
      windowTitlebar={Boolean(titlebar.host)}
      onOpenNote={onOpenNote}
      onCloseNote={id => {
        const next = store.closeNoteTab(id);
        if (id === note.id) {
          if (next) onOpenNote(next);
          else returnToFolder();
        }
      }}
      onCloseOtherNotes={store.closeOtherNoteTabs}
      onReorderNotes={store.reorderNoteTabs}
      onCopyTabPath={item => {
        void navigator.clipboard.writeText(item.title);
      }}
      onCreateNote={() => {
        void store.createNote(note.folderId, '未命名笔记').then(onOpenNote);
      }}
    />
  );
  return (
    <section
      className={styles.reader}
      data-knowra-pdf
      aria-label="PDF 阅读与标注"
      onPointerMoveCapture={event => {
        pointerPosition.current = { x: event.clientX, y: event.clientY };
      }}
      onPointerDownCapture={event => {
        pointerPosition.current = { x: event.clientX, y: event.clientY };
      }}
      onPointerLeave={() => {
        pointerPosition.current = undefined;
      }}
      onKeyDownCapture={event => {
        if (event.key !== 'Escape' || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
        // Portal 中的浮层与嵌套下拉先处理自身按键，避免越过内层关闭查词卡片。
        if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
        // 临时浮层优先，避免在常驻窗口或侧栏输入中按 Esc 时越级关闭。
        if (dictionary) setDictionary(null);
        else if (translation) setTranslation(null);
        else if (annotationPicker) setAnnotationPicker(null);
        else if (annotationAction) setAnnotationAction(null);
        else if (pending) {
          setPending(null);
          setGhost(null);
        } else return;
        event.preventDefault();
        event.stopPropagation();
      }}
      onKeyDown={event => {
        if (event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
        if (event.key === 'Escape') {
          if (!commentEditor) return;
          setCommentEditor(null);
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        if (
          !(event.metaKey || event.ctrlKey) ||
          (event.target as Element).closest('input, textarea, [contenteditable="true"]')
        )
          return;
        const key = event.key.toLowerCase();
        if (key !== 'z' && !(event.ctrlKey && key === 'y')) return;
        event.preventDefault();
        event.stopPropagation();
        void moveHistory(event.shiftKey || key === 'y');
      }}
    >
      <style>{pdfViewerCss}</style>
      {titlebar.host ? createPortal(tabs, titlebar.host) : null}
      <div className={styles.workspace} data-panel-open={panel || undefined}>
        <div className={styles.mainIsland}>
          {!titlebar.host ? tabs : null}
          <div
            className={`${styles.feedback} ${session.error || error || viewer.error ? '' : styles.feedbackQuiet}`}
            role="status"
          >
            {session.busy
              ? '正在保存标注…'
              : session.drafts.size
                ? '有未保存标注'
                : loaded
                  ? '标注已保存'
                  : '正在加载标注…'}
            {session.error || error || viewer.error ? (
              <>
                <span role="alert">{session.error || error || viewer.error}</span>
                {session.errorCode === 'PDF_ANNOTATION_CONFLICT' ? (
                  <Button size="mini" isDisabled={!canWrite} onPress={() => void reviewConflict()}>
                    核对最新标注
                  </Button>
                ) : null}
                {session.drafts.size ? (
                  <>
                    <Button size="mini" onPress={() => void flush()}>
                      重试保存
                    </Button>
                    <Button
                      size="mini"
                      variant="ghost"
                      onPress={() =>
                        downloadTextFile(
                          `${note.title}.PDF未保存标注.json`,
                          JSON.stringify(
                            { version: 1, sha256: source.sha256, drafts: [...session.drafts.values()] },
                            null,
                            2
                          ),
                          'application/json'
                        )
                      }
                    >
                      导出未保存草稿
                    </Button>
                  </>
                ) : null}
                {viewer.error ? (
                  <FileDropField
                    label="恢复原 PDF"
                    description="选择与原文件大小和校验值一致的 PDF。修订过的文件请重新导入为资料。"
                    accept=".pdf,application/pdf"
                    isDisabled={!canWrite}
                    onSelect={files => {
                      const file = files[0];
                      if (file && canWrite)
                        void pdfRequest(pdfFileUrl(source.attachmentId), {
                          method: 'PUT',
                          headers: { 'Content-Type': 'application/pdf' },
                          body: file
                        })
                          .then(() => window.location.reload())
                          .catch(reason => setError(String(reason)));
                    }}
                  />
                ) : null}
              </>
            ) : null}
          </div>
          <div className={styles.stage}>
            <PdfReaderToolbar
              canUndo={history.canUndo}
              canRedo={history.canRedo}
              onUndo={() => void moveHistory()}
              onRedo={() => void moveHistory(true)}
              note={note}
              viewer={viewer}
              canWrite={canWrite}
              editable={editable}
              loaded={loaded}
              panel={panel && panelTab === 'marks'}
              outlineOpen={panel && panelTab === 'outline'}
              tool={tool}
              onBack={returnToFolder}
              onFavorite={async () => {
                try {
                  await store.setNoteFavorite(note.id, !note.favorite);
                } catch (reason) {
                  setError(String(reason));
                }
              }}
              onOutline={() => {
                setPanel(panel && panelTab === 'outline' ? false : true);
                setPanelTab('outline');
              }}
              onDownload={downloadOriginal}
              onExport={exportExcerpt}
              onExtract={extractToNote}
              onPanel={() => {
                setPanel(panel && panelTab === 'marks' ? false : true);
                setPanelTab('marks');
              }}
              onTool={next => {
                setAnnotationPicker(null);
                annotationPress.current = null;
                setAnnotationAction(null);
                setDictionary(null);
                setTranslation(null);
                setTool(next);
                setPending(null);
                setGhost(null);
              }}
            />
            <div
              ref={viewer.containerRef}
              className={styles.viewport}
              data-region-tool={tool === 'region' || undefined}
              data-note-tool={tool === 'note' || undefined}
              aria-label="PDF 页面"
              tabIndex={0}
              onPointerDown={pointerDown}
              onPointerMove={event => {
                if (noteDrag.update(event)) return;
                if (drag.current) setGhost(dragSegment(event));
              }}
              onLostPointerCapture={() => noteDrag.cancel()}
              onPointerCancel={() => {
                annotationPress.current = null;
                noteDrag.cancel();
                drag.current = null;
                setGhost(null);
              }}
              onPointerUp={event => {
                const press = annotationPress.current;
                // 区域工具捕获指针后 target 会变成阅读容器，按松开坐标重新命中页面。
                const hitTarget = document.elementFromPoint?.(event.clientX, event.clientY) ?? event.target;
                annotationPress.current = null;
                // 必须先结束便签拖动；移动过的图标不能被当作重叠位置的单击。
                const move = noteDrag.finish(event);
                if (move && !move.clicked) {
                  skipTextMouseUp.current = true;
                  return;
                }
                if (
                  press &&
                  press.pointerId === event.pointerId &&
                  Math.hypot(event.clientX - press.x, event.clientY - press.y) < 4 &&
                  hitTarget instanceof Element &&
                  (move?.clicked || tool === 'region' || window.getSelection()?.isCollapsed !== false)
                ) {
                  const ids = pdfAnnotationsAtPoint(hitTarget, event.clientX, event.clientY).filter(
                    id => press.ids.includes(id) && items.some(item => item.id === id)
                  );
                  if (ids.length) {
                    skipTextMouseUp.current = true;
                    drag.current = null;
                    setGhost(null);
                    syncScrollPosition(event.currentTarget);
                    setPending(null);
                    pickAnnotation(ids, { x: event.clientX, y: event.clientY + 12 }, press.selectedBefore);
                    return;
                  }
                }
                if (move) {
                  skipTextMouseUp.current = true;
                  return;
                }
                if (drag.current) {
                  const segment = dragSegment(event);
                  drag.current = null;
                  setGhost(segment);
                  if (segment)
                    setPending({
                      value: { type: 'region', segments: [segment], quoteText: '' },
                      anchor: { x: event.clientX, top: event.clientY, bottom: event.clientY }
                    });
                }
              }}
              onContextMenu={event => {
                const target = event.target;
                if (!(target instanceof Element)) return;
                const ids =
                  event.clientX === 0 && event.clientY === 0 && selected
                    ? [selected]
                    : pdfAnnotationsAtPoint(target, event.clientX, event.clientY);
                if (!ids.length) return;
                event.preventDefault();
                event.stopPropagation();
                setPending(null);
                setDictionary(null);
                setTranslation(null);
                pickAnnotation(ids, { x: event.clientX, y: event.clientY }, selected, 'edit');
              }}
              onMouseUp={() => {
                if (skipTextMouseUp.current) {
                  skipTextMouseUp.current = false;
                  return;
                }
                if (tool !== 'text' || !viewer.viewerRef.current) return;
                const value = readPdfSelection(viewer.viewerRef.current, viewer.containerRef.current!);
                const anchor = value && textAnchor();
                setPending(value && anchor ? { value, anchor } : null);
                if (!value) setGhost(null);
              }}
              onDoubleClick={event => {
                if (
                  tool !== 'text' ||
                  !viewer.viewerRef.current ||
                  !(event.target instanceof Element) ||
                  !event.target.closest('.textLayer')
                )
                  return;
                const value = readPdfSelection(viewer.viewerRef.current, viewer.containerRef.current!);
                const anchor = value && textAnchor();
                if (!value || !anchor || !normalizeDictionaryWord(value.quoteText)) return;
                setAnnotationPicker(null);
                setAnnotationAction(null);
                setPending(null);
                setTranslation(null);
                setDictionary({ value, anchor });
              }}
              onScroll={event => {
                noteDrag.refresh();
                // 布局调整的 scroll 事件可能晚于标注点击派发；当前位置没变时，浮层仍有效。
                if (!syncScrollPosition(event.currentTarget)) return;
                setAnnotationPicker(null);
                setAnnotationAction(null);
                setDictionary(null);
                setTranslation(null);
                // 文字选区随滚动重新定位；框选的位置无法回算，滚动即收起。
                setPending(current => {
                  if (!current) return current;
                  if (current.value.type === 'region') {
                    setGhost(null);
                    return null;
                  }
                  const anchor = textAnchor();
                  return anchor ? { ...current, anchor } : null;
                });
              }}
            >
              <div className="pdfViewer" />
            </div>
            <PdfPageBar viewer={viewer} />
            <PdfAnnotationTooltip
              containerRef={viewer.containerRef}
              items={items}
              enabled={tool === 'text' && !pending && !dictionary && !translation && !noteMove && !annotationPicker}
              revision={viewer.revision}
              excludedIds={[commentEditor?.id, annotationAction?.id].filter((id): id is string => Boolean(id))}
            />
            {annotationPicker && pickerItems.length ? (
              <PdfAnnotationPicker
                items={pickerItems}
                point={annotationPicker}
                onPick={id => activateAnnotation(id, annotationPicker, annotationPicker.intent)}
                onClose={() => {
                  setAnnotationPicker(null);
                  viewer.containerRef.current?.focus({ preventScroll: true });
                }}
              />
            ) : null}
            {actionItem && annotationAction ? (
              <PdfAnnotationActions
                item={actionItem}
                point={annotationAction}
                canWrite={editable}
                boundaryElement={viewer.containerRef.current ?? undefined}
                onEdit={() => {
                  openComment(actionItem.id, true, annotationAction);
                  setAnnotationAction(null);
                }}
                onClose={() => setAnnotationAction(null)}
                onCopy={() => {
                  void writeClipboardText(actionItem.quoteText)
                    .then(copied => {
                      if (copied) setAnnotationAction(null);
                      else setError('复制失败，请重试或从标注面板选择原文复制。');
                    })
                    .catch(() => setError('复制失败，请重试或从标注面板选择原文复制。'));
                }}
                onKind={kind => {
                  change(actionItem.id, { kind });
                  setAnnotationAction(null);
                }}
                onDelete={() => {
                  change(actionItem.id, {}, true);
                  setSelected(null);
                  setAnnotationAction(null);
                }}
              />
            ) : null}
            {editingItem && commentEditor ? (
              <PdfCommentEditor
                item={editingItem}
                point={commentEditor}
                boundaryRef={viewer.containerRef}
                focusRequest={commentEditor.focusRequest}
                revision={viewer.revision}
                initialPointer={pointerPosition.current}
                onPositionChange={moveComment}
                canWrite={editable}
                onChange={comment => change(editingItem.id, { comment })}
                onDelete={
                  editingItem.type === 'note'
                    ? () => {
                        change(editingItem.id, {}, true);
                        setCommentEditor(null);
                        if (selected === editingItem.id) setSelected(null);
                      }
                    : undefined
                }
                onClose={() => setCommentEditor(null)}
              />
            ) : null}
            {dictionary ? (
              <PdfDictionaryPopover
                text={dictionary.value.quoteText}
                anchor={dictionary.anchor}
                canSave={editable}
                annotationControls={
                  editable ? (
                    <PdfSelectionBar
                      inline
                      anchor={dictionary.anchor}
                      mode={textMode}
                      onMode={setTextMode}
                      selectedKind={annotationKind}
                      onPick={setAnnotationKind}
                    />
                  ) : undefined
                }
                onSave={comment => saveSelectionComment(dictionary, comment, annotationKind)}
                onAnnotate={() => saveSelectionComment(dictionary, '', annotationKind)}
                onClose={() => setDictionary(null)}
              />
            ) : null}
            {translation ? (
              <PdfTranslationPopover
                text={translation.value.quoteText}
                anchor={translation.anchor}
                canSave={editable}
                annotationControls={
                  editable ? (
                    <PdfSelectionBar
                      inline
                      anchor={translation.anchor}
                      mode={textMode}
                      onMode={setTextMode}
                      selectedKind={annotationKind}
                      onPick={setAnnotationKind}
                    />
                  ) : undefined
                }
                onSave={comment => saveSelectionComment(translation, comment, annotationKind)}
                onClose={() => setTranslation(null)}
              />
            ) : null}
            {pending && (editable || canLookup || canTranslate) ? (
              <PdfSelectionBar
                anchor={pending.anchor}
                mode={isTextSelection ? textMode : undefined}
                onMode={isTextSelection ? setTextMode : undefined}
                canAnnotate={editable}
                onLookup={
                  canLookup
                    ? () => {
                        setDictionary(pending);
                        setPending(null);
                        setAnnotationAction(null);
                      }
                    : undefined
                }
                onTranslate={
                  canTranslate
                    ? () => {
                        setTranslation(pending);
                        setPending(null);
                        setAnnotationAction(null);
                      }
                    : undefined
                }
                onPick={kind =>
                  createMark(isTextSelection ? { ...pending.value, type: textMode } : pending.value, kind)
                }
              />
            ) : null}
          </div>
        </div>
        {panel ? (
          <PdfSidePanel
            tab={panelTab}
            onTab={setPanelTab}
            onClose={() => setPanel(false)}
            items={items}
            outline={outline}
            selected={selected}
            selectionRevision={selectionRevision}
            canWrite={editable}
            onSelect={selectFromSidebar}
            onChange={change}
            onDelete={id => change(id, {}, true)}
            onOutlineItem={item => {
              if (item.dest) void viewer.linkRef.current?.goToDestination(item.dest as string);
            }}
          />
        ) : null}
      </div>
      {viewer.passwordRequest ? (
        <Dialog
          title="解锁 PDF"
          isOpen
          onOpenChange={open => {
            if (!open) returnToFolder();
          }}
        >
          <DialogBody>
            {viewer.passwordRequest.wrong ? <p role="alert">密码不正确，请重新输入。</p> : null}
            <TextField label="PDF 密码" type="password" value={password} onChange={setPassword} />
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" onPress={returnToFolder}>
              取消
            </Button>
            <Button
              onPress={() => {
                viewer.passwordRequest?.update(password);
                setPassword('');
                viewer.setPasswordRequest(null);
              }}
            >
              解锁
            </Button>
          </DialogFooter>
        </Dialog>
      ) : null}
      {review ? (
        <PdfConflictDialog
          review={review}
          onClose={() => setReview(null)}
          onResolve={keepLocal => {
            if (!canWrite) return;
            void session
              .reconcile(review.draft.id, review.remote, keepLocal)
              .then(id => {
                history.clear();
                setSelected(id);
                setReview(null);
                return flush();
              })
              .catch(reason => setError(String(reason)));
          }}
        />
      ) : null}
      {saveDialog ? (
        <Dialog title="有未保存的 PDF 标注" isOpen onOpenChange={setSaveDialog}>
          <DialogBody>
            <p>请先保存标注。保存失败时，草稿会保留在当前资料库。</p>
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" onPress={() => setSaveDialog(false)}>
              继续阅读
            </Button>
            <Button
              onPress={() =>
                void session
                  .flush()
                  .then(() => setSaveDialog(false))
                  .catch(reason => setError(String(reason)))
              }
            >
              保存标注
            </Button>
          </DialogFooter>
        </Dialog>
      ) : null}
    </section>
  );
}
