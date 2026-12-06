import React, {
  useState,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useCallback,
} from 'react';
import {
  Folder,
  FolderPlus,
  Plus,
  Search,
  Pin,
  Trash2,
  RotateCcw,
  ChevronLeft,
  ChevronRight,
  CalendarDays,
  Download,
  Upload,
  Copy,
  Check,
  Highlighter,
  Bold,
  Italic,
  Quote,
  Minus,
  Type,
  CheckSquare,
  ExternalLink,
  MoreHorizontal,
  X,
  Edit3,
  FolderInput,
  ArchiveRestore,
  FileText,
  BookOpen,
  Archive,
  ArchiveX,
  Palette,
  Tag,
  Bell,
  BellRing,
  Mic,
  MicOff,
  LayoutGrid,
  List,
  ChevronUp,
  ChevronDown,
} from 'lucide-react';
import { AppSettings, CalendarEvent } from '../types/calendar';
import { triggerHaptic } from '../utils/haptics';
import { getLocaleCode, isRtlLanguage } from '../utils/i18n';
import { toDateString } from '../utils/dateUtils';
import {
  buildCalendarBackupFilename,
  exportJsonBackupSafe,
  pickJsonFileText,
} from '../utils/safeBackup';
import {
  exportGlobalLearningAndNotesBackupJson,
  importGlobalLearningAndNotesBackupJson,
} from '../utils/offlineDb';
import { BACK_PRIORITY, useSystemBackLayer } from '../utils/systemBack';
import {
  UnifiedNote,
  UnifiedNoteBlock,
  UnifiedNoteBlockType,
  UnifiedNoteFolder,
  NoteOpenIntent,
  NoteColorId,
  NOTE_COLOR_PALETTE,
  getNoteColorConfig,
  SYSTEM_FOLDER_IDS,
  SMART_ARCHIVE_FOLDER_ID,
  isSystemNoteFolder,
  makeNoteEntityId,
  deriveNoteTitle,
  getNotePreviewText,
  isNoteEffectivelyEmpty,
  createBlankUnifiedNote,
  noteToMarkdown,
  loadAllFoldersIdb,
  loadAllNotesIdb,
  getNoteByIdIdb,
  saveNoteIdb,
  saveNotesBatchIdb,
  deleteNotePhysicallyIdb,
  deleteNotesBatchPhysicallyIdb,
  moveNoteToTrashIdb,
  restoreNoteFromTrashIdb,
  emptyTrashNotesIdb,
  createCustomFolderIdb,
  renameCustomFolderIdb,
  deleteCustomFolderIdb,
} from '../utils/notesDb';

export type { UnifiedNote, UnifiedNoteBlock, UnifiedNoteFolder, NoteOpenIntent, NoteColorId };

interface AppleNotesWorkspaceProps {
  settings: AppSettings;
  embedded?: boolean;
  onClose?: () => void;
  onAddScheduleEvent?: (event: CalendarEvent) => void;
  headerTitle?: string;
  initialIntent?: NoteOpenIntent | null;
  onOpenArticle?: (articleId: string, sourceUrl?: string) => void;
}

// ---------------------------------------------------------------------------
// AutoResizeTextarea：自适应高度文本域 + 禁用局部滚动 + IME 中文输入保护
// ---------------------------------------------------------------------------
interface AutoResizeTextareaProps {
  value: string;
  placeholder?: string;
  className?: string;
  onChange: (val: string) => void;
  onFocus?: () => void;
  onKeyDown?: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void;
  readOnly?: boolean;
  textareaRefCallback?: (el: HTMLTextAreaElement | null) => void;
}

const AutoResizeTextarea: React.FC<AutoResizeTextareaProps> = ({
  value,
  placeholder,
  className = '',
  onChange,
  onFocus,
  onKeyDown,
  readOnly = false,
  textareaRefCallback,
}) => {
  const localRef = useRef<HTMLTextAreaElement | null>(null);

  const syncHeight = useCallback(() => {
    const el = localRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.max(24, el.scrollHeight)}px`;
  }, []);

  useLayoutEffect(() => {
    syncHeight();
  }, [value, syncHeight]);

  useEffect(() => {
    const onResize = () => syncHeight();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [syncHeight]);

  return (
    <textarea
      ref={(el) => {
        localRef.current = el;
        textareaRefCallback?.(el);
      }}
      rows={1}
      value={value}
      readOnly={readOnly}
      placeholder={placeholder}
      onFocus={(e) => {
        onFocus?.();
        try {
          e.currentTarget.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        } catch {}
      }}
      onKeyDown={(e) => {
        // 严格过滤中文/日文输入法组词态回车，防止按 Enter 确认候选词误切段落
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        onKeyDown?.(e);
      }}
      onChange={(e) => {
        onChange(e.target.value);
        syncHeight();
      }}
      className={`w-full bg-transparent resize-none overflow-hidden focus:outline-none ${className}`}
    />
  );
};

// ---------------------------------------------------------------------------
// 关键词高亮辅助组件（安全 JSX 切片渲染，零 dangerouslySetInnerHTML）
// ---------------------------------------------------------------------------
function HighlightMatches({ text, query }: { text: string; query: string }) {
  const q = query.trim();
  if (!q || !text) return <>{text}</>;
  const lowerText = text.toLowerCase();
  const lowerQ = q.toLowerCase();
  const nodes: React.ReactNode[] = [];
  let cursor = 0;
  let matchIdx = lowerText.indexOf(lowerQ, cursor);
  let keyCounter = 0;

  while (matchIdx !== -1) {
    if (matchIdx > cursor) {
      nodes.push(text.slice(cursor, matchIdx));
    }
    nodes.push(
      <mark
        key={keyCounter++}
        className="bg-amber-300/80 dark:bg-amber-500/40 text-inherit rounded px-0.5 font-semibold"
      >
        {text.slice(matchIdx, matchIdx + q.length)}
      </mark>
    );
    cursor = matchIdx + q.length;
    matchIdx = lowerText.indexOf(lowerQ, cursor);
  }
  if (cursor < text.length) {
    nodes.push(text.slice(cursor));
  }
  return <>{nodes}</>;
}

function isSafeHttpUrl(url?: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

async function copyTextSafe(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {}
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

interface SpeechRecognitionResultAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  0: SpeechRecognitionResultAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

function getSpeechRecognitionConstructor(): (new () => SpeechRecognitionLike) | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

function formatReminderChip(ts: number, locale: string): string {
  try {
    return new Date(ts).toLocaleString(locale, {
      month: 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return toDateString(new Date(ts));
  }
}

function estimateMasonryCardWeight(note: UnifiedNote): number {
  let weight = 68;
  if (note.title) weight += 26;
  const previewLen = getNotePreviewText(note).length;
  const lines = Math.min(4, Math.max(1, Math.ceil(previewLen / 20)));
  weight += lines * 18;
  if (note.labels.length > 0) weight += 24;
  if (note.reminderAt !== null) weight += 20;
  if (note.sourceArticle) weight += 22;
  return weight;
}

function splitIntoBalancedColumns(items: UnifiedNote[]): {
  left: UnifiedNote[];
  right: UnifiedNote[];
} {
  const left: UnifiedNote[] = [];
  const right: UnifiedNote[] = [];
  let leftHeight = 0;
  let rightHeight = 0;
  for (const item of items) {
    const w = estimateMasonryCardWeight(item);
    if (leftHeight <= rightHeight) {
      left.push(item);
      leftHeight += w;
    } else {
      right.push(item);
      rightHeight += w;
    }
  }
  return { left, right };
}

// ---------------------------------------------------------------------------
// 双列瀑布流卡片组件（支持 12 色护眼背景 + 8px 滑动防误触多选）
// ---------------------------------------------------------------------------
interface MasonryNoteCardProps {
  note: UnifiedNote;
  searchQuery: string;
  locale: string;
  folderName?: string;
  isMultiSelect: boolean;
  isSelected: boolean;
  onOpen: (note: UnifiedNote) => void;
  onToggleSelect: (noteId: string) => void;
  onEnterMultiSelect: (note: UnifiedNote) => void;
  onLongPressMenu: (note: UnifiedNote) => void;
}

const MasonryNoteCard: React.FC<MasonryNoteCardProps> = ({
  note,
  searchQuery,
  locale,
  folderName,
  isMultiSelect,
  isSelected,
  onOpen,
  onToggleSelect,
  onEnterMultiSelect,
  onLongPressMenu,
}) => {
  const colorCfg = getNoteColorConfig(note.color);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressedRef = useRef(false);

  const clearLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  useEffect(() => () => clearLongPress(), []);

  const todoPreview = useMemo(
    () => note.blocks.filter((b) => b.type === 'todo' && b.text.trim()).slice(0, 4),
    [note.blocks]
  );
  const bodyPreview = useMemo(() => getNotePreviewText(note), [note]);

  return (
    <div
      data-no-back-swipe="true"
      onTouchStart={(e) => {
        if (e.touches.length !== 1) return;
        const touch = e.touches[0];
        if (touch.clientX <= 28) return;
        touchStartRef.current = { x: touch.clientX, y: touch.clientY };
        longPressedRef.current = false;
        clearLongPress();
        longPressTimerRef.current = window.setTimeout(() => {
          longPressedRef.current = true;
          triggerHaptic('selection');
          onEnterMultiSelect(note);
        }, 480);
      }}
      onTouchMove={(e) => {
        if (!touchStartRef.current || e.touches.length !== 1) return;
        const touch = e.touches[0];
        const dx = touch.clientX - touchStartRef.current.x;
        const dy = touch.clientY - touchStartRef.current.y;
        // 位移超过 8px 立即取消长按计时器，避免上下滑动误触多选
        if (Math.hypot(dx, dy) > 8) {
          clearLongPress();
        }
      }}
      onTouchEnd={() => {
        clearLongPress();
        touchStartRef.current = null;
      }}
      onTouchCancel={() => {
        clearLongPress();
        touchStartRef.current = null;
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        onLongPressMenu(note);
      }}
      onClick={() => {
        if (longPressedRef.current) {
          longPressedRef.current = false;
          return;
        }
        if (isMultiSelect) {
          onToggleSelect(note.id);
        } else {
          onOpen(note);
        }
      }}
      className={`rounded-2xl border p-3.5 space-y-2 cursor-pointer select-none transition-transform active:scale-[0.985] shadow-2xs ${
        colorCfg.cardBgClass
      } ${
        isSelected
          ? 'border-amber-500 ring-2 ring-amber-500'
          : colorCfg.cardBorderClass
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <h4 className="text-[14.5px] font-bold text-neutral-900 dark:text-neutral-50 leading-snug line-clamp-2 min-w-0 flex-1">
          <HighlightMatches text={note.title || '无标题备忘录'} query={searchQuery} />
        </h4>
        {isMultiSelect ? (
          <span
            className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 border ${
              isSelected
                ? 'bg-amber-500 border-amber-500 text-neutral-950'
                : 'border-neutral-400/70 bg-white/70 dark:bg-black/30'
            }`}
          >
            {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
          </span>
        ) : (
          <div className="flex items-center gap-1 shrink-0">
            {note.pinned && <Pin className="w-3.5 h-3.5 text-amber-500" />}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onLongPressMenu(note);
              }}
              aria-label="更多操作"
              className="w-7 h-7 -mr-1 -mt-1 rounded-lg text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 flex items-center justify-center cursor-pointer"
            >
              <MoreHorizontal className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {todoPreview.length > 0 ? (
        <div className="space-y-1">
          {todoPreview.map((blk) => (
            <div
              key={blk.id}
              className={`flex items-center gap-1.5 text-xs ${
                blk.checked
                  ? 'line-through text-neutral-400 dark:text-neutral-500'
                  : 'text-neutral-700 dark:text-neutral-200'
              }`}
            >
              <span
                className={`w-3.5 h-3.5 rounded-full border flex items-center justify-center shrink-0 ${
                  blk.checked
                    ? 'bg-amber-500 border-amber-500 text-white'
                    : 'border-neutral-400 dark:border-neutral-500'
                }`}
              >
                {blk.checked && <Check className="w-2.5 h-2.5 stroke-[3]" />}
              </span>
              <span className="truncate">
                <HighlightMatches text={blk.text} query={searchQuery} />
              </span>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed line-clamp-4">
          <HighlightMatches text={bodyPreview || '暂无附加内容'} query={searchQuery} />
        </p>
      )}

      {note.reminderAt !== null && (
        <div className="flex items-center gap-1 text-[11px] font-semibold text-amber-700 dark:text-amber-300 tabular-nums">
          <BellRing className="w-3 h-3 shrink-0" />
          <span className="truncate">{formatReminderChip(note.reminderAt, locale)}</span>
        </div>
      )}

      {(note.labels.length > 0 || note.sourceArticle || folderName) && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-neutral-500 dark:text-neutral-400 pt-0.5">
          {note.labels.slice(0, 3).map((lb) => (
            <span key={lb} className="font-medium text-neutral-600 dark:text-neutral-300">
              #{lb}
            </span>
          ))}
          {note.sourceArticle && (
            <span className="text-amber-700 dark:text-amber-300 truncate">
              《{note.sourceArticle.sourceName}》
            </span>
          )}
          {folderName && <span className="truncate">{folderName}</span>}
        </div>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------
// 列表行组件（支持左滑露出置顶/移动/删除 + 长按 480ms 进入多选模式 + 8px 滑动取消）
// ---------------------------------------------------------------------------
interface SwipeableNoteRowProps {
  note: UnifiedNote;
  searchQuery: string;
  locale: string;
  folderName?: string;
  isTrashView: boolean;
  isMultiSelect: boolean;
  isSelected: boolean;
  onOpen: (note: UnifiedNote) => void;
  onToggleSelect: (noteId: string) => void;
  onEnterMultiSelect: (note: UnifiedNote) => void;
  onTogglePin: (note: UnifiedNote) => void;
  onMoveRequest: (note: UnifiedNote) => void;
  onDeleteOrTrash: (note: UnifiedNote) => void;
  onRestore?: (note: UnifiedNote) => void;
  onLongPressMenu: (note: UnifiedNote) => void;
}

const SwipeableNoteRow: React.FC<SwipeableNoteRowProps> = ({
  note,
  searchQuery,
  locale,
  folderName,
  isTrashView,
  isMultiSelect,
  isSelected,
  onOpen,
  onToggleSelect,
  onEnterMultiSelect,
  onTogglePin,
  onMoveRequest,
  onDeleteOrTrash,
  onRestore,
  onLongPressMenu,
}) => {
  const colorCfg = getNoteColorConfig(note.color);
  const [offsetX, setOffsetX] = useState(0);
  const startRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const swipingRef = useRef(false);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressedRef = useRef(false);

  const clearLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  useEffect(() => () => clearLongPress(), []);

  const preview = useMemo(() => getNotePreviewText(note), [note]);
  const displayDate = useMemo(() => {
    try {
      return new Date(note.updatedAt).toLocaleDateString(locale, {
        month: 'numeric',
        day: 'numeric',
      });
    } catch {
      return note.linkedDate;
    }
  }, [note.updatedAt, note.linkedDate, locale]);

  const actionsWidth = isTrashView ? 128 : 168;

  return (
    <div
      data-no-back-swipe="true"
      className="relative overflow-hidden select-none"
    >
      {/* 左滑露出的快捷操作底栏 */}
      <div
        style={{ width: `${actionsWidth}px` }}
        className="absolute inset-y-0 right-0 flex items-stretch text-[11px] font-bold text-white"
      >
        {isTrashView ? (
          <>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setOffsetX(0);
                onRestore?.(note);
              }}
              className="flex-1 bg-amber-500 flex flex-col items-center justify-center gap-0.5 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>恢复</span>
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setOffsetX(0);
                onDeleteOrTrash(note);
              }}
              className="flex-1 bg-rose-500 flex flex-col items-center justify-center gap-0.5 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>删除</span>
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setOffsetX(0);
                onTogglePin(note);
              }}
              className="flex-1 bg-amber-500 flex flex-col items-center justify-center gap-0.5 cursor-pointer"
            >
              <Pin className="w-3.5 h-3.5" />
              <span>{note.pinned ? '取消' : '置顶'}</span>
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setOffsetX(0);
                onMoveRequest(note);
              }}
              className="flex-1 bg-sky-500 flex flex-col items-center justify-center gap-0.5 cursor-pointer"
            >
              <FolderInput className="w-3.5 h-3.5" />
              <span>移动</span>
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setOffsetX(0);
                onDeleteOrTrash(note);
              }}
              className="flex-1 bg-rose-500 flex flex-col items-center justify-center gap-0.5 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>删除</span>
            </button>
          </>
        )}
      </div>

      {/* 前景主体卡片行 */}
      <div
        style={{
          transform: `translate3d(${offsetX}px, 0, 0)`,
          transition: swipingRef.current ? 'none' : 'transform 200ms cubic-bezier(0.16, 1, 0.3, 1)',
        }}
        onTouchStart={(e) => {
          if (e.touches.length !== 1 || isMultiSelect) return;
          const touch = e.touches[0];
          // 屏幕最左边缘 28px 留给系统返回手势
          if (touch.clientX <= 28) return;
          startRef.current = { x: touch.clientX, y: touch.clientY, time: Date.now() };
          swipingRef.current = false;
          longPressedRef.current = false;
          clearLongPress();
          longPressTimerRef.current = window.setTimeout(() => {
            longPressedRef.current = true;
            triggerHaptic('selection');
            onEnterMultiSelect(note);
          }, 480);
        }}
        onTouchMove={(e) => {
          if (!startRef.current || e.touches.length !== 1) return;
          const touch = e.touches[0];
          const dx = touch.clientX - startRef.current.x;
          const dy = touch.clientY - startRef.current.y;
          if (Math.hypot(dx, dy) > 8) {
            clearLongPress();
          }
          if (isMultiSelect) return;
          if (!swipingRef.current) {
            if (Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.2) {
              swipingRef.current = true;
            } else {
              return;
            }
          }
          if (dx < 0) {
            setOffsetX(Math.max(-actionsWidth, dx));
          } else {
            setOffsetX(0);
          }
        }}
        onTouchEnd={() => {
          clearLongPress();
          if (swipingRef.current) {
            setOffsetX((prev) => (prev < -actionsWidth * 0.4 ? -actionsWidth : 0));
          }
          startRef.current = null;
          window.setTimeout(() => {
            swipingRef.current = false;
          }, 40);
        }}
        onTouchCancel={() => {
          clearLongPress();
          swipingRef.current = false;
          setOffsetX(0);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          onLongPressMenu(note);
        }}
        onClick={() => {
          if (longPressedRef.current || swipingRef.current) {
            longPressedRef.current = false;
            return;
          }
          if (isMultiSelect) {
            onToggleSelect(note.id);
            return;
          }
          if (offsetX !== 0) {
            setOffsetX(0);
            return;
          }
          onOpen(note);
        }}
        className={`relative z-10 px-4 py-3 flex items-start justify-between gap-2.5 cursor-pointer transition-colors ${
          colorCfg.cardBgClass
        } ${isSelected ? 'ring-2 ring-inset ring-amber-500' : ''}`}
      >
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-center gap-1.5 min-w-0">
            {note.pinned && <Pin className="w-3.5 h-3.5 text-amber-500 shrink-0" />}
            <h4 className="text-[15px] font-bold text-neutral-900 dark:text-neutral-50 truncate">
              <HighlightMatches text={note.title || '无标题备忘录'} query={searchQuery} />
            </h4>
          </div>

          <div className="flex items-center gap-2 text-xs text-neutral-500 dark:text-neutral-400 leading-snug">
            <span className="shrink-0 tabular-nums font-medium text-neutral-600 dark:text-neutral-300">
              {displayDate}
            </span>
            <span className="truncate">
              <HighlightMatches
                text={preview || '暂无附加内容'}
                query={searchQuery}
              />
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-neutral-500 dark:text-neutral-400 tabular-nums">
            {folderName && (
              <span className="inline-flex items-center gap-1 truncate">
                <Folder className="w-3 h-3 text-amber-500 shrink-0" />
                <span className="truncate">{folderName}</span>
              </span>
            )}
            {note.linkedDate && (
              <span className="inline-flex items-center gap-1 shrink-0">
                <CalendarDays className="w-3 h-3 shrink-0" />
                <span>{note.linkedDate}</span>
              </span>
            )}
            {note.reminderAt !== null && (
              <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-300 font-semibold shrink-0">
                <BellRing className="w-3 h-3 shrink-0" />
                <span>{formatReminderChip(note.reminderAt, locale)}</span>
              </span>
            )}
            {note.labels.slice(0, 3).map((lb) => (
              <span key={lb} className="text-neutral-600 dark:text-neutral-300 font-medium">
                #{lb}
              </span>
            ))}
            {note.sourceArticle && (
              <span className="truncate text-amber-600 dark:text-amber-400">
                摘自《{note.sourceArticle.sourceName}》
              </span>
            )}
          </div>
        </div>

        {isMultiSelect ? (
          <span
            className={`mt-1 w-5 h-5 rounded-full flex items-center justify-center shrink-0 border ${
              isSelected
                ? 'bg-amber-500 border-amber-500 text-neutral-950'
                : 'border-neutral-400/70 bg-white/80 dark:bg-black/30'
            }`}
          >
            {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
          </span>
        ) : (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onLongPressMenu(note);
            }}
            aria-label="更多操作"
            className="min-w-[36px] min-h-[36px] -mr-1.5 rounded-lg text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 hover:bg-neutral-100/70 dark:hover:bg-white/10 flex items-center justify-center shrink-0 cursor-pointer"
          >
            <MoreHorizontal className="w-4 h-4" />
          </button>
        )}
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// 主工作区：严格三层条件渲染（文件夹 -> 笔记列表 -> 沉浸式编辑）
// ---------------------------------------------------------------------------
export const AppleNotesWorkspace: React.FC<AppleNotesWorkspaceProps> = ({
  settings,
  onClose,
  onAddScheduleEvent,
  headerTitle = '备忘录',
  initialIntent = null,
  onOpenArticle,
}) => {
  const isRtl = isRtlLanguage(settings.language);
  const locale = getLocaleCode(settings.language);
  const hapticsEnabled = settings.enableHaptics !== false;

  const [folders, setFolders] = useState<UnifiedNoteFolder[]>([]);
  const [notes, setNotes] = useState<UnifiedNote[]>([]);
  const [loaded, setLoaded] = useState(false);

  // 三层导航视图状态：folders -> list -> editor（严格条件渲染卸载非当前子页）
  const [activePane, setActivePane] = useState<'folders' | 'list' | 'editor'>('folders');
  const [selectedFolderId, setSelectedFolderId] = useState<string>(SYSTEM_FOLDER_IDS.ALL);
  const [activeNoteId, setActiveNoteId] = useState<string | null>(null);
  const [activeBlockId, setActiveBlockId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedLabelFilter, setSelectedLabelFilter] = useState<string | null>(null);
  const [viewLayoutMode, setViewLayoutMode] = useState<'list' | 'masonry'>(() => {
    try {
      return window.localStorage.getItem('notes_view_layout_v1') === 'masonry'
        ? 'masonry'
        : 'list';
    } catch {
      return 'list';
    }
  });
  const [selectedNoteIds, setSelectedNoteIds] = useState<Set<string>>(new Set());
  const [showCompletedTodos, setShowCompletedTodos] = useState(true);

  // Popovers & Modals (全部条件渲染，关闭即卸载)
  const [showFolderModal, setShowFolderModal] = useState<{
    mode: 'create' | 'rename';
    folderId?: string;
    initialName?: string;
  } | null>(null);
  const [folderNameDraft, setFolderNameDraft] = useState('');

  const [showBackupModal, setShowBackupModal] = useState(false);
  const [backupJsonPreview, setBackupJsonPreview] = useState('');
  const [restoreJsonInput, setRestoreJsonInput] = useState('');
  const [backupBusy, setBackupBusy] = useState(false);

  const [contextMenuNote, setContextMenuNote] = useState<UnifiedNote | null>(null);
  const [moveTargetNote, setMoveTargetNote] = useState<UnifiedNote | null>(null);
  const [showEditorMoreMenu, setShowEditorMoreMenu] = useState(false);
  const [showDatePickerModal, setShowDatePickerModal] = useState(false);
  const [colorPickerTarget, setColorPickerTarget] = useState<
    { mode: 'single'; noteId: string } | { mode: 'batch' } | null
  >(null);
  const [labelPickerTarget, setLabelPickerTarget] = useState<
    { mode: 'single'; noteId: string } | { mode: 'batch' } | null
  >(null);
  const [newLabelDraft, setNewLabelDraft] = useState('');
  const [reminderModalNoteId, setReminderModalNoteId] = useState<string | null>(null);
  const [reminderDateDraft, setReminderDateDraft] = useState(() => toDateString(new Date()));
  const [reminderTimeDraft, setReminderTimeDraft] = useState('09:00');
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [copiedMdFlag, setCopiedMdFlag] = useState(false);

  // Web Speech API 语音速记状态
  const speechSupported = useMemo(() => Boolean(getSpeechRecognitionConstructor()), []);
  const [isDictating, setIsDictating] = useState(false);
  const [interimDictationText, setInterimDictationText] = useState('');
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);

  // VisualViewport 软键盘适配高度
  const [viewportStyleHeight, setViewportStyleHeight] = useState<number | null>(null);

  // Refs for anti-loss debounced save & immediate flush
  const notesRef = useRef<UnifiedNote[]>(notes);
  notesRef.current = notes;
  const activeNoteIdRef = useRef<string | null>(activeNoteId);
  activeNoteIdRef.current = activeNoteId;
  const dirtyNoteIdsRef = useRef<Set<string>>(new Set());
  const saveDebounceTimerRef = useRef<number | null>(null);
  const blockTextareaRefs = useRef<Map<string, HTMLTextAreaElement>>(new Map());
  const handledIntentSeqRef = useRef<number>(-1);
  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem('notes_view_layout_v1', viewLayoutMode);
    } catch {}
  }, [viewLayoutMode]);

  const stopDictation = useCallback((abortMic = true) => {
    const rec = recognitionRef.current;
    recognitionRef.current = null;
    if (rec) {
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try {
        if (abortMic) rec.abort();
        else rec.stop();
      } catch {}
    }
    setIsDictating(false);
    setInterimDictationText('');
  }, []);

  const flashToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMsg(null);
      toastTimerRef.current = null;
    }, 2200);
  }, []);

  const refreshFromIdb = useCallback(async () => {
    const [fList, nList] = await Promise.all([loadAllFoldersIdb(), loadAllNotesIdb()]);
    setFolders(fList);
    setNotes(nList);
    setLoaded(true);
  }, []);

  useEffect(() => {
    void refreshFromIdb();
    const onNotesUpdated = () => {
      void refreshFromIdb();
    };
    window.addEventListener('notes-updated', onNotesUpdated);
    return () => {
      window.removeEventListener('notes-updated', onNotesUpdated);
    };
  }, [refreshFromIdb]);

  // visualViewport 监听：软键盘弹出时压缩编辑区高度，保持底部快捷工具栏紧贴键盘上方
  useEffect(() => {
    if (activePane !== 'editor' || typeof window === 'undefined' || !window.visualViewport) {
      setViewportStyleHeight(null);
      return;
    }
    const vv = window.visualViewport;
    const syncVv = () => {
      // 仅在可视高度明显缩小时接管（避免桌面端多余重算）
      if (vv.height < window.innerHeight - 80) {
        setViewportStyleHeight(Math.max(240, Math.round(vv.height)));
      } else {
        setViewportStyleHeight(null);
      }
    };
    syncVv();
    vv.addEventListener('resize', syncVv);
    vv.addEventListener('scroll', syncVv);
    return () => {
      vv.removeEventListener('resize', syncVv);
      vv.removeEventListener('scroll', syncVv);
      setViewportStyleHeight(null);
    };
  }, [activePane]);

  // 强制立即落盘脏笔记 + 自动清理空草稿
  const flushAndCleanupNote = useCallback(async (targetNoteId?: string | null) => {
    if (saveDebounceTimerRef.current !== null) {
      window.clearTimeout(saveDebounceTimerRef.current);
      saveDebounceTimerRef.current = null;
    }
    const idsToCheck = new Set<string>(dirtyNoteIdsRef.current);
    if (targetNoteId) idsToCheck.add(targetNoteId);

    for (const id of idsToCheck) {
      dirtyNoteIdsRef.current.delete(id);
      const target = notesRef.current.find((n) => n.id === id);
      if (!target) continue;
      if (isNoteEffectivelyEmpty(target)) {
        // 空草稿自动物理清理，绝不留垃圾条目
        setNotes((prev) => prev.filter((n) => n.id !== id));
        await deleteNotePhysicallyIdb(id);
      } else {
        await saveNoteIdb(target);
      }
    }
  }, []);

  // 切后台瞬间立即强制落盘并释放麦克风
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        stopDictation(true);
        // 切后台只做立即持久化，不删当前正在编辑的空草稿（以防切出去复制粘贴回来时丢失）
        if (saveDebounceTimerRef.current !== null) {
          window.clearTimeout(saveDebounceTimerRef.current);
          saveDebounceTimerRef.current = null;
        }
        const ids = Array.from(dirtyNoteIdsRef.current);
        for (const id of ids) {
          dirtyNoteIdsRef.current.delete(id);
          const target = notesRef.current.find((n) => n.id === id);
          if (target && !isNoteEffectivelyEmpty(target)) {
            void saveNoteIdb(target);
          }
        }
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [stopDictation]);

  // 组件卸载时立即强制落盘、清理空草稿并调用 recognition.abort() 释放麦克风
  useEffect(() => {
    return () => {
      const rec = recognitionRef.current;
      recognitionRef.current = null;
      if (rec) {
        rec.onresult = null;
        rec.onerror = null;
        rec.onend = null;
        try {
          rec.abort();
        } catch {}
      }
      if (saveDebounceTimerRef.current !== null) {
        window.clearTimeout(saveDebounceTimerRef.current);
        saveDebounceTimerRef.current = null;
      }
      const ids = new Set<string>(dirtyNoteIdsRef.current);
      if (activeNoteIdRef.current) ids.add(activeNoteIdRef.current);
      for (const id of ids) {
        const target = notesRef.current.find((n) => n.id === id);
        if (!target) continue;
        if (isNoteEffectivelyEmpty(target)) {
          void deleteNotePhysicallyIdb(id);
        } else {
          void saveNoteIdb(target);
        }
      }
    };
  }, []);

  const scheduleDebouncedSave = useCallback((noteId: string) => {
    dirtyNoteIdsRef.current.add(noteId);
    if (saveDebounceTimerRef.current !== null) {
      window.clearTimeout(saveDebounceTimerRef.current);
    }
    saveDebounceTimerRef.current = window.setTimeout(() => {
      saveDebounceTimerRef.current = null;
      const dirty = Array.from(dirtyNoteIdsRef.current);
      dirtyNoteIdsRef.current.clear();
      for (const id of dirty) {
        const target = notesRef.current.find((n) => n.id === id);
        if (target && !isNoteEffectivelyEmpty(target)) {
          void saveNoteIdb(target);
        }
      }
    }, 400);
  }, []);

  // 响应外部跳转意图（日历日期新建 / 点击某日笔记 / 文章阅读器摘录一键跳转编辑）
  useEffect(() => {
    if (!loaded || !initialIntent) return;
    if (handledIntentSeqRef.current === initialIntent.seq) return;

    if (initialIntent.type === 'create') {
      handledIntentSeqRef.current = initialIntent.seq;
      const targetFolder =
        initialIntent.folderId &&
        initialIntent.folderId !== SYSTEM_FOLDER_IDS.ALL &&
        initialIntent.folderId !== SYSTEM_FOLDER_IDS.TRASH
          ? initialIntent.folderId
          : SYSTEM_FOLDER_IDS.DAILY;
      const blank = createBlankUnifiedNote({
        folderId: targetFolder,
        linkedDate: initialIntent.linkedDate || toDateString(new Date()),
      });
      setNotes((prev) => [blank, ...prev]);
      dirtyNoteIdsRef.current.add(blank.id);
      setSelectedFolderId(targetFolder);
      setActiveNoteId(blank.id);
      setActiveBlockId(blank.blocks[0]?.id || null);
      setActivePane('editor');
    } else if (initialIntent.type === 'edit' && initialIntent.noteId) {
      const targetId = initialIntent.noteId;
      const seq = initialIntent.seq;
      const found = notes.find((n) => n.id === targetId);
      if (found) {
        handledIntentSeqRef.current = seq;
        setSelectedFolderId(found.folderId);
        setActiveNoteId(found.id);
        setActiveBlockId(found.blocks[0]?.id || null);
        setActivePane('editor');
      } else {
        handledIntentSeqRef.current = seq;
        void getNoteByIdIdb(targetId).then((dbNote) => {
          if (!dbNote) return;
          setNotes((prev) => {
            const exists = prev.some((n) => n.id === dbNote.id);
            return exists ? prev.map((n) => (n.id === dbNote.id ? dbNote : n)) : [dbNote, ...prev];
          });
          setSelectedFolderId(dbNote.folderId);
          setActiveNoteId(dbNote.id);
          setActiveBlockId(dbNote.blocks[0]?.id || null);
          setActivePane('editor');
        });
      }
    } else if (initialIntent.type === 'list' && initialIntent.folderId) {
      handledIntentSeqRef.current = initialIntent.seq;
      setSelectedFolderId(initialIntent.folderId);
      setActivePane('list');
    }
  }, [loaded, initialIntent, notes]);

  // 聚焦指定 Block 并滚动到可视区域
  const focusBlockById = useCallback((blockId: string) => {
    setActiveBlockId(blockId);
    window.requestAnimationFrame(() => {
      window.setTimeout(() => {
        const el = blockTextareaRefs.current.get(blockId);
        if (el) {
          el.focus();
          const len = el.value.length;
          try {
            el.setSelectionRange(len, len);
          } catch {}
          try {
            el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
          } catch {}
        }
      }, 15);
    });
  }, []);

  const folderNameMap = useMemo(() => {
    const map = new Map<string, string>();
    folders.forEach((f) => map.set(f.id, f.name));
    map.set(SMART_ARCHIVE_FOLDER_ID, '已归档');
    return map;
  }, [folders]);

  const folderCounts = useMemo(() => {
    const counts: Record<string, number> = {
      [SYSTEM_FOLDER_IDS.ALL]: 0,
      [SYSTEM_FOLDER_IDS.DAILY]: 0,
      [SYSTEM_FOLDER_IDS.EXCERPTS]: 0,
      [SYSTEM_FOLDER_IDS.TRASH]: 0,
      [SMART_ARCHIVE_FOLDER_ID]: 0,
    };
    for (const n of notes) {
      if (n.folderId === SYSTEM_FOLDER_IDS.TRASH) {
        counts[SYSTEM_FOLDER_IDS.TRASH] = (counts[SYSTEM_FOLDER_IDS.TRASH] || 0) + 1;
      } else if (n.archived) {
        counts[SMART_ARCHIVE_FOLDER_ID] += 1;
      } else {
        counts[SYSTEM_FOLDER_IDS.ALL] += 1;
        counts[n.folderId] = (counts[n.folderId] || 0) + 1;
      }
    }
    return counts;
  }, [notes]);

  const activeNote = useMemo(
    () => notes.find((n) => n.id === activeNoteId) || null,
    [notes, activeNoteId]
  );

  // 当前文件夹基池（严格收口：常规文件夹必须 !note.archived && folderId !== 'trash'；已归档专门展示 archived && folderId !== 'trash'）
  const folderBaseNotes = useMemo(() => {
    return notes.filter((n) => {
      if (selectedFolderId === SYSTEM_FOLDER_IDS.TRASH) {
        return n.folderId === SYSTEM_FOLDER_IDS.TRASH;
      }
      if (selectedFolderId === SMART_ARCHIVE_FOLDER_ID) {
        return Boolean(n.archived) && n.folderId !== SYSTEM_FOLDER_IDS.TRASH;
      }
      if (selectedFolderId === SYSTEM_FOLDER_IDS.ALL) {
        return !n.archived && n.folderId !== SYSTEM_FOLDER_IDS.TRASH;
      }
      return n.folderId === selectedFolderId && !n.archived;
    });
  }, [notes, selectedFolderId]);

  // 跨所有有效笔记汇总可用标签（用于标签选择器与列表过滤栏）
  const allAvailableLabels = useMemo(() => {
    const freq = new Map<string, number>();
    for (const n of notes) {
      if (n.folderId === SYSTEM_FOLDER_IDS.TRASH) continue;
      for (const lb of n.labels) {
        freq.set(lb, (freq.get(lb) || 0) + 1);
      }
    }
    return Array.from(freq.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([lb]) => lb);
  }, [notes]);

  const folderLabels = useMemo(() => {
    const set = new Set<string>();
    for (const n of folderBaseNotes) {
      for (const lb of n.labels) set.add(lb);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [folderBaseNotes]);

  const filteredNotes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = folderBaseNotes.filter((n) => {
      if (selectedLabelFilter && !n.labels.includes(selectedLabelFilter)) {
        return false;
      }
      if (q) {
        const haystack = [
          n.title,
          n.linkedDate,
          n.labels.join(' '),
          n.sourceArticle?.title || '',
          n.sourceArticle?.sourceName || '',
          ...n.blocks.map((b) => b.text),
        ]
          .join('\n')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });

    return list.sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return b.updatedAt - a.updatedAt;
    });
  }, [folderBaseNotes, selectedLabelFilter, searchQuery]);

  const pinnedNotes = useMemo(
    () =>
      filteredNotes.filter(
        (n) => n.pinned && !n.archived && n.folderId !== SYSTEM_FOLDER_IDS.TRASH
      ),
    [filteredNotes]
  );

  const regularNotes = useMemo(
    () =>
      filteredNotes.filter(
        (n) => !n.pinned || n.archived || n.folderId === SYSTEM_FOLDER_IDS.TRASH
      ),
    [filteredNotes]
  );

  const pinnedColumns = useMemo(() => splitIntoBalancedColumns(pinnedNotes), [pinnedNotes]);
  const regularColumns = useMemo(() => splitIntoBalancedColumns(regularNotes), [regularNotes]);

  const mutateNote = useCallback(
    (noteId: string, updater: (prev: UnifiedNote) => UnifiedNote, immediate = false) => {
      let updatedNote: UnifiedNote | null = null;
      setNotes((prev) =>
        prev.map((n) => {
          if (n.id !== noteId) return n;
          const next = updater(n);
          const synced: UnifiedNote = {
            ...next,
            title: deriveNoteTitle(next.blocks),
            updatedAt: Date.now(),
          };
          updatedNote = synced;
          return synced;
        })
      );
      if (immediate) {
        window.setTimeout(() => {
          const latest = updatedNote || notesRef.current.find((n) => n.id === noteId);
          if (latest && !isNoteEffectivelyEmpty(latest)) {
            dirtyNoteIdsRef.current.delete(noteId);
            void saveNoteIdb(latest);
          }
        }, 0);
      } else {
        scheduleDebouncedSave(noteId);
      }
    },
    [scheduleDebouncedSave]
  );

  const handleOpenNote = useCallback(
    async (note: UnifiedNote) => {
      stopDictation(true);
      if (activeNoteIdRef.current && activeNoteIdRef.current !== note.id) {
        await flushAndCleanupNote(activeNoteIdRef.current);
      }
      setActiveNoteId(note.id);
      setActiveBlockId(note.blocks[0]?.id || null);
      setShowEditorMoreMenu(false);
      setActivePane('editor');
    },
    [flushAndCleanupNote, stopDictation]
  );

  const handleCreateNote = useCallback(
    async (targetFolderOverride?: string) => {
      triggerHaptic('create', hapticsEnabled);
      stopDictation(true);
      if (activeNoteIdRef.current) {
        await flushAndCleanupNote(activeNoteIdRef.current);
      }
      const targetFolder =
        targetFolderOverride ||
        (selectedFolderId !== SYSTEM_FOLDER_IDS.ALL &&
        selectedFolderId !== SYSTEM_FOLDER_IDS.TRASH &&
        selectedFolderId !== SMART_ARCHIVE_FOLDER_ID
          ? selectedFolderId
          : SYSTEM_FOLDER_IDS.DAILY);
      const blank = createBlankUnifiedNote({ folderId: targetFolder });
      setNotes((prev) => [blank, ...prev]);
      dirtyNoteIdsRef.current.add(blank.id);
      setSelectedFolderId(targetFolder);
      setActiveNoteId(blank.id);
      setActiveBlockId(blank.blocks[0].id);
      setShowEditorMoreMenu(false);
      setActivePane('editor');
      focusBlockById(blank.blocks[0].id);
    },
    [flushAndCleanupNote, selectedFolderId, hapticsEnabled, focusBlockById, stopDictation]
  );

  const handleExitEditorToList = useCallback(async () => {
    stopDictation(true);
    setShowEditorMoreMenu(false);
    setShowDatePickerModal(false);
    setColorPickerTarget(null);
    setLabelPickerTarget(null);
    setReminderModalNoteId(null);
    await flushAndCleanupNote(activeNoteIdRef.current);
    setActiveNoteId(null);
    setActiveBlockId(null);
    setActivePane('list');
  }, [flushAndCleanupNote, stopDictation]);

  const handleBackToFolders = useCallback(() => {
    stopDictation(true);
    setSelectedNoteIds(new Set());
    setSelectedLabelFilter(null);
    setContextMenuNote(null);
    setMoveTargetNote(null);
    setSearchQuery('');
    setActivePane('folders');
  }, [stopDictation]);

  const handleCloseWorkspace = useCallback(async () => {
    stopDictation(true);
    await flushAndCleanupNote(activeNoteIdRef.current);
    onClose?.();
  }, [flushAndCleanupNote, onClose, stopDictation]);

  const isMultiSelectActive = activePane === 'list' && selectedNoteIds.size > 0;

  const exitMultiSelect = useCallback(() => {
    setSelectedNoteIds(new Set());
  }, []);

  const enterMultiSelectWithNote = useCallback((note: UnifiedNote) => {
    setSelectedNoteIds(new Set([note.id]));
  }, []);

  const toggleNoteSelection = useCallback((noteId: string) => {
    setSelectedNoteIds((prev) => {
      const next = new Set(prev);
      if (next.has(noteId)) next.delete(noteId);
      else next.add(noteId);
      return next;
    });
  }, []);

  // 原生返回栈精准分级注册（子浮层 > 编辑页 > 列表多选模式 > 列表页）
  const hasInnerOverlay = Boolean(
    showBackupModal ||
      showFolderModal ||
      contextMenuNote ||
      moveTargetNote ||
      showDatePickerModal ||
      showEditorMoreMenu ||
      colorPickerTarget ||
      labelPickerTarget ||
      reminderModalNoteId
  );

  useSystemBackLayer(
    hasInnerOverlay,
    () => {
      setShowBackupModal(false);
      setShowFolderModal(null);
      setContextMenuNote(null);
      setMoveTargetNote(null);
      setShowDatePickerModal(false);
      setShowEditorMoreMenu(false);
      setColorPickerTarget(null);
      setLabelPickerTarget(null);
      setReminderModalNoteId(null);
    },
    BACK_PRIORITY.INNER_OVERLAY,
    'notes-inner-overlay'
  );

  useSystemBackLayer(
    activePane === 'editor',
    () => {
      void handleExitEditorToList();
    },
    BACK_PRIORITY.NESTED_MODAL + 5,
    'notes-editor-pane'
  );

  useSystemBackLayer(
    isMultiSelectActive,
    exitMultiSelect,
    BACK_PRIORITY.NESTED_MODAL + 2,
    'notes-list-multiselect'
  );

  useSystemBackLayer(
    activePane === 'list',
    handleBackToFolders,
    BACK_PRIORITY.NESTED_MODAL,
    'notes-list-pane'
  );

  const handleTogglePin = useCallback(
    async (note: UnifiedNote) => {
      triggerHaptic('selection', hapticsEnabled);
      const nextPinned = !note.pinned;
      mutateNote(note.id, (prev) => ({ ...prev, pinned: nextPinned }), true);
      flashToast(nextPinned ? '已置顶备忘录' : '已取消置顶');
    },
    [mutateNote, hapticsEnabled, flashToast]
  );

  const handleToggleArchive = useCallback(
    async (note: UnifiedNote) => {
      triggerHaptic('selection', hapticsEnabled);
      const nextArchived = !note.archived;
      const updated = await saveNoteIdb({
        ...note,
        archived: nextArchived,
        pinned: nextArchived ? false : note.pinned,
        updatedAt: Date.now(),
      });
      setNotes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
      if (activeNoteId === note.id) {
        setActiveNoteId(null);
        setActivePane('list');
      }
      flashToast(nextArchived ? '已归档备忘录' : '已取消归档并恢复至原列表');
    },
    [activeNoteId, hapticsEnabled, flashToast]
  );

  const handleMoveToFolder = useCallback(
    async (note: UnifiedNote, targetFolderId: string) => {
      const updated = await saveNoteIdb({
        ...note,
        folderId: targetFolderId,
        archived: false,
        deletedAt: undefined,
        prevFolderId: undefined,
        updatedAt: Date.now(),
      });
      setNotes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
      flashToast(`已移动至「${folderNameMap.get(targetFolderId) || '文件夹'}」`);
    },
    [folderNameMap, flashToast]
  );

  const handleDeleteOrTrashNote = useCallback(
    async (note: UnifiedNote) => {
      triggerHaptic('selection', hapticsEnabled);
      if (note.folderId === SYSTEM_FOLDER_IDS.TRASH) {
        await deleteNotePhysicallyIdb(note.id);
        setNotes((prev) => prev.filter((n) => n.id !== note.id));
        if (activeNoteId === note.id) {
          setActiveNoteId(null);
          setActivePane('list');
        }
        flashToast('已彻底删除');
      } else {
        const trashed = await moveNoteToTrashIdb(note);
        setNotes((prev) => prev.map((n) => (n.id === trashed.id ? trashed : n)));
        if (activeNoteId === note.id) {
          setActiveNoteId(null);
          setActivePane('list');
        }
        flashToast('已移入最近删除（保留30天）');
      }
    },
    [activeNoteId, hapticsEnabled, flashToast]
  );

  const handleRestoreNote = useCallback(
    async (note: UnifiedNote) => {
      const restored = await restoreNoteFromTrashIdb(note);
      setNotes((prev) => prev.map((n) => (n.id === restored.id ? restored : n)));
      flashToast(`已恢复至「${folderNameMap.get(restored.folderId) || '日常随笔'}」`);
    },
    [folderNameMap, flashToast]
  );

  // 多选批量操作
  const selectedNotesList = useMemo(
    () => notes.filter((n) => selectedNoteIds.has(n.id)),
    [notes, selectedNoteIds]
  );

  const handleBatchApplyColor = useCallback(
    async (color: NoteColorId) => {
      if (selectedNotesList.length === 0) return;
      const now = Date.now();
      const updated = selectedNotesList.map((n) => ({
        ...n,
        color,
        updatedAt: now,
      }));
      await saveNotesBatchIdb(updated);
      const map = new Map(updated.map((n) => [n.id, n]));
      setNotes((prev) => prev.map((n) => map.get(n.id) || n));
      setColorPickerTarget(null);
      setSelectedNoteIds(new Set());
      flashToast(`已为 ${updated.length} 条备忘录更换色卡`);
    },
    [selectedNotesList, flashToast]
  );

  const handleBatchToggleLabel = useCallback(
    async (label: string) => {
      const clean = label.trim().slice(0, 24);
      if (!clean || selectedNotesList.length === 0) return;
      const allHave = selectedNotesList.every((n) => n.labels.includes(clean));
      const now = Date.now();
      const updated = selectedNotesList.map((n) => ({
        ...n,
        labels: allHave
          ? n.labels.filter((l) => l !== clean)
          : Array.from(new Set([...n.labels, clean])),
        updatedAt: now,
      }));
      await saveNotesBatchIdb(updated);
      const map = new Map(updated.map((n) => [n.id, n]));
      setNotes((prev) => prev.map((n) => map.get(n.id) || n));
      flashToast(allHave ? `已批量移除 #${clean}` : `已批量添加 #${clean}`);
    },
    [selectedNotesList, flashToast]
  );

  const handleBatchArchiveToggle = useCallback(async () => {
    if (selectedNotesList.length === 0) return;
    const isInArchiveView = selectedFolderId === SMART_ARCHIVE_FOLDER_ID;
    const nextArchived = !isInArchiveView;
    const now = Date.now();
    const updated = selectedNotesList.map((n) => ({
      ...n,
      archived: nextArchived,
      pinned: nextArchived ? false : n.pinned,
      updatedAt: now,
    }));
    await saveNotesBatchIdb(updated);
    const map = new Map(updated.map((n) => [n.id, n]));
    setNotes((prev) => prev.map((n) => map.get(n.id) || n));
    setSelectedNoteIds(new Set());
    flashToast(nextArchived ? `已归档 ${updated.length} 条备忘录` : `已取消归档 ${updated.length} 条`);
  }, [selectedNotesList, selectedFolderId, flashToast]);

  const handleBatchDeleteOrTrash = useCallback(async () => {
    if (selectedNotesList.length === 0) return;
    if (selectedFolderId === SYSTEM_FOLDER_IDS.TRASH) {
      const ids = selectedNotesList.map((n) => n.id);
      await deleteNotesBatchPhysicallyIdb(ids);
      const idSet = new Set(ids);
      setNotes((prev) => prev.filter((n) => !idSet.has(n.id)));
      setSelectedNoteIds(new Set());
      flashToast(`已彻底删除 ${ids.length} 条备忘录`);
    } else {
      const now = Date.now();
      const updated = selectedNotesList.map((n) => ({
        ...n,
        prevFolderId:
          n.folderId !== SYSTEM_FOLDER_IDS.TRASH &&
          n.folderId !== SYSTEM_FOLDER_IDS.ALL &&
          n.folderId !== SMART_ARCHIVE_FOLDER_ID
            ? n.folderId
            : n.prevFolderId || SYSTEM_FOLDER_IDS.DAILY,
        folderId: SYSTEM_FOLDER_IDS.TRASH,
        pinned: false,
        archived: false,
        deletedAt: now,
        updatedAt: now,
      }));
      await saveNotesBatchIdb(updated);
      const map = new Map(updated.map((n) => [n.id, n]));
      setNotes((prev) => prev.map((n) => map.get(n.id) || n));
      setSelectedNoteIds(new Set());
      flashToast(`已将 ${updated.length} 条移入最近删除`);
    }
  }, [selectedNotesList, selectedFolderId, flashToast]);

  // 语音速记：实时中文识别并追加文本块
  const toggleSpeechDictation = useCallback(() => {
    if (!activeNote) return;
    if (isDictating) {
      stopDictation(false);
      return;
    }
    const Ctor = getSpeechRecognitionConstructor();
    if (!Ctor) return;
    try {
      const rec = new Ctor();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = 'zh-CN';
      recognitionRef.current = rec;

      rec.onresult = (event) => {
        let finalSeg = '';
        let interimSeg = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const res = event.results[i];
          const txt = res[0]?.transcript || '';
          if (res.isFinal) {
            finalSeg += txt;
          } else {
            interimSeg += txt;
          }
        }
        setInterimDictationText(interimSeg);
        const cleanFinal = finalSeg.trim();
        if (cleanFinal) {
          const targetId = activeNoteIdRef.current;
          if (!targetId) return;
          mutateNote(targetId, (prev) => {
            const last = prev.blocks[prev.blocks.length - 1];
            if (last && (last.type === 'body' || last.type === 'todo') && last.text.trim() === '') {
              return {
                ...prev,
                blocks: prev.blocks.map((b) =>
                  b.id === last.id ? { ...b, text: cleanFinal } : b
                ),
              };
            }
            const newBlk: UnifiedNoteBlock = {
              id: makeNoteEntityId('blk'),
              type: 'body',
              text: cleanFinal,
            };
            return { ...prev, blocks: [...prev.blocks, newBlk] };
          });
        }
      };

      rec.onerror = () => {
        stopDictation(true);
        flashToast('语音识别已停止，请检查麦克风权限');
      };

      rec.onend = () => {
        recognitionRef.current = null;
        setIsDictating(false);
        setInterimDictationText('');
      };

      rec.start();
      setIsDictating(true);
      flashToast('正在聆听中文语音速记...');
    } catch {
      stopDictation(true);
    }
  }, [activeNote, isDictating, stopDictation, mutateNote, flashToast]);

  // 待办项按视觉顺序上下移动（严格以 block.id 定位交换）
  const moveEditableBlock = useCallback(
    (noteId: string, blockId: string, direction: 'up' | 'down') => {
      mutateNote(noteId, (prev) => {
        const visibleIds = prev.blocks
          .filter((b) => !(b.type === 'todo' && b.checked))
          .map((b) => b.id);
        const visIdx = visibleIds.indexOf(blockId);
        if (visIdx === -1) return prev;
        const swapVisIdx = direction === 'up' ? visIdx - 1 : visIdx + 1;
        if (swapVisIdx < 0 || swapVisIdx >= visibleIds.length) return prev;
        const targetId = visibleIds[swapVisIdx];
        // 不越过首行 title 块
        const targetBlock = prev.blocks.find((b) => b.id === targetId);
        if (targetBlock?.type === 'title' && prev.blocks[0]?.id === targetId) {
          return prev;
        }
        const aIdx = prev.blocks.findIndex((b) => b.id === blockId);
        const bIdx = prev.blocks.findIndex((b) => b.id === targetId);
        if (aIdx === -1 || bIdx === -1) return prev;
        const copy = [...prev.blocks];
        const temp = copy[aIdx];
        copy[aIdx] = copy[bIdx];
        copy[bIdx] = temp;
        return { ...prev, blocks: copy };
      });
    },
    [mutateNote]
  );

  // 打开提醒设置弹窗
  const openReminderModalForNote = useCallback((note: UnifiedNote) => {
    if (note.reminderAt) {
      const d = new Date(note.reminderAt);
      setReminderDateDraft(toDateString(d));
      const hh = String(d.getHours()).padStart(2, '0');
      const mm = String(d.getMinutes()).padStart(2, '0');
      setReminderTimeDraft(`${hh}:${mm}`);
    } else {
      setReminderDateDraft(note.linkedDate || toDateString(new Date()));
      setReminderTimeDraft('09:00');
    }
    setReminderModalNoteId(note.id);
  }, []);

  const insertBlockAfter = useCallback(
    (noteId: string, afterBlockId: string | null, type: UnifiedNoteBlockType) => {
      const newBlk: UnifiedNoteBlock = {
        id: makeNoteEntityId('blk'),
        type,
        text: '',
        ...(type === 'todo' ? { checked: false } : {}),
      };
      mutateNote(noteId, (prev) => {
        const idx = afterBlockId ? prev.blocks.findIndex((b) => b.id === afterBlockId) : -1;
        const copy = [...prev.blocks];
        if (idx >= 0) copy.splice(idx + 1, 0, newBlk);
        else copy.push(newBlk);
        return { ...prev, blocks: copy };
      });
      if (type !== 'divider') {
        focusBlockById(newBlk.id);
      } else {
        // 分割线后附带一个空正文行便于继续输入
        const afterDivider: UnifiedNoteBlock = {
          id: makeNoteEntityId('blk'),
          type: 'body',
          text: '',
        };
        mutateNote(noteId, (prev) => {
          const idx = prev.blocks.findIndex((b) => b.id === newBlk.id);
          const copy = [...prev.blocks];
          copy.splice(idx >= 0 ? idx + 1 : copy.length, 0, afterDivider);
          return { ...prev, blocks: copy };
        });
        focusBlockById(afterDivider.id);
      }
    },
    [mutateNote, focusBlockById]
  );

  const openBackupModal = useCallback(async () => {
    const exp = await exportGlobalLearningAndNotesBackupJson();
    setBackupJsonPreview(exp.jsonText);
    setRestoreJsonInput('');
    setShowBackupModal(true);
  }, []);

  const currentFolderName = folderNameMap.get(selectedFolderId) || '全部备忘录';
  const customFolders = useMemo(
    () => folders.filter((f) => !isSystemNoteFolder(f.id)),
    [folders]
  );
  const systemFolders = useMemo(
    () => folders.filter((f) => isSystemNoteFolder(f.id)),
    [folders]
  );

  const currentActiveBlock = useMemo(() => {
    if (!activeNote) return null;
    return (
      activeNote.blocks.find((b) => b.id === activeBlockId) ||
      activeNote.blocks[activeNote.blocks.length - 1] ||
      null
    );
  }, [activeNote, activeBlockId]);

  const editorIsTrash = activeNote?.folderId === SYSTEM_FOLDER_IDS.TRASH;

  return (
    <div
      dir={isRtl ? 'rtl' : 'ltr'}
      style={viewportStyleHeight ? { height: `${viewportStyleHeight}px` } : undefined}
      className="relative h-full w-full flex flex-col overflow-hidden bg-[#F2F2F7] dark:bg-black text-neutral-900 dark:text-neutral-100 rounded-2xl"
    >
      {/* 轻量顶部 Toast */}
      {toastMsg && (
        <div
          role="status"
          aria-live="polite"
          className="absolute top-3 left-1/2 -translate-x-1/2 z-[120] px-4 py-1.5 rounded-full bg-neutral-900/92 dark:bg-amber-400 text-white dark:text-neutral-950 text-xs font-bold shadow-lg pointer-events-none whitespace-nowrap"
        >
          {toastMsg}
        </div>
      )}

      {/* ===================================================================== */}
      {/* VIEW 1：文件夹页（条件渲染，离开即彻底卸载）                             */}
      {/* ===================================================================== */}
      {activePane === 'folders' && (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <header className="px-4 py-3 flex items-center justify-between gap-2 shrink-0 bg-[#F2F2F7]/90 dark:bg-black/90 backdrop-blur-md border-b border-neutral-200/70 dark:border-white/10">
            <div className="flex items-center gap-2 min-w-0">
              {onClose && (
                <button
                  type="button"
                  data-back="true"
                  aria-label="返回"
                  onClick={() => void handleCloseWorkspace()}
                  className="min-h-[40px] px-2 -ml-2 rounded-xl text-amber-600 dark:text-amber-400 hover:bg-amber-500/10 flex items-center gap-0.5 text-sm font-semibold cursor-pointer shrink-0"
                >
                  <ChevronLeft className="w-5 h-5" />
                  <span>返回</span>
                </button>
              )}
              <h2 className="text-lg font-extrabold tracking-tight text-neutral-950 dark:text-white truncate">
                {headerTitle}
              </h2>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => void openBackupModal()}
                className="min-h-[38px] px-3 py-1.5 rounded-xl bg-white dark:bg-[#1C1C1E] border border-neutral-200/80 dark:border-white/12 text-amber-600 dark:text-amber-400 text-xs font-bold flex items-center gap-1.5 shadow-2xs active:scale-95 transition-transform cursor-pointer"
              >
                <ArchiveRestore className="w-3.5 h-3.5" />
                <span>备份/恢复</span>
              </button>
            </div>
          </header>

          <div className="flex-1 min-h-0 overflow-y-auto px-4 py-4">
            <div className="max-w-3xl mx-auto space-y-5 pb-16">
              {/* 系统固定文件夹分组 */}
              <section className="space-y-2">
                <h3 className="px-2 text-xs font-bold text-neutral-500 dark:text-neutral-400">
                  我的备忘录
                </h3>
                <div className="rounded-2xl bg-white dark:bg-[#1C1C1E] overflow-hidden divide-y divide-neutral-200/70 dark:divide-white/10 shadow-2xs">
                  {systemFolders.map((folder) => {
                    const count = folderCounts[folder.id] || 0;
                    const iconNode =
                      folder.id === SYSTEM_FOLDER_IDS.ALL ? (
                        <FileText className="w-4.5 h-4.5 text-amber-500" />
                      ) : folder.id === SYSTEM_FOLDER_IDS.DAILY ? (
                        <Edit3 className="w-4.5 h-4.5 text-amber-500" />
                      ) : folder.id === SYSTEM_FOLDER_IDS.EXCERPTS ? (
                        <BookOpen className="w-4.5 h-4.5 text-amber-500" />
                      ) : (
                        <Trash2 className="w-4.5 h-4.5 text-neutral-400" />
                      );
                    return (
                      <button
                        key={folder.id}
                        type="button"
                        onClick={() => {
                          setSelectedFolderId(folder.id);
                          setSelectedLabelFilter(null);
                          setSelectedNoteIds(new Set());
                          setActivePane('list');
                        }}
                        className="w-full min-h-[52px] px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-neutral-50 dark:hover:bg-white/[0.04] active:bg-neutral-100 dark:active:bg-white/[0.08] transition-colors cursor-pointer"
                      >
                        <span className="flex items-center gap-3 min-w-0">
                          {iconNode}
                          <span className="text-[15px] font-semibold text-neutral-900 dark:text-neutral-100 truncate">
                            {folder.name}
                          </span>
                        </span>
                        <span className="flex items-center gap-1.5 text-sm text-neutral-400 tabular-nums shrink-0">
                          <span>{count}</span>
                          <ChevronRight className="w-4 h-4 text-neutral-300 dark:text-neutral-600" />
                        </span>
                      </button>
                    );
                  })}

                  {/* 智能归档入口 */}
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedFolderId(SMART_ARCHIVE_FOLDER_ID);
                      setSelectedLabelFilter(null);
                      setSelectedNoteIds(new Set());
                      setActivePane('list');
                    }}
                    className="w-full min-h-[52px] px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-neutral-50 dark:hover:bg-white/[0.04] active:bg-neutral-100 dark:active:bg-white/[0.08] transition-colors cursor-pointer"
                  >
                    <span className="flex items-center gap-3 min-w-0">
                      <Archive className="w-4.5 h-4.5 text-amber-500" />
                      <span className="text-[15px] font-semibold text-neutral-900 dark:text-neutral-100 truncate">
                        已归档
                      </span>
                    </span>
                    <span className="flex items-center gap-1.5 text-sm text-neutral-400 tabular-nums shrink-0">
                      <span>{folderCounts[SMART_ARCHIVE_FOLDER_ID] || 0}</span>
                      <ChevronRight className="w-4 h-4 text-neutral-300 dark:text-neutral-600" />
                    </span>
                  </button>
                </div>
              </section>

              {/* 用户自定义文件夹分组 */}
              <section className="space-y-2">
                <div className="px-2 flex items-center justify-between">
                  <h3 className="text-xs font-bold text-neutral-500 dark:text-neutral-400">
                    自定义文件夹
                  </h3>
                  <button
                    type="button"
                    onClick={() => {
                      setFolderNameDraft('');
                      setShowFolderModal({ mode: 'create' });
                    }}
                    className="inline-flex items-center gap-1 text-xs font-bold text-amber-600 dark:text-amber-400 hover:underline cursor-pointer"
                  >
                    <FolderPlus className="w-3.5 h-3.5" />
                    <span>新建文件夹</span>
                  </button>
                </div>

                {customFolders.length === 0 ? (
                  <div className="rounded-2xl bg-white dark:bg-[#1C1C1E] px-4 py-6 text-center text-xs text-neutral-400 shadow-2xs">
                    暂无自定义文件夹，点击右上角「新建文件夹」分类管理备忘录
                  </div>
                ) : (
                  <div className="rounded-2xl bg-white dark:bg-[#1C1C1E] overflow-hidden divide-y divide-neutral-200/70 dark:divide-white/10 shadow-2xs">
                    {customFolders.map((folder) => {
                      const count = folderCounts[folder.id] || 0;
                      return (
                        <div
                          key={folder.id}
                          className="min-h-[52px] px-4 py-2.5 flex items-center justify-between gap-2 hover:bg-neutral-50 dark:hover:bg-white/[0.04] transition-colors"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedFolderId(folder.id);
                              setSelectedLabelFilter(null);
                              setSelectedNoteIds(new Set());
                              setActivePane('list');
                            }}
                            className="flex-1 min-w-0 flex items-center gap-3 text-left py-1 cursor-pointer"
                          >
                            <Folder className="w-4.5 h-4.5 text-amber-500 shrink-0" />
                            <span className="text-[15px] font-semibold text-neutral-900 dark:text-neutral-100 truncate">
                              {folder.name}
                            </span>
                          </button>

                          <div className="flex items-center gap-1 shrink-0">
                            <span className="text-sm text-neutral-400 tabular-nums mr-1">
                              {count}
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                setFolderNameDraft(folder.name);
                                setShowFolderModal({
                                  mode: 'rename',
                                  folderId: folder.id,
                                  initialName: folder.name,
                                });
                              }}
                              aria-label="重命名文件夹"
                              title="重命名文件夹"
                              className="w-8 h-8 rounded-lg text-neutral-400 hover:text-amber-600 hover:bg-amber-500/10 flex items-center justify-center cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                await deleteCustomFolderIdb(folder.id);
                                await refreshFromIdb();
                                flashToast('已删除文件夹，笔记已安全转移至「日常随笔」');
                              }}
                              aria-label="删除文件夹"
                              title="删除文件夹（笔记自动转入日常随笔）"
                              className="w-8 h-8 rounded-lg text-neutral-400 hover:text-rose-500 hover:bg-rose-500/10 flex items-center justify-center cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>
          </div>

          {/* 底部悬浮新建备忘录按钮 */}
          <div className="px-4 py-2.5 bg-[#F2F2F7]/95 dark:bg-black/95 border-t border-neutral-200/70 dark:border-white/10 flex items-center justify-between shrink-0 pb-[max(0.65rem,env(safe-area-inset-bottom))]">
            <span className="text-xs text-neutral-500 dark:text-neutral-400 tabular-nums">
              共 {folderCounts[SYSTEM_FOLDER_IDS.ALL] || 0} 条有效备忘录
            </span>
            <button
              type="button"
              onClick={() => void handleCreateNote(SYSTEM_FOLDER_IDS.DAILY)}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-neutral-950 text-xs font-extrabold flex items-center gap-1.5 shadow-sm active:scale-95 transition-transform cursor-pointer"
            >
              <Plus className="w-4 h-4 stroke-[2.5]" />
              <span>新建备忘录</span>
            </button>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* VIEW 2：笔记列表页（支持列表 / 独立双列瀑布流 + 标签过滤 + 长按多选）      */}
      {/* ===================================================================== */}
      {activePane === 'list' && (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <header className="px-3 sm:px-4 pt-2.5 pb-2.5 shrink-0 bg-[#F2F2F7]/95 dark:bg-black/95 backdrop-blur-md border-b border-neutral-200/70 dark:border-white/10 space-y-2.5">
            {isMultiSelectActive ? (
              <div className="flex items-center justify-between gap-1.5">
                <button
                  type="button"
                  data-back="true"
                  aria-label="返回"
                  onClick={exitMultiSelect}
                  className="min-h-[42px] px-2 -ml-1 rounded-xl text-amber-600 dark:text-amber-400 hover:bg-amber-500/10 flex items-center gap-1 text-sm font-bold cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                  <span>退出多选 ({selectedNoteIds.size})</span>
                </button>

                <div className="flex items-center gap-1 shrink-0">
                  {selectedFolderId !== SYSTEM_FOLDER_IDS.TRASH && (
                    <>
                      <button
                        type="button"
                        onClick={() => setColorPickerTarget({ mode: 'batch' })}
                        aria-label="批量改色"
                        title="批量改色"
                        className="min-w-[38px] min-h-[38px] rounded-xl bg-white dark:bg-[#1C1C1E] border border-neutral-200/80 dark:border-white/10 text-neutral-700 dark:text-neutral-200 flex items-center justify-center cursor-pointer"
                      >
                        <Palette className="w-4 h-4 text-amber-500" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setNewLabelDraft('');
                          setLabelPickerTarget({ mode: 'batch' });
                        }}
                        aria-label="批量打标签"
                        title="批量打标签"
                        className="min-w-[38px] min-h-[38px] rounded-xl bg-white dark:bg-[#1C1C1E] border border-neutral-200/80 dark:border-white/10 text-neutral-700 dark:text-neutral-200 flex items-center justify-center cursor-pointer"
                      >
                        <Tag className="w-4 h-4 text-sky-500" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleBatchArchiveToggle()}
                        aria-label={selectedFolderId === SMART_ARCHIVE_FOLDER_ID ? '批量取消归档' : '批量归档'}
                        title={selectedFolderId === SMART_ARCHIVE_FOLDER_ID ? '批量取消归档' : '批量归档'}
                        className="min-w-[38px] min-h-[38px] rounded-xl bg-white dark:bg-[#1C1C1E] border border-neutral-200/80 dark:border-white/10 text-neutral-700 dark:text-neutral-200 flex items-center justify-center cursor-pointer"
                      >
                        {selectedFolderId === SMART_ARCHIVE_FOLDER_ID ? (
                          <ArchiveX className="w-4 h-4 text-emerald-500" />
                        ) : (
                          <Archive className="w-4 h-4 text-neutral-600 dark:text-neutral-300" />
                        )}
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleBatchDeleteOrTrash()}
                    aria-label="批量删除"
                    title="批量删除"
                    className="min-w-[38px] min-h-[38px] rounded-xl bg-rose-500/12 text-rose-500 flex items-center justify-center cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  data-back="true"
                  aria-label="返回"
                  onClick={handleBackToFolders}
                  className="min-h-[42px] px-2 -ml-1 rounded-xl text-amber-600 dark:text-amber-400 hover:bg-amber-500/10 flex items-center gap-0.5 text-sm font-bold cursor-pointer shrink-0"
                >
                  <ChevronLeft className="w-5 h-5" />
                  <span>文件夹</span>
                </button>

                <h3 className="text-[16px] font-extrabold text-neutral-950 dark:text-white truncate">
                  {currentFolderName}
                </h3>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      setViewLayoutMode((m) => (m === 'list' ? 'masonry' : 'list'))
                    }
                    aria-label={viewLayoutMode === 'list' ? '切换双列瀑布流' : '切换列表视图'}
                    title={viewLayoutMode === 'list' ? '双列瀑布流视图' : '列表视图'}
                    className="min-h-[40px] min-w-[40px] rounded-xl bg-white dark:bg-[#1C1C1E] border border-neutral-200/80 dark:border-white/10 text-neutral-700 dark:text-neutral-200 flex items-center justify-center cursor-pointer"
                  >
                    {viewLayoutMode === 'list' ? (
                      <LayoutGrid className="w-4 h-4" />
                    ) : (
                      <List className="w-4 h-4" />
                    )}
                  </button>

                  {selectedFolderId === SYSTEM_FOLDER_IDS.TRASH ? (
                    <button
                      type="button"
                      disabled={filteredNotes.length === 0}
                      onClick={async () => {
                        await emptyTrashNotesIdb();
                        await refreshFromIdb();
                        flashToast('已清空最近删除');
                      }}
                      className="min-h-[40px] px-3 rounded-xl text-xs font-bold text-rose-500 hover:bg-rose-500/10 disabled:opacity-40 cursor-pointer shrink-0"
                    >
                      清空全部
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleCreateNote()}
                      aria-label="新建备忘录"
                      className="min-h-[40px] min-w-[40px] rounded-xl bg-amber-500 hover:bg-amber-400 text-neutral-950 flex items-center justify-center shadow-2xs active:scale-95 transition-transform cursor-pointer shrink-0"
                    >
                      <Plus className="w-5 h-5 stroke-[2.5]" />
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* 毫秒级全文检索框 */}
            <div className="max-w-3xl mx-auto w-full relative">
              <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="搜索标题、正文、标签、引用文章或日期..."
                className="w-full pl-9 pr-8 py-2 rounded-xl bg-white dark:bg-[#1C1C1E] border border-neutral-200/80 dark:border-white/10 text-sm text-neutral-900 dark:text-neutral-100 placeholder:text-neutral-400 focus:outline-none focus:border-amber-500"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="清除搜索"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {/* 横向滑动 #标签 过滤栏 */}
            {folderLabels.length > 0 && (
              <div className="max-w-3xl mx-auto w-full flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-0.5">
                <button
                  type="button"
                  onClick={() => setSelectedLabelFilter(null)}
                  className={`px-3 py-1 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    selectedLabelFilter === null
                      ? 'bg-amber-500 text-neutral-950'
                      : 'bg-white dark:bg-[#1C1C1E] text-neutral-600 dark:text-neutral-300 border border-neutral-200/70 dark:border-white/10'
                  }`}
                >
                  全部标签
                </button>
                {folderLabels.map((lb) => (
                  <button
                    key={lb}
                    type="button"
                    onClick={() =>
                      setSelectedLabelFilter((curr) => (curr === lb ? null : lb))
                    }
                    className={`px-3 py-1 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      selectedLabelFilter === lb
                        ? 'bg-amber-500 text-neutral-950'
                        : 'bg-white dark:bg-[#1C1C1E] text-neutral-600 dark:text-neutral-300 border border-neutral-200/70 dark:border-white/10'
                    }`}
                  >
                    #{lb}
                  </button>
                ))}
              </div>
            )}
          </header>

          <div className="flex-1 min-h-0 overflow-y-auto px-3 sm:px-4 py-3">
            <div className="max-w-3xl mx-auto space-y-4 pb-10">
              {selectedFolderId === SYSTEM_FOLDER_IDS.TRASH && (
                <div className="px-3 py-2 rounded-xl bg-white/80 dark:bg-[#1C1C1E] text-xs text-neutral-500 dark:text-neutral-400">
                  「最近删除」中的备忘录将在 30 天后自动彻底清理，左滑或长按可恢复或彻底删除。
                </div>
              )}

              {selectedFolderId === SMART_ARCHIVE_FOLDER_ID && (
                <div className="px-3 py-2 rounded-xl bg-white/80 dark:bg-[#1C1C1E] text-xs text-neutral-500 dark:text-neutral-400">
                  已归档笔记不会混入常规文件夹列表，长按或点开菜单可一键取消归档。
                </div>
              )}

              {filteredNotes.length === 0 ? (
                <div className="rounded-2xl bg-white dark:bg-[#1C1C1E] py-14 px-6 text-center space-y-3 shadow-2xs">
                  <p className="text-sm font-semibold text-neutral-500 dark:text-neutral-400">
                    {searchQuery.trim()
                      ? `未找到匹配「${searchQuery.trim()}」的备忘录`
                      : selectedLabelFilter
                      ? `标签 #${selectedLabelFilter} 下暂无备忘录`
                      : `「${currentFolderName}」暂无备忘录`}
                  </p>
                  {selectedFolderId !== SYSTEM_FOLDER_IDS.TRASH &&
                    selectedFolderId !== SMART_ARCHIVE_FOLDER_ID && (
                      <button
                        type="button"
                        onClick={() => void handleCreateNote()}
                        className="px-4 py-2 rounded-xl bg-amber-500 text-neutral-950 text-xs font-extrabold cursor-pointer"
                      >
                        + 新建备忘录
                      </button>
                    )}
                </div>
              ) : viewLayoutMode === 'masonry' ? (
                <>
                  {/* 独立“已置顶”双列瀑布流网格（左右独立 Flex 容器按高度平衡分配） */}
                  {pinnedNotes.length > 0 && (
                    <section className="space-y-2">
                      <div className="px-1 text-xs font-bold text-neutral-500 dark:text-neutral-400 flex items-center justify-between tabular-nums">
                        <span>已置顶</span>
                        <span>{pinnedNotes.length}</span>
                      </div>
                      <div className="flex gap-2.5 items-start">
                        <div className="flex-1 min-w-0 flex flex-col gap-2.5">
                          {pinnedColumns.left.map((note) => (
                            <MasonryNoteCard
                              key={note.id}
                              note={note}
                              searchQuery={searchQuery}
                              locale={locale}
                              folderName={
                                selectedFolderId === SYSTEM_FOLDER_IDS.ALL ||
                                selectedFolderId === SMART_ARCHIVE_FOLDER_ID
                                  ? folderNameMap.get(note.folderId)
                                  : undefined
                              }
                              isMultiSelect={isMultiSelectActive}
                              isSelected={selectedNoteIds.has(note.id)}
                              onOpen={(n) => void handleOpenNote(n)}
                              onToggleSelect={toggleNoteSelection}
                              onEnterMultiSelect={enterMultiSelectWithNote}
                              onLongPressMenu={(n) => setContextMenuNote(n)}
                            />
                          ))}
                        </div>
                        <div className="flex-1 min-w-0 flex flex-col gap-2.5">
                          {pinnedColumns.right.map((note) => (
                            <MasonryNoteCard
                              key={note.id}
                              note={note}
                              searchQuery={searchQuery}
                              locale={locale}
                              folderName={
                                selectedFolderId === SYSTEM_FOLDER_IDS.ALL ||
                                selectedFolderId === SMART_ARCHIVE_FOLDER_ID
                                  ? folderNameMap.get(note.folderId)
                                  : undefined
                              }
                              isMultiSelect={isMultiSelectActive}
                              isSelected={selectedNoteIds.has(note.id)}
                              onOpen={(n) => void handleOpenNote(n)}
                              onToggleSelect={toggleNoteSelection}
                              onEnterMultiSelect={enterMultiSelectWithNote}
                              onLongPressMenu={(n) => setContextMenuNote(n)}
                            />
                          ))}
                        </div>
                      </div>
                    </section>
                  )}

                  {/* “其他”双列瀑布流网格 */}
                  {regularNotes.length > 0 && (
                    <section className="space-y-2">
                      <div className="px-1 text-xs font-bold text-neutral-500 dark:text-neutral-400 flex items-center justify-between tabular-nums">
                        <span>
                          {selectedFolderId === SYSTEM_FOLDER_IDS.TRASH
                            ? '待清理备忘录'
                            : pinnedNotes.length > 0
                            ? '其他'
                            : '全部条目'}
                        </span>
                        <span>{regularNotes.length}</span>
                      </div>
                      <div className="flex gap-2.5 items-start">
                        <div className="flex-1 min-w-0 flex flex-col gap-2.5">
                          {regularColumns.left.map((note) => (
                            <MasonryNoteCard
                              key={note.id}
                              note={note}
                              searchQuery={searchQuery}
                              locale={locale}
                              folderName={
                                selectedFolderId === SYSTEM_FOLDER_IDS.ALL ||
                                selectedFolderId === SMART_ARCHIVE_FOLDER_ID
                                  ? folderNameMap.get(note.folderId)
                                  : undefined
                              }
                              isMultiSelect={isMultiSelectActive}
                              isSelected={selectedNoteIds.has(note.id)}
                              onOpen={(n) => void handleOpenNote(n)}
                              onToggleSelect={toggleNoteSelection}
                              onEnterMultiSelect={enterMultiSelectWithNote}
                              onLongPressMenu={(n) => setContextMenuNote(n)}
                            />
                          ))}
                        </div>
                        <div className="flex-1 min-w-0 flex flex-col gap-2.5">
                          {regularColumns.right.map((note) => (
                            <MasonryNoteCard
                              key={note.id}
                              note={note}
                              searchQuery={searchQuery}
                              locale={locale}
                              folderName={
                                selectedFolderId === SYSTEM_FOLDER_IDS.ALL ||
                                selectedFolderId === SMART_ARCHIVE_FOLDER_ID
                                  ? folderNameMap.get(note.folderId)
                                  : undefined
                              }
                              isMultiSelect={isMultiSelectActive}
                              isSelected={selectedNoteIds.has(note.id)}
                              onOpen={(n) => void handleOpenNote(n)}
                              onToggleSelect={toggleNoteSelection}
                              onEnterMultiSelect={enterMultiSelectWithNote}
                              onLongPressMenu={(n) => setContextMenuNote(n)}
                            />
                          ))}
                        </div>
                      </div>
                    </section>
                  )}
                </>
              ) : (
                <>
                  {/* 独立“已置顶”分组（列表视图） */}
                  {pinnedNotes.length > 0 && (
                    <section className="space-y-1.5">
                      <div className="px-2 text-xs font-bold text-neutral-500 dark:text-neutral-400 flex items-center justify-between tabular-nums">
                        <span>已置顶</span>
                        <span>{pinnedNotes.length}</span>
                      </div>
                      <div className="rounded-2xl bg-white dark:bg-[#1C1C1E] overflow-hidden divide-y divide-neutral-200/70 dark:divide-white/10 shadow-2xs">
                        {pinnedNotes.map((note) => (
                          <SwipeableNoteRow
                            key={note.id}
                            note={note}
                            searchQuery={searchQuery}
                            locale={locale}
                            folderName={
                              selectedFolderId === SYSTEM_FOLDER_IDS.ALL ||
                              selectedFolderId === SMART_ARCHIVE_FOLDER_ID
                                ? folderNameMap.get(note.folderId)
                                : undefined
                            }
                            isTrashView={false}
                            isMultiSelect={isMultiSelectActive}
                            isSelected={selectedNoteIds.has(note.id)}
                            onOpen={(n) => void handleOpenNote(n)}
                            onToggleSelect={toggleNoteSelection}
                            onEnterMultiSelect={enterMultiSelectWithNote}
                            onTogglePin={(n) => void handleTogglePin(n)}
                            onMoveRequest={(n) => setMoveTargetNote(n)}
                            onDeleteOrTrash={(n) => void handleDeleteOrTrashNote(n)}
                            onLongPressMenu={(n) => setContextMenuNote(n)}
                          />
                        ))}
                      </div>
                    </section>
                  )}

                  {/* 普通备忘录分组（列表视图） */}
                  {regularNotes.length > 0 && (
                    <section className="space-y-1.5">
                      <div className="px-2 text-xs font-bold text-neutral-500 dark:text-neutral-400 flex items-center justify-between tabular-nums">
                        <span>
                          {selectedFolderId === SYSTEM_FOLDER_IDS.TRASH
                            ? '待清理备忘录'
                            : pinnedNotes.length > 0
                            ? '其他'
                            : '全部条目'}
                        </span>
                        <span>{regularNotes.length}</span>
                      </div>
                      <div className="rounded-2xl bg-white dark:bg-[#1C1C1E] overflow-hidden divide-y divide-neutral-200/70 dark:divide-white/10 shadow-2xs">
                        {regularNotes.map((note) => (
                          <SwipeableNoteRow
                            key={note.id}
                            note={note}
                            searchQuery={searchQuery}
                            locale={locale}
                            folderName={
                              selectedFolderId === SYSTEM_FOLDER_IDS.ALL ||
                              selectedFolderId === SMART_ARCHIVE_FOLDER_ID
                                ? folderNameMap.get(note.folderId)
                                : undefined
                            }
                            isTrashView={selectedFolderId === SYSTEM_FOLDER_IDS.TRASH}
                            isMultiSelect={isMultiSelectActive}
                            isSelected={selectedNoteIds.has(note.id)}
                            onOpen={(n) => void handleOpenNote(n)}
                            onToggleSelect={toggleNoteSelection}
                            onEnterMultiSelect={enterMultiSelectWithNote}
                            onTogglePin={(n) => void handleTogglePin(n)}
                            onMoveRequest={(n) => setMoveTargetNote(n)}
                            onDeleteOrTrash={(n) => void handleDeleteOrTrashNote(n)}
                            onRestore={(n) => void handleRestoreNote(n)}
                            onLongPressMenu={(n) => setContextMenuNote(n)}
                          />
                        ))}
                      </div>
                    </section>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* VIEW 3：沉浸式块级编辑页（Keep 色卡背景 + 闹钟提醒 + 语音速记 + 可排序待办） */}
      {/* ===================================================================== */}
      {activePane === 'editor' && activeNote && (
        <div
          className={`flex-1 min-h-0 flex flex-col overflow-hidden transition-colors ${
            getNoteColorConfig(activeNote.color).editorBgClass
          }`}
        >
          {/* 顶部导航与快捷控制 */}
          <header className="px-3 sm:px-4 py-2 border-b border-neutral-200/75 dark:border-white/10 flex items-center justify-between gap-2 shrink-0 bg-white/75 dark:bg-[#1C1C1E]/75 backdrop-blur-md">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                data-back="true"
                aria-label="返回"
                onClick={() => void handleExitEditorToList()}
                className="min-h-[42px] px-2 -ml-1 rounded-xl text-amber-600 dark:text-amber-400 hover:bg-amber-500/10 flex items-center gap-0.5 text-sm font-bold cursor-pointer shrink-0"
              >
                <ChevronLeft className="w-5 h-5" />
                <span>{currentFolderName}</span>
              </button>
            </div>

            <div className="flex items-center gap-1 shrink-0 relative">
              {!editorIsTrash && (
                <>
                  <button
                    type="button"
                    onClick={() => openReminderModalForNote(activeNote)}
                    aria-label="闹钟提醒"
                    title="设置闹钟提醒"
                    className={`min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center cursor-pointer transition-colors ${
                      activeNote.reminderAt !== null
                        ? 'bg-amber-500/18 text-amber-600 dark:text-amber-400'
                        : 'text-neutral-500 hover:bg-neutral-100/80 dark:hover:bg-white/10'
                    }`}
                  >
                    {activeNote.reminderAt !== null ? (
                      <BellRing className="w-4 h-4" />
                    ) : (
                      <Bell className="w-4 h-4" />
                    )}
                  </button>

                  {!activeNote.archived && (
                    <button
                      type="button"
                      onClick={() => void handleTogglePin(activeNote)}
                      aria-label={activeNote.pinned ? '取消置顶' : '置顶'}
                      title={activeNote.pinned ? '取消置顶' : '置顶备忘录'}
                      className={`min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center cursor-pointer transition-colors ${
                        activeNote.pinned
                          ? 'bg-amber-500/18 text-amber-600 dark:text-amber-400'
                          : 'text-neutral-500 hover:bg-neutral-100/80 dark:hover:bg-white/10'
                      }`}
                    >
                      <Pin className="w-4 h-4" />
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => void handleToggleArchive(activeNote)}
                    aria-label={activeNote.archived ? '取消归档' : '归档'}
                    title={activeNote.archived ? '取消归档' : '归档备忘录'}
                    className={`min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center cursor-pointer transition-colors ${
                      activeNote.archived
                        ? 'bg-emerald-500/18 text-emerald-600 dark:text-emerald-400'
                        : 'text-neutral-500 hover:bg-neutral-100/80 dark:hover:bg-white/10'
                    }`}
                  >
                    {activeNote.archived ? (
                      <ArchiveX className="w-4 h-4" />
                    ) : (
                      <Archive className="w-4 h-4" />
                    )}
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={() => setShowEditorMoreMenu((v) => !v)}
                aria-label="更多操作"
                className="min-w-[40px] min-h-[40px] rounded-xl text-amber-600 dark:text-amber-400 hover:bg-amber-500/10 flex items-center justify-center cursor-pointer"
              >
                <MoreHorizontal className="w-5 h-5" />
              </button>

              {showEditorMoreMenu && (
                <div className="absolute right-0 top-11 z-40 w-48 p-1.5 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-white/15 shadow-xl space-y-0.5 text-xs font-semibold">
                  {editorIsTrash ? (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setShowEditorMoreMenu(false);
                          void handleRestoreNote(activeNote);
                        }}
                        className="w-full px-3 py-2.5 rounded-xl hover:bg-amber-500/10 text-amber-600 dark:text-amber-400 flex items-center gap-2 cursor-pointer"
                      >
                        <RotateCcw className="w-4 h-4" />
                        <span>恢复到原文件夹</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setShowEditorMoreMenu(false);
                          void handleDeleteOrTrashNote(activeNote);
                        }}
                        className="w-full px-3 py-2.5 rounded-xl hover:bg-rose-500/10 text-rose-500 flex items-center gap-2 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                        <span>彻底删除</span>
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setShowEditorMoreMenu(false);
                          setMoveTargetNote(activeNote);
                        }}
                        className="w-full px-3 py-2.5 rounded-xl hover:bg-neutral-100 dark:hover:bg-white/10 flex items-center gap-2 cursor-pointer"
                      >
                        <FolderInput className="w-4 h-4 text-sky-500" />
                        <span>移动到文件夹</span>
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          setShowEditorMoreMenu(false);
                          const ok = await copyTextSafe(noteToMarkdown(activeNote));
                          flashToast(ok ? '已复制 Markdown' : '复制失败');
                        }}
                        className="w-full px-3 py-2.5 rounded-xl hover:bg-neutral-100 dark:hover:bg-white/10 flex items-center gap-2 cursor-pointer"
                      >
                        <Copy className="w-4 h-4 text-neutral-500" />
                        <span>复制 Markdown</span>
                      </button>
                      {onAddScheduleEvent && (
                        <button
                          type="button"
                          onClick={() => {
                            setShowEditorMoreMenu(false);
                            onAddScheduleEvent({
                              id: `evt-note-${Date.now()}`,
                              title: activeNote.title || '备忘录日程',
                              startDate: activeNote.linkedDate || toDateString(new Date()),
                              endDate: activeNote.linkedDate || toDateString(new Date()),
                              isAllDay: true,
                              categoryId: 'default',
                              recurrence: 'none',
                              reminder: 'none',
                              description: noteToMarkdown(activeNote),
                              createdAt: Date.now(),
                              updatedAt: Date.now(),
                            });
                            flashToast('已添加到日历日程');
                          }}
                          className="w-full px-3 py-2.5 rounded-xl hover:bg-neutral-100 dark:hover:bg-white/10 flex items-center gap-2 cursor-pointer"
                        >
                          <CalendarDays className="w-4 h-4 text-amber-500" />
                          <span>写入日历日程</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setShowEditorMoreMenu(false);
                          void handleDeleteOrTrashNote(activeNote);
                        }}
                        className="w-full px-3 py-2.5 rounded-xl hover:bg-rose-500/10 text-rose-500 flex items-center gap-2 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                        <span>移入最近删除</span>
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          </header>

          {/* 整页一体式流畅长文滚动编辑区 */}
          <div
            onClick={() => {
              if (showEditorMoreMenu) setShowEditorMoreMenu(false);
            }}
            className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 py-4"
          >
            <div className="max-w-3xl mx-auto space-y-3 pb-16">
              {editorIsTrash && (
                <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 flex items-center justify-between gap-2 text-xs">
                  <span className="text-rose-600 dark:text-rose-400 font-semibold">
                    此备忘录位于「最近删除」中，恢复后可继续编辑
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleRestoreNote(activeNote)}
                    className="px-3 py-1.5 rounded-lg bg-amber-500 text-neutral-950 font-bold shrink-0 cursor-pointer"
                  >
                    一键恢复
                  </button>
                </div>
              )}

              {/* 实时语音速记提示条 */}
              {isDictating && (
                <div className="px-3 py-2 rounded-xl bg-rose-500/10 border border-rose-500/25 flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    <Mic className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                    <span className="font-semibold text-rose-600 dark:text-rose-300 truncate">
                      {interimDictationText ? `正在识别：${interimDictationText}` : '正在聆听中文语音，说完将自动写入文本块...'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => stopDictation(false)}
                    className="px-2.5 py-1 rounded-lg bg-rose-500 text-white font-bold shrink-0 cursor-pointer"
                  >
                    停止
                  </button>
                </div>
              )}

              {/* 元数据行：时间 + 提醒时间 + 关联日历日期 */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-neutral-500 dark:text-neutral-400 tabular-nums">
                <span>
                  {new Date(activeNote.updatedAt).toLocaleString(locale, {
                    year: 'numeric',
                    month: 'short',
                    day: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                  {' · '}
                  {folderNameMap.get(activeNote.folderId) || '日常随笔'}
                </span>

                <div className="flex flex-wrap items-center gap-3">
                  {activeNote.reminderAt !== null && (
                    <button
                      type="button"
                      disabled={editorIsTrash}
                      onClick={() => openReminderModalForNote(activeNote)}
                      className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-300 font-semibold hover:underline cursor-pointer disabled:opacity-50"
                    >
                      <BellRing className="w-3.5 h-3.5" />
                      <span>提醒 {formatReminderChip(activeNote.reminderAt, locale)}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={editorIsTrash}
                    onClick={() => setShowDatePickerModal(true)}
                    className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400 font-semibold hover:underline cursor-pointer disabled:opacity-50"
                  >
                    <CalendarDays className="w-3.5 h-3.5" />
                    <span>关联日期 {activeNote.linkedDate}</span>
                  </button>
                </div>
              </div>

              {/* 来源文章可点击引用卡片（若由观点荟萃摘录生成） */}
              {activeNote.sourceArticle && (
                <div className="p-3.5 rounded-2xl bg-black/[0.04] dark:bg-white/[0.06] border border-neutral-200/80 dark:border-white/10 flex items-center justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="text-[11px] font-bold text-amber-600 dark:text-amber-400">
                      研读摘录 · {activeNote.sourceArticle.sourceName}
                    </div>
                    <div className="text-xs font-bold text-neutral-900 dark:text-neutral-100 truncate">
                      {activeNote.sourceArticle.title}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {activeNote.sourceArticle.articleId && onOpenArticle && (
                      <button
                        type="button"
                        onClick={async () => {
                          await flushAndCleanupNote(activeNote.id);
                          onOpenArticle(
                            activeNote.sourceArticle!.articleId!,
                            activeNote.sourceArticle!.sourceUrl
                          );
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-amber-500 text-neutral-950 text-[11px] font-extrabold cursor-pointer whitespace-nowrap"
                      >
                        回看原文
                      </button>
                    )}
                    {isSafeHttpUrl(activeNote.sourceArticle.sourceUrl) && (
                      <a
                        href={activeNote.sourceArticle.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label="打开原始网页"
                        className="w-8 h-8 rounded-lg bg-white dark:bg-neutral-800 border border-neutral-200 dark:border-white/10 flex items-center justify-center text-neutral-600 dark:text-neutral-300"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                  </div>
                </div>
              )}

              {/* 统一块级编辑器（严格使用 block.id 作为 React key；已完成 todo 自动收拢到底部折叠区） */}
              {(() => {
                const activeBlocks = activeNote.blocks.filter(
                  (b) => !(b.type === 'todo' && b.checked)
                );
                const completedTodos = activeNote.blocks.filter(
                  (b) => b.type === 'todo' && b.checked
                );

                return (
                  <div className="space-y-3 pt-1">
                    <div className="space-y-1.5">
                      {activeBlocks.map((block, visIdx) => {
                        if (block.type === 'divider') {
                          return (
                            <div key={block.id} className="group flex items-center gap-2 py-2.5">
                              <hr className="flex-1 border-neutral-300/80 dark:border-white/15" />
                              {!editorIsTrash && activeNote.blocks.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    mutateNote(activeNote.id, (n) => ({
                                      ...n,
                                      blocks: n.blocks.filter((b) => b.id !== block.id),
                                    }))
                                  }
                                  aria-label="删除分割线"
                                  className="text-neutral-400 hover:text-rose-500 p-1 cursor-pointer"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          );
                        }

                        const typeClass =
                          block.type === 'title'
                            ? 'text-[22px] font-extrabold leading-snug tracking-tight text-neutral-950 dark:text-white'
                            : block.type === 'heading'
                            ? 'text-[17px] font-bold leading-snug text-neutral-900 dark:text-neutral-100 pt-1'
                            : block.type === 'quote'
                            ? 'text-[15px] leading-relaxed text-neutral-600 dark:text-neutral-300 px-3 py-1.5 rounded-xl border border-black/8 dark:border-white/10 bg-black/[0.03] dark:bg-white/[0.04]'
                            : 'text-[15.5px] leading-[1.65] text-neutral-800 dark:text-neutral-200';

                        const formatClass = [
                          block.bold ? 'font-bold' : '',
                          block.italic ? 'italic' : '',
                          block.highlight
                            ? 'bg-yellow-200/85 dark:bg-yellow-500/30 rounded-md px-1.5 py-0.5'
                            : '',
                        ]
                          .filter(Boolean)
                          .join(' ');

                        return (
                          <div key={block.id} className="flex items-start gap-2">
                            {block.type === 'todo' && (
                              <button
                                type="button"
                                disabled={editorIsTrash}
                                onClick={() => {
                                  triggerHaptic('selection', hapticsEnabled);
                                  mutateNote(activeNote.id, (n) => ({
                                    ...n,
                                    blocks: n.blocks.map((b) =>
                                      b.id === block.id ? { ...b, checked: true } : b
                                    ),
                                  }));
                                }}
                                aria-label="标记为已完成"
                                className="mt-[4px] w-5 h-5 rounded-full flex items-center justify-center shrink-0 cursor-pointer transition-colors"
                              >
                                <span className="w-5 h-5 rounded-full border-2 border-neutral-400 dark:border-neutral-500 hover:border-amber-500" />
                              </button>
                            )}

                            <AutoResizeTextarea
                              value={block.text}
                              readOnly={editorIsTrash}
                              textareaRefCallback={(el) => {
                                if (el) blockTextareaRefs.current.set(block.id, el);
                                else blockTextareaRefs.current.delete(block.id);
                              }}
                              onFocus={() => setActiveBlockId(block.id)}
                              onChange={(val) =>
                                mutateNote(activeNote.id, (n) => ({
                                  ...n,
                                  blocks: n.blocks.map((b) =>
                                    b.id === block.id ? { ...b, text: val } : b
                                  ),
                                }))
                              }
                              onKeyDown={(e) => {
                                if (editorIsTrash) return;
                                if (e.key === 'Enter' && !e.shiftKey) {
                                  e.preventDefault();
                                  const nextType: UnifiedNoteBlockType =
                                    block.type === 'todo' ? 'todo' : 'body';
                                  insertBlockAfter(activeNote.id, block.id, nextType);
                                } else if (e.key === 'Backspace' && block.text === '') {
                                  if (block.type === 'todo') {
                                    e.preventDefault();
                                    mutateNote(activeNote.id, (n) => ({
                                      ...n,
                                      blocks: n.blocks.map((b) =>
                                        b.id === block.id
                                          ? { ...b, type: 'body', checked: undefined }
                                          : b
                                      ),
                                    }));
                                  } else if (activeNote.blocks.length > 1 && visIdx > 0) {
                                    e.preventDefault();
                                    const prevBlk = activeBlocks[visIdx - 1];
                                    mutateNote(activeNote.id, (n) => ({
                                      ...n,
                                      blocks: n.blocks.filter((b) => b.id !== block.id),
                                    }));
                                    if (prevBlk) {
                                      focusBlockById(prevBlk.id);
                                    }
                                  }
                                }
                              }}
                              placeholder={
                                visIdx === 0 && block.type === 'title'
                                  ? '标题'
                                  : block.type === 'todo'
                                  ? '待办事项...'
                                  : '继续书写...'
                              }
                              className={`${typeClass} ${formatClass} placeholder:text-neutral-400/70 dark:placeholder:text-neutral-600`}
                            />

                            {block.type === 'todo' && !editorIsTrash && (
                              <div className="flex items-center shrink-0 mt-0.5">
                                <button
                                  type="button"
                                  disabled={visIdx === 0 || (visIdx === 1 && activeBlocks[0]?.type === 'title')}
                                  onClick={() => moveEditableBlock(activeNote.id, block.id, 'up')}
                                  aria-label="上移待办"
                                  className="w-7 h-7 rounded-lg text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 disabled:opacity-25 flex items-center justify-center cursor-pointer"
                                >
                                  <ChevronUp className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={visIdx === activeBlocks.length - 1}
                                  onClick={() => moveEditableBlock(activeNote.id, block.id, 'down')}
                                  aria-label="下移待办"
                                  className="w-7 h-7 rounded-lg text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 disabled:opacity-25 flex items-center justify-center cursor-pointer"
                                >
                                  <ChevronDown className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {/* 已完成待办自动收拢折叠区 */}
                    {completedTodos.length > 0 && (
                      <div className="pt-2 border-t border-black/10 dark:border-white/10 space-y-2">
                        <button
                          type="button"
                          onClick={() => setShowCompletedTodos((v) => !v)}
                          className="flex items-center gap-1.5 text-xs font-bold text-neutral-500 dark:text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200 cursor-pointer"
                        >
                          {showCompletedTodos ? (
                            <ChevronDown className="w-4 h-4" />
                          ) : (
                            <ChevronRight className="w-4 h-4" />
                          )}
                          <span>已完成 ({completedTodos.length})</span>
                        </button>

                        {showCompletedTodos && (
                          <div className="space-y-1.5 pl-0.5">
                            {completedTodos.map((block) => (
                              <div key={block.id} className="flex items-start gap-2.5">
                                <button
                                  type="button"
                                  disabled={editorIsTrash}
                                  onClick={() => {
                                    triggerHaptic('selection', hapticsEnabled);
                                    mutateNote(activeNote.id, (n) => ({
                                      ...n,
                                      blocks: n.blocks.map((b) =>
                                        b.id === block.id ? { ...b, checked: false } : b
                                      ),
                                    }));
                                  }}
                                  aria-label="取消已完成状态"
                                  className="mt-[4px] w-5 h-5 rounded-full flex items-center justify-center shrink-0 cursor-pointer"
                                >
                                  <span className="w-5 h-5 rounded-full bg-amber-500 text-white flex items-center justify-center">
                                    <Check className="w-3 h-3 stroke-[3]" />
                                  </span>
                                </button>
                                <AutoResizeTextarea
                                  value={block.text}
                                  readOnly={editorIsTrash}
                                  textareaRefCallback={(el) => {
                                    if (el) blockTextareaRefs.current.set(block.id, el);
                                    else blockTextareaRefs.current.delete(block.id);
                                  }}
                                  onFocus={() => setActiveBlockId(block.id)}
                                  onChange={(val) =>
                                    mutateNote(activeNote.id, (n) => ({
                                      ...n,
                                      blocks: n.blocks.map((b) =>
                                        b.id === block.id ? { ...b, text: val } : b
                                      ),
                                    }))
                                  }
                                  onKeyDown={(e) => {
                                    if (editorIsTrash) return;
                                    if (e.key === 'Backspace' && block.text === '') {
                                      e.preventDefault();
                                      mutateNote(activeNote.id, (n) => ({
                                        ...n,
                                        blocks: n.blocks.filter((b) => b.id !== block.id),
                                      }));
                                    }
                                  }}
                                  placeholder="已完成待办..."
                                  className="text-[15px] leading-[1.6] line-through text-neutral-400 dark:text-neutral-500"
                                />
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* 底部可删除标签胶囊区 */}
              {activeNote.labels.length > 0 && (
                <div className="pt-3 flex flex-wrap items-center gap-1.5">
                  {activeNote.labels.map((lb) => (
                    <span
                      key={lb}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-black/[0.06] dark:bg-white/[0.08] text-xs font-semibold text-neutral-700 dark:text-neutral-200"
                    >
                      <span>#{lb}</span>
                      {!editorIsTrash && (
                        <button
                          type="button"
                          onClick={() =>
                            mutateNote(
                              activeNote.id,
                              (n) => ({
                                ...n,
                                labels: n.labels.filter((item) => item !== lb),
                              }),
                              true
                            )
                          }
                          aria-label={`移除标签 ${lb}`}
                          className="text-neutral-400 hover:text-rose-500 cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* 底部防键盘遮挡快捷工具栏（待办、标题/正文、格式、调色板、标签、语音速记、闹钟提醒、关联日期、MD） */}
          {!editorIsTrash && (
            <div className="px-2.5 py-2 border-t border-neutral-200/80 dark:border-white/10 bg-[#F2F2F7]/90 dark:bg-neutral-900/90 backdrop-blur-md flex items-center justify-between gap-1 overflow-x-auto no-scrollbar shrink-0 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
              <div className="flex items-center gap-1 shrink-0">
                {/* 1. 待办清单 */}
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    if (!currentActiveBlock) {
                      insertBlockAfter(activeNote.id, null, 'todo');
                      return;
                    }
                    const nextType: UnifiedNoteBlockType =
                      currentActiveBlock.type === 'todo' ? 'body' : 'todo';
                    mutateNote(activeNote.id, (n) => ({
                      ...n,
                      blocks: n.blocks.map((b) =>
                        b.id === currentActiveBlock.id
                          ? {
                              ...b,
                              type: nextType,
                              checked: nextType === 'todo' ? Boolean(b.checked) : undefined,
                            }
                          : b
                      ),
                    }));
                  }}
                  title="待办清单"
                  aria-label="待办清单"
                  className={`min-h-[38px] px-2.5 rounded-xl flex items-center gap-1 text-xs font-bold cursor-pointer transition-colors ${
                    currentActiveBlock?.type === 'todo'
                      ? 'bg-amber-500 text-neutral-950'
                      : 'bg-white dark:bg-[#1C1C1E] text-neutral-700 dark:text-neutral-200'
                  }`}
                >
                  <CheckSquare className="w-4 h-4" />
                  <span className="hidden sm:inline">待办</span>
                </button>

                {/* 2. 标题 / 正文 */}
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    if (!currentActiveBlock) return;
                    const nextType: UnifiedNoteBlockType =
                      currentActiveBlock.type === 'title'
                        ? 'heading'
                        : currentActiveBlock.type === 'heading'
                        ? 'body'
                        : 'title';
                    mutateNote(activeNote.id, (n) => ({
                      ...n,
                      blocks: n.blocks.map((b) =>
                        b.id === currentActiveBlock.id
                          ? { ...b, type: nextType, checked: undefined }
                          : b
                      ),
                    }));
                  }}
                  title="切换标题 / 副标题 / 正文"
                  aria-label="标题/正文"
                  className={`min-h-[38px] px-2.5 rounded-xl flex items-center gap-1 text-xs font-bold cursor-pointer transition-colors ${
                    currentActiveBlock?.type === 'title' || currentActiveBlock?.type === 'heading'
                      ? 'bg-amber-500 text-neutral-950'
                      : 'bg-white dark:bg-[#1C1C1E] text-neutral-700 dark:text-neutral-200'
                  }`}
                >
                  <Type className="w-4 h-4" />
                  <span>
                    {currentActiveBlock?.type === 'title'
                      ? '大标题'
                      : currentActiveBlock?.type === 'heading'
                      ? '小标题'
                      : '正文'}
                  </span>
                </button>

                {/* 3. 加粗 / 斜体 / 荧光黄高亮 */}
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    if (!currentActiveBlock) return;
                    mutateNote(activeNote.id, (n) => ({
                      ...n,
                      blocks: n.blocks.map((b) =>
                        b.id === currentActiveBlock.id ? { ...b, bold: !b.bold } : b
                      ),
                    }));
                  }}
                  title="加粗"
                  aria-label="加粗"
                  className={`min-h-[38px] min-w-[38px] rounded-xl flex items-center justify-center cursor-pointer transition-colors ${
                    currentActiveBlock?.bold
                      ? 'bg-amber-500 text-neutral-950'
                      : 'bg-white dark:bg-[#1C1C1E] text-neutral-700 dark:text-neutral-200'
                  }`}
                >
                  <Bold className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    if (!currentActiveBlock) return;
                    mutateNote(activeNote.id, (n) => ({
                      ...n,
                      blocks: n.blocks.map((b) =>
                        b.id === currentActiveBlock.id ? { ...b, italic: !b.italic } : b
                      ),
                    }));
                  }}
                  title="斜体"
                  aria-label="斜体"
                  className={`min-h-[38px] min-w-[38px] rounded-xl flex items-center justify-center cursor-pointer transition-colors ${
                    currentActiveBlock?.italic
                      ? 'bg-amber-500 text-neutral-950'
                      : 'bg-white dark:bg-[#1C1C1E] text-neutral-700 dark:text-neutral-200'
                  }`}
                >
                  <Italic className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    if (!currentActiveBlock) return;
                    mutateNote(activeNote.id, (n) => ({
                      ...n,
                      blocks: n.blocks.map((b) =>
                        b.id === currentActiveBlock.id ? { ...b, highlight: !b.highlight } : b
                      ),
                    }));
                  }}
                  title="荧光黄高亮"
                  aria-label="荧光黄高亮"
                  className={`min-h-[38px] min-w-[38px] rounded-xl flex items-center justify-center cursor-pointer transition-colors ${
                    currentActiveBlock?.highlight
                      ? 'bg-yellow-300 text-neutral-950'
                      : 'bg-white dark:bg-[#1C1C1E] text-amber-500'
                  }`}
                >
                  <Highlighter className="w-4 h-4" />
                </button>

                {/* 4. 引用 / 分割线 */}
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    if (!currentActiveBlock) {
                      insertBlockAfter(activeNote.id, null, 'quote');
                      return;
                    }
                    const nextType: UnifiedNoteBlockType =
                      currentActiveBlock.type === 'quote' ? 'body' : 'quote';
                    mutateNote(activeNote.id, (n) => ({
                      ...n,
                      blocks: n.blocks.map((b) =>
                        b.id === currentActiveBlock.id
                          ? { ...b, type: nextType, checked: undefined }
                          : b
                      ),
                    }));
                  }}
                  title="引用段落"
                  aria-label="引用段落"
                  className={`min-h-[38px] min-w-[38px] rounded-xl flex items-center justify-center cursor-pointer transition-colors ${
                    currentActiveBlock?.type === 'quote'
                      ? 'bg-amber-500 text-neutral-950'
                      : 'bg-white dark:bg-[#1C1C1E] text-neutral-700 dark:text-neutral-200'
                  }`}
                >
                  <Quote className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() =>
                    insertBlockAfter(
                      activeNote.id,
                      currentActiveBlock?.id || null,
                      'divider'
                    )
                  }
                  title="插入分割线"
                  aria-label="插入分割线"
                  className="min-h-[38px] min-w-[38px] rounded-xl bg-white dark:bg-[#1C1C1E] text-neutral-700 dark:text-neutral-200 flex items-center justify-center cursor-pointer"
                >
                  <Minus className="w-4 h-4" />
                </button>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                {/* 5. 调色板 (12色) */}
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() =>
                    setColorPickerTarget({ mode: 'single', noteId: activeNote.id })
                  }
                  title="笔记色卡"
                  aria-label="笔记色卡"
                  className="min-h-[38px] min-w-[38px] rounded-xl bg-white dark:bg-[#1C1C1E] text-neutral-700 dark:text-neutral-200 flex items-center justify-center cursor-pointer"
                >
                  <Palette className="w-4 h-4 text-amber-500" />
                </button>

                {/* 6. 多维标签 */}
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    setNewLabelDraft('');
                    setLabelPickerTarget({ mode: 'single', noteId: activeNote.id });
                  }}
                  title="管理标签"
                  aria-label="管理标签"
                  className={`min-h-[38px] min-w-[38px] rounded-xl flex items-center justify-center cursor-pointer ${
                    activeNote.labels.length > 0
                      ? 'bg-amber-500/20 text-amber-700 dark:text-amber-300'
                      : 'bg-white dark:bg-[#1C1C1E] text-neutral-700 dark:text-neutral-200'
                  }`}
                >
                  <Tag className="w-4 h-4" />
                </button>

                {/* 7. 语音速记（仅在浏览器支持 SpeechRecognition 时展示） */}
                {speechSupported && (
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={toggleSpeechDictation}
                    title={isDictating ? '停止语音速记' : '麦克风语音速记'}
                    aria-label={isDictating ? '停止语音速记' : '麦克风语音速记'}
                    className={`min-h-[38px] min-w-[38px] rounded-xl flex items-center justify-center cursor-pointer transition-colors ${
                      isDictating
                        ? 'bg-rose-500 text-white'
                        : 'bg-white dark:bg-[#1C1C1E] text-neutral-700 dark:text-neutral-200'
                    }`}
                  >
                    {isDictating ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                  </button>
                )}

                {/* 8. 绑定日历日期 */}
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setShowDatePickerModal(true)}
                  title="绑定日历日期"
                  aria-label="绑定日历日期"
                  className="min-h-[38px] px-2.5 rounded-xl bg-white dark:bg-[#1C1C1E] text-amber-600 dark:text-amber-400 text-xs font-bold flex items-center gap-1 cursor-pointer"
                >
                  <CalendarDays className="w-3.5 h-3.5" />
                  <span className="hidden md:inline tabular-nums">{activeNote.linkedDate}</span>
                </button>

                {/* 9. 复制 Markdown */}
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={async () => {
                    const ok = await copyTextSafe(noteToMarkdown(activeNote));
                    if (ok) {
                      setCopiedMdFlag(true);
                      flashToast('已复制 Markdown');
                      window.setTimeout(() => setCopiedMdFlag(false), 1500);
                    } else {
                      flashToast('复制失败');
                    }
                  }}
                  title="复制 Markdown"
                  aria-label="复制 Markdown"
                  className="min-h-[38px] px-2.5 rounded-xl bg-amber-500/15 text-amber-700 dark:text-amber-300 text-xs font-bold flex items-center gap-1 cursor-pointer"
                >
                  {copiedMdFlag ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span className="hidden sm:inline">MD</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* 辅助弹窗：新建/重命名自定义文件夹                                        */}
      {/* ===================================================================== */}
      {showFolderModal && (
        <div
          className="fixed inset-0 z-[130] flex items-center justify-center bg-black/50 backdrop-blur-xs p-4"
          onClick={() => setShowFolderModal(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xs rounded-2xl bg-white dark:bg-[#1C1C1E] border border-neutral-200 dark:border-white/15 p-5 space-y-3 shadow-2xl"
          >
            <h4 className="text-sm font-extrabold text-neutral-900 dark:text-white">
              {showFolderModal.mode === 'create' ? '新建文件夹' : '重命名文件夹'}
            </h4>
            <input
              type="text"
              autoFocus
              value={folderNameDraft}
              onChange={(e) => setFolderNameDraft(e.target.value)}
              placeholder="输入文件夹名称..."
              className="w-full px-3 py-2 rounded-xl bg-[#F2F2F7] dark:bg-black/40 border border-neutral-200 dark:border-white/15 text-sm focus:outline-none focus:border-amber-500"
            />
            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowFolderModal(null)}
                className="flex-1 py-2 rounded-xl bg-neutral-100 dark:bg-white/10 text-xs font-bold cursor-pointer"
              >
                取消
              </button>
              <button
                type="button"
                onClick={async () => {
                  const name = folderNameDraft.trim();
                  if (!name) return;
                  if (showFolderModal.mode === 'create') {
                    await createCustomFolderIdb(name);
                    flashToast(`已创建文件夹「${name}」`);
                  } else if (showFolderModal.folderId) {
                    await renameCustomFolderIdb(showFolderModal.folderId, name);
                    flashToast('文件夹已重命名');
                  }
                  await refreshFromIdb();
                  setShowFolderModal(null);
                }}
                className="flex-1 py-2 rounded-xl bg-amber-500 text-neutral-950 text-xs font-extrabold cursor-pointer"
              >
                确定
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* 辅助弹窗：长按 / 更多快捷菜单（置顶、移动、删除/恢复）                    */}
      {/* ===================================================================== */}
      {contextMenuNote && (
        <div
          className="fixed inset-0 z-[130] flex items-end sm:items-center justify-center bg-black/45 backdrop-blur-xs p-3 sm:p-4"
          onClick={() => setContextMenuNote(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#1C1C1E] border border-neutral-200 dark:border-white/15 p-3 space-y-1 shadow-2xl text-sm font-semibold"
          >
            <div className="px-3 py-2 border-b border-neutral-200/70 dark:border-white/10 flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-neutral-500 truncate">
                {contextMenuNote.title || '无标题备忘录'}
              </span>
              <button
                type="button"
                onClick={() => setContextMenuNote(null)}
                className="text-neutral-400 p-1 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {contextMenuNote.folderId === SYSTEM_FOLDER_IDS.TRASH ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    const target = contextMenuNote;
                    setContextMenuNote(null);
                    void handleRestoreNote(target);
                  }}
                  className="w-full px-3 py-3 rounded-xl hover:bg-amber-500/10 text-amber-600 dark:text-amber-400 flex items-center gap-2.5 cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4" />
                  <span>恢复备忘录</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const target = contextMenuNote;
                    setContextMenuNote(null);
                    void handleDeleteOrTrashNote(target);
                  }}
                  className="w-full px-3 py-3 rounded-xl hover:bg-rose-500/10 text-rose-500 flex items-center gap-2.5 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>彻底永久删除</span>
                </button>
              </>
            ) : (
              <>
                {!contextMenuNote.archived && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = contextMenuNote;
                      setContextMenuNote(null);
                      void handleTogglePin(target);
                    }}
                    className="w-full px-3 py-3 rounded-xl hover:bg-neutral-100 dark:hover:bg-white/10 flex items-center gap-2.5 cursor-pointer"
                  >
                    <Pin className="w-4 h-4 text-amber-500" />
                    <span>{contextMenuNote.pinned ? '取消置顶' : '置顶备忘录'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    const target = contextMenuNote;
                    setContextMenuNote(null);
                    setColorPickerTarget({ mode: 'single', noteId: target.id });
                  }}
                  className="w-full px-3 py-3 rounded-xl hover:bg-neutral-100 dark:hover:bg-white/10 flex items-center gap-2.5 cursor-pointer"
                >
                  <Palette className="w-4 h-4 text-amber-500" />
                  <span>更换色卡</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const target = contextMenuNote;
                    setContextMenuNote(null);
                    setNewLabelDraft('');
                    setLabelPickerTarget({ mode: 'single', noteId: target.id });
                  }}
                  className="w-full px-3 py-3 rounded-xl hover:bg-neutral-100 dark:hover:bg-white/10 flex items-center gap-2.5 cursor-pointer"
                >
                  <Tag className="w-4 h-4 text-sky-500" />
                  <span>管理标签</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const target = contextMenuNote;
                    setContextMenuNote(null);
                    openReminderModalForNote(target);
                  }}
                  className="w-full px-3 py-3 rounded-xl hover:bg-neutral-100 dark:hover:bg-white/10 flex items-center gap-2.5 cursor-pointer"
                >
                  <BellRing className="w-4 h-4 text-amber-500" />
                  <span>设置闹钟提醒</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const target = contextMenuNote;
                    setContextMenuNote(null);
                    void handleToggleArchive(target);
                  }}
                  className="w-full px-3 py-3 rounded-xl hover:bg-neutral-100 dark:hover:bg-white/10 flex items-center gap-2.5 cursor-pointer"
                >
                  {contextMenuNote.archived ? (
                    <ArchiveX className="w-4 h-4 text-emerald-500" />
                  ) : (
                    <Archive className="w-4 h-4 text-neutral-500" />
                  )}
                  <span>{contextMenuNote.archived ? '取消归档' : '归档备忘录'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const target = contextMenuNote;
                    setContextMenuNote(null);
                    setMoveTargetNote(target);
                  }}
                  className="w-full px-3 py-3 rounded-xl hover:bg-neutral-100 dark:hover:bg-white/10 flex items-center gap-2.5 cursor-pointer"
                >
                  <FolderInput className="w-4 h-4 text-sky-500" />
                  <span>移动文件夹</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const target = contextMenuNote;
                    setContextMenuNote(null);
                    void handleDeleteOrTrashNote(target);
                  }}
                  className="w-full px-3 py-3 rounded-xl hover:bg-rose-500/10 text-rose-500 flex items-center gap-2.5 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>删除（移入最近删除）</span>
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* 辅助弹窗：移动文件夹选择器                                                */}
      {/* ===================================================================== */}
      {moveTargetNote && (
        <div
          className="fixed inset-0 z-[130] flex items-center justify-center bg-black/50 backdrop-blur-xs p-4"
          onClick={() => setMoveTargetNote(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xs rounded-2xl bg-white dark:bg-[#1C1C1E] border border-neutral-200 dark:border-white/15 p-4 space-y-2 shadow-2xl"
          >
            <div className="flex items-center justify-between pb-1 border-b border-neutral-200/70 dark:border-white/10">
              <h4 className="text-sm font-extrabold">移动至文件夹</h4>
              <button
                type="button"
                onClick={() => setMoveTargetNote(null)}
                className="text-neutral-400 p-1 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-1 max-h-64 overflow-y-auto">
              {folders
                .filter(
                  (f) =>
                    f.id !== SYSTEM_FOLDER_IDS.ALL &&
                    f.id !== SYSTEM_FOLDER_IDS.TRASH
                )
                .map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => {
                      const note = moveTargetNote;
                      setMoveTargetNote(null);
                      void handleMoveToFolder(note, f.id);
                    }}
                    className={`w-full px-3 py-2.5 rounded-xl flex items-center justify-between text-xs font-bold cursor-pointer ${
                      moveTargetNote.folderId === f.id
                        ? 'bg-amber-500/18 text-amber-600 dark:text-amber-400'
                        : 'hover:bg-neutral-100 dark:hover:bg-white/10'
                    }`}
                  >
                    <span className="flex items-center gap-2 truncate">
                      <Folder className="w-4 h-4 text-amber-500" />
                      <span className="truncate">{f.name}</span>
                    </span>
                    {moveTargetNote.folderId === f.id && <Check className="w-4 h-4" />}
                  </button>
                ))}
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* 辅助弹窗：绑定/修改关联日历日期                                            */}
      {/* ===================================================================== */}
      {showDatePickerModal && activeNote && (
        <div
          className="fixed inset-0 z-[130] flex items-center justify-center bg-black/50 backdrop-blur-xs p-4"
          onClick={() => setShowDatePickerModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xs rounded-2xl bg-white dark:bg-[#1C1C1E] border border-neutral-200 dark:border-white/15 p-4 space-y-3 shadow-2xl"
          >
            <h4 className="text-sm font-extrabold">关联日历日期</h4>
            <input
              type="date"
              value={activeNote.linkedDate}
              onChange={(e) => {
                const nextDate = e.target.value;
                if (/^\d{4}-\d{2}-\d{2}$/.test(nextDate)) {
                  mutateNote(
                    activeNote.id,
                    (n) => ({ ...n, linkedDate: nextDate }),
                    true
                  );
                }
              }}
              className="w-full px-3 py-2 rounded-xl bg-[#F2F2F7] dark:bg-black/40 border border-neutral-200 dark:border-white/15 text-sm font-mono tabular-nums focus:outline-none focus:border-amber-500"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  mutateNote(
                    activeNote.id,
                    (n) => ({ ...n, linkedDate: toDateString(new Date()) }),
                    true
                  );
                }}
                className="px-3 py-1.5 rounded-xl bg-neutral-100 dark:bg-white/10 text-xs font-bold cursor-pointer"
              >
                设为今天
              </button>
              <button
                type="button"
                onClick={() => setShowDatePickerModal(false)}
                className="px-4 py-1.5 rounded-xl bg-amber-500 text-neutral-950 text-xs font-extrabold cursor-pointer"
              >
                完成
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* 辅助弹窗：Android 兼容双通道备份与恢复（下载/复制 + 上传/粘贴）             */}
      {/* ===================================================================== */}
      {showBackupModal && (
        <div
          className="fixed inset-0 z-[130] flex items-center justify-center bg-black/55 backdrop-blur-xs p-3 sm:p-4"
          onClick={() => setShowBackupModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg max-h-[88dvh] overflow-y-auto rounded-2xl bg-white dark:bg-[#1C1C1E] border border-neutral-200 dark:border-white/15 p-4 sm:p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between pb-2 border-b border-neutral-200/70 dark:border-white/10">
              <h4 className="text-base font-extrabold text-neutral-900 dark:text-white">
                全局数据备份与恢复（备忘录 + 学习记录）
              </h4>
              <button
                type="button"
                onClick={() => setShowBackupModal(false)}
                className="p-1.5 rounded-lg text-neutral-400 hover:bg-neutral-100 dark:hover:bg-white/10 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* 导出双通道 */}
            <div className="space-y-2">
              <div className="text-xs font-bold text-neutral-500 dark:text-neutral-400">
                导出备份（UTF-8 分片 Base64 安全导出，兼容 Android 9–15）
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    const exp = await exportGlobalLearningAndNotesBackupJson();
                    setBackupJsonPreview(exp.jsonText);
                    const res = await exportJsonBackupSafe(
                      exp.jsonText,
                      buildCalendarBackupFilename()
                    );
                    flashToast(
                      res.ok
                        ? `${res.message}（备忘录 ${exp.noteCount} · 错题 ${exp.mistakeCount}）`
                        : res.message
                    );
                  }}
                  className="min-h-[42px] px-3 py-2 rounded-xl bg-amber-500 text-neutral-950 text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  <span>下载 .json 备份文件</span>
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const exp = await exportGlobalLearningAndNotesBackupJson();
                    setBackupJsonPreview(exp.jsonText);
                    const ok = await copyTextSafe(exp.jsonText);
                    flashToast(
                      ok
                        ? `已复制全局备份 JSON（备忘录 ${exp.noteCount} 条 · 错题 ${exp.mistakeCount} 道）`
                        : '复制失败，请手动全选文本框复制'
                    );
                  }}
                  className="min-h-[42px] px-3 py-2 rounded-xl bg-[#F2F2F7] dark:bg-white/10 text-neutral-900 dark:text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Copy className="w-4 h-4 text-amber-500" />
                  <span>一键复制完整 JSON</span>
                </button>
              </div>
              <textarea
                readOnly
                rows={3}
                value={backupJsonPreview}
                onFocus={(e) => e.currentTarget.select()}
                className="w-full p-2.5 rounded-xl bg-[#F2F2F7] dark:bg-black/40 border border-neutral-200 dark:border-white/10 text-[11px] font-mono text-neutral-600 dark:text-neutral-300 focus:outline-none"
              />
            </div>

            {/* 恢复双通道 */}
            <div className="space-y-2 pt-2 border-t border-neutral-200/70 dark:border-white/10">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-neutral-500 dark:text-neutral-400">
                  恢复备份（兼容全局备份与历史备忘录格式，幂等合并）
                </span>
                <button
                  type="button"
                  disabled={backupBusy}
                  onClick={async () => {
                    const picked = await pickJsonFileText();
                    if (!picked) return;
                    setBackupBusy(true);
                    try {
                      const res = await importGlobalLearningAndNotesBackupJson(picked.text);
                      flashToast(res.message);
                      if (res.ok) {
                        await refreshFromIdb();
                        setShowBackupModal(false);
                      }
                    } finally {
                      setBackupBusy(false);
                    }
                  }}
                  className="px-3 py-1.5 rounded-xl bg-neutral-900 dark:bg-white text-white dark:text-neutral-900 text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>上传 .json 文件</span>
                </button>
              </div>

              <textarea
                rows={4}
                value={restoreJsonInput}
                onChange={(e) => setRestoreJsonInput(e.target.value)}
                placeholder="或者在此直接粘贴完整 JSON 备份文本..."
                className="w-full p-2.5 rounded-xl bg-[#F2F2F7] dark:bg-black/40 border border-neutral-200 dark:border-white/15 text-xs font-mono focus:outline-none focus:border-amber-500"
              />

              <button
                type="button"
                disabled={backupBusy || !restoreJsonInput.trim()}
                onClick={async () => {
                  setBackupBusy(true);
                  try {
                    const res = await importGlobalLearningAndNotesBackupJson(restoreJsonInput);
                    flashToast(res.message);
                    if (res.ok) {
                      await refreshFromIdb();
                      setShowBackupModal(false);
                    }
                  } finally {
                    setBackupBusy(false);
                  }
                }}
                className="w-full min-h-[42px] py-2 rounded-xl bg-amber-500 disabled:opacity-45 text-neutral-950 text-xs font-extrabold cursor-pointer"
              >
                粘贴 JSON 导入并合并
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* 辅助弹窗：12 色护眼调色板选择器（条件渲染，关闭即卸载）                    */}
      {/* ===================================================================== */}
      {colorPickerTarget && (() => {
        const singleNote =
          colorPickerTarget.mode === 'single'
            ? notes.find((n) => n.id === colorPickerTarget.noteId) || null
            : null;
        return (
          <div
            className="fixed inset-0 z-[130] flex items-end sm:items-center justify-center bg-black/45 backdrop-blur-xs p-3 sm:p-4"
            onClick={() => setColorPickerTarget(null)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#1C1C1E] border border-neutral-200 dark:border-white/15 p-4 space-y-3 shadow-2xl"
            >
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-extrabold">
                  {colorPickerTarget.mode === 'batch'
                    ? `批量更换色卡（${selectedNotesList.length} 项）`
                    : '选择备忘录色卡'}
                </h4>
                <button
                  type="button"
                  onClick={() => setColorPickerTarget(null)}
                  className="text-neutral-400 p-1 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-4 gap-2.5">
                {NOTE_COLOR_PALETTE.map((swatch) => {
                  const isCurrent = singleNote?.color === swatch.id;
                  return (
                    <button
                      key={swatch.id}
                      type="button"
                      onClick={() => {
                        if (colorPickerTarget.mode === 'batch') {
                          void handleBatchApplyColor(swatch.id);
                        } else if (singleNote) {
                          mutateNote(
                            singleNote.id,
                            (n) => ({ ...n, color: swatch.id }),
                            true
                          );
                          setColorPickerTarget(null);
                          flashToast(`已切换为「${swatch.name}」`);
                        }
                      }}
                      className="flex flex-col items-center gap-1 p-1.5 rounded-xl hover:bg-neutral-100 dark:hover:bg-white/10 cursor-pointer"
                    >
                      <span
                        style={{ backgroundColor: swatch.swatchHex }}
                        className={`w-9 h-9 rounded-full border flex items-center justify-center shadow-2xs ${
                          isCurrent
                            ? 'border-amber-500 ring-2 ring-amber-500'
                            : 'border-neutral-300 dark:border-white/25'
                        }`}
                      >
                        {isCurrent && <Check className="w-4 h-4 text-neutral-900" />}
                      </span>
                      <span className="text-[11px] font-medium text-neutral-600 dark:text-neutral-300">
                        {swatch.name}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        );
      })()}

      {/* ===================================================================== */}
      {/* 辅助弹窗：多维标签编辑器（支持新建 + 勾选已有标签 + IME 保护）             */}
      {/* ===================================================================== */}
      {labelPickerTarget && (() => {
        const singleNote =
          labelPickerTarget.mode === 'single'
            ? notes.find((n) => n.id === labelPickerTarget.noteId) || null
            : null;
        const handleSubmitNewLabel = () => {
          const clean = newLabelDraft.trim().slice(0, 24);
          if (!clean) return;
          if (labelPickerTarget.mode === 'batch') {
            void handleBatchToggleLabel(clean);
          } else if (singleNote) {
            mutateNote(
              singleNote.id,
              (n) => ({
                ...n,
                labels: Array.from(new Set([...n.labels, clean])),
              }),
              true
            );
          }
          setNewLabelDraft('');
        };

        return (
          <div
            className="fixed inset-0 z-[130] flex items-end sm:items-center justify-center bg-black/45 backdrop-blur-xs p-3 sm:p-4"
            onClick={() => setLabelPickerTarget(null)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#1C1C1E] border border-neutral-200 dark:border-white/15 p-4 space-y-3 shadow-2xl"
            >
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-extrabold">
                  {labelPickerTarget.mode === 'batch'
                    ? `批量管理标签（${selectedNotesList.length} 项）`
                    : '管理备忘录标签'}
                </h4>
                <button
                  type="button"
                  onClick={() => setLabelPickerTarget(null)}
                  className="text-neutral-400 p-1 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="text"
                  autoFocus
                  value={newLabelDraft}
                  onChange={(e) => setNewLabelDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleSubmitNewLabel();
                    }
                  }}
                  placeholder="输入新标签名称..."
                  className="flex-1 px-3 py-2 rounded-xl bg-[#F2F2F7] dark:bg-black/40 border border-neutral-200 dark:border-white/15 text-sm focus:outline-none focus:border-amber-500"
                />
                <button
                  type="button"
                  onClick={handleSubmitNewLabel}
                  disabled={!newLabelDraft.trim()}
                  className="px-3.5 py-2 rounded-xl bg-amber-500 disabled:opacity-40 text-neutral-950 text-xs font-extrabold cursor-pointer shrink-0"
                >
                  添加
                </button>
              </div>

              {allAvailableLabels.length > 0 && (
                <div className="space-y-1 max-h-56 overflow-y-auto pt-1">
                  {allAvailableLabels.map((lb) => {
                    const checked =
                      labelPickerTarget.mode === 'batch'
                        ? selectedNotesList.every((n) => n.labels.includes(lb))
                        : Boolean(singleNote?.labels.includes(lb));
                    return (
                      <button
                        key={lb}
                        type="button"
                        onClick={() => {
                          if (labelPickerTarget.mode === 'batch') {
                            void handleBatchToggleLabel(lb);
                          } else if (singleNote) {
                            mutateNote(
                              singleNote.id,
                              (n) => ({
                                ...n,
                                labels: n.labels.includes(lb)
                                  ? n.labels.filter((item) => item !== lb)
                                  : [...n.labels, lb],
                              }),
                              true
                            );
                          }
                        }}
                        className="w-full px-3 py-2.5 rounded-xl hover:bg-neutral-100 dark:hover:bg-white/10 flex items-center justify-between text-xs font-semibold cursor-pointer"
                      >
                        <span className="flex items-center gap-2 truncate">
                          <Tag className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                          <span className="truncate">#{lb}</span>
                        </span>
                        <span
                          className={`w-5 h-5 rounded-md border flex items-center justify-center ${
                            checked
                              ? 'bg-amber-500 border-amber-500 text-neutral-950'
                              : 'border-neutral-300 dark:border-white/25'
                          }`}
                        >
                          {checked && <Check className="w-3 h-3 stroke-[3]" />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* ===================================================================== */}
      {/* 辅助弹窗：闹钟提醒选择器（同步 linkedDate 并联动主日历高亮标识）           */}
      {/* ===================================================================== */}
      {reminderModalNoteId && (() => {
        const targetNote = notes.find((n) => n.id === reminderModalNoteId) || null;
        if (!targetNote) return null;

        const saveReminderTimestamp = (ts: number | null) => {
          if (ts === null) {
            mutateNote(targetNote.id, (n) => ({ ...n, reminderAt: null }), true);
            setReminderModalNoteId(null);
            flashToast('已清除提醒');
            return;
          }
          const syncedDate = toDateString(new Date(ts));
          mutateNote(
            targetNote.id,
            (n) => ({ ...n, reminderAt: ts, linkedDate: syncedDate }),
            true
          );
          setReminderModalNoteId(null);
          flashToast(`已设置提醒并同步至日历 ${syncedDate}`);
        };

        return (
          <div
            className="fixed inset-0 z-[130] flex items-center justify-center bg-black/50 backdrop-blur-xs p-4"
            onClick={() => setReminderModalNoteId(null)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-xs rounded-2xl bg-white dark:bg-[#1C1C1E] border border-neutral-200 dark:border-white/15 p-4 space-y-3 shadow-2xl"
            >
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-extrabold flex items-center gap-1.5">
                  <BellRing className="w-4 h-4 text-amber-500" />
                  <span>闹钟提醒</span>
                </h4>
                <button
                  type="button"
                  onClick={() => setReminderModalNoteId(null)}
                  className="text-neutral-400 p-1 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-2">
                <input
                  type="date"
                  value={reminderDateDraft}
                  onChange={(e) => setReminderDateDraft(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[#F2F2F7] dark:bg-black/40 border border-neutral-200 dark:border-white/15 text-sm font-mono tabular-nums focus:outline-none focus:border-amber-500"
                />
                <input
                  type="time"
                  value={reminderTimeDraft}
                  onChange={(e) => setReminderTimeDraft(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[#F2F2F7] dark:bg-black/40 border border-neutral-200 dark:border-white/15 text-sm font-mono tabular-nums focus:outline-none focus:border-amber-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-1.5 text-xs">
                <button
                  type="button"
                  onClick={() => saveReminderTimestamp(Date.now() + 3600_000)}
                  className="py-1.5 rounded-xl bg-neutral-100 dark:bg-white/10 font-bold cursor-pointer"
                >
                  1 小时后
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const tomorrow = new Date();
                    tomorrow.setDate(tomorrow.getDate() + 1);
                    tomorrow.setHours(9, 0, 0, 0);
                    saveReminderTimestamp(tomorrow.getTime());
                  }}
                  className="py-1.5 rounded-xl bg-neutral-100 dark:bg-white/10 font-bold cursor-pointer"
                >
                  明早 09:00
                </button>
              </div>

              <div className="flex items-center justify-between gap-2 pt-1">
                {targetNote.reminderAt !== null ? (
                  <button
                    type="button"
                    onClick={() => saveReminderTimestamp(null)}
                    className="px-3 py-1.5 rounded-xl bg-rose-500/12 text-rose-500 text-xs font-bold cursor-pointer"
                  >
                    清除提醒
                  </button>
                ) : (
                  <div />
                )}
                <button
                  type="button"
                  onClick={() => {
                    if (!/^\d{4}-\d{2}-\d{2}$/.test(reminderDateDraft)) return;
                    const [yy, mm, dd] = reminderDateDraft.split('-').map(Number);
                    const [hh = 9, min = 0] = reminderTimeDraft.split(':').map(Number);
                    const targetTs = new Date(yy, mm - 1, dd, hh, min, 0, 0).getTime();
                    if (Number.isFinite(targetTs)) {
                      saveReminderTimestamp(targetTs);
                    }
                  }}
                  className="px-4 py-1.5 rounded-xl bg-amber-500 text-neutral-950 text-xs font-extrabold cursor-pointer"
                >
                  保存提醒
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
