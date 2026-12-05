import {
  openAppDB,
  STORE_NOTES,
  STORE_NOTE_FOLDERS,
  STORE_NOTES_WORKSPACE,
  safeJsonParse,
  stripUnsafeKeysDeep,
} from './offlineDb';
import { toDateString } from './dateUtils';

export type UnifiedNoteBlockType =
  | 'title'
  | 'heading'
  | 'body'
  | 'todo'
  | 'quote'
  | 'divider';

export interface UnifiedNoteBlock {
  id: string;
  type: UnifiedNoteBlockType;
  text: string;
  checked?: boolean;
  bold?: boolean;
  italic?: boolean;
  highlight?: boolean;
}

export type NoteColorId =
  | 'default'
  | 'coral'
  | 'peach'
  | 'sand'
  | 'mint'
  | 'sage'
  | 'fog'
  | 'storm'
  | 'dusk'
  | 'blossom'
  | 'clay'
  | 'chalk';

export interface NoteColorConfig {
  id: NoteColorId;
  name: string;
  swatchHex: string;
  cardBgClass: string;
  cardBorderClass: string;
  editorBgClass: string;
}

export const NOTE_COLOR_PALETTE: NoteColorConfig[] = [
  {
    id: 'default',
    name: '纯白',
    swatchHex: '#FFFFFF',
    cardBgClass: 'bg-white dark:bg-[#1C1C1E]',
    cardBorderClass: 'border-neutral-200/80 dark:border-white/10',
    editorBgClass: 'bg-white dark:bg-[#1C1C1E]',
  },
  {
    id: 'coral',
    name: '珊瑚红',
    swatchHex: '#FAAFA8',
    cardBgClass: 'bg-[#FFF1F0] dark:bg-[#3A2220]',
    cardBorderClass: 'border-[#F7CBC6] dark:border-[#633834]',
    editorBgClass: 'bg-[#FFF5F4] dark:bg-[#2F1B1A]',
  },
  {
    id: 'peach',
    name: '落日橙',
    swatchHex: '#F39F76',
    cardBgClass: 'bg-[#FFF4E5] dark:bg-[#3B2A1A]',
    cardBorderClass: 'border-[#F7D7AD] dark:border-[#66482B]',
    editorBgClass: 'bg-[#FFF7EC] dark:bg-[#302216]',
  },
  {
    id: 'sand',
    name: '柠檬黄',
    swatchHex: '#FFF8B8',
    cardBgClass: 'bg-[#FEF9E3] dark:bg-[#383219]',
    cardBorderClass: 'border-[#F2E3A0] dark:border-[#605528]',
    editorBgClass: 'bg-[#FFFBEF] dark:bg-[#2D2815]',
  },
  {
    id: 'mint',
    name: '薄荷绿',
    swatchHex: '#E2F6D3',
    cardBgClass: 'bg-[#ECF9F0] dark:bg-[#1D3528]',
    cardBorderClass: 'border-[#BDE6CC] dark:border-[#315B44]',
    editorBgClass: 'bg-[#F2FBF5] dark:bg-[#172B20]',
  },
  {
    id: 'sage',
    name: '青瓷绿',
    swatchHex: '#B4DDD3',
    cardBgClass: 'bg-[#E8F6F3] dark:bg-[#1A3330]',
    cardBorderClass: 'border-[#B5DFD7] dark:border-[#2C5852]',
    editorBgClass: 'bg-[#EFF9F7] dark:bg-[#152A27]',
  },
  {
    id: 'fog',
    name: '雾霾蓝',
    swatchHex: '#D4E4ED',
    cardBgClass: 'bg-[#EDF4FC] dark:bg-[#1E2C3C]',
    cardBorderClass: 'border-[#C3D8F4] dark:border-[#344D69]',
    editorBgClass: 'bg-[#F3F8FE] dark:bg-[#182330]',
  },
  {
    id: 'storm',
    name: '深海蓝',
    swatchHex: '#AECCDC',
    cardBgClass: 'bg-[#EAEFF9] dark:bg-[#1F273B]',
    cardBorderClass: 'border-[#C0CCE9] dark:border-[#364466]',
    editorBgClass: 'bg-[#F1F4FB] dark:bg-[#192030]',
  },
  {
    id: 'dusk',
    name: '薰衣草紫',
    swatchHex: '#D3BFDB',
    cardBgClass: 'bg-[#F3EEFA] dark:bg-[#2C223B]',
    cardBorderClass: 'border-[#D7C6EE] dark:border-[#4D3B68]',
    editorBgClass: 'bg-[#F7F3FC] dark:bg-[#241B30]',
  },
  {
    id: 'blossom',
    name: '樱花粉',
    swatchHex: '#F6E2DD',
    cardBgClass: 'bg-[#FCEFF5] dark:bg-[#39222E]',
    cardBorderClass: 'border-[#F1C6DA] dark:border-[#633950]',
    editorBgClass: 'bg-[#FDF4F8] dark:bg-[#2E1B25]',
  },
  {
    id: 'clay',
    name: '暖陶褐',
    swatchHex: '#E9E3D4',
    cardBgClass: 'bg-[#F5EFEA] dark:bg-[#312822]',
    cardBorderClass: 'border-[#DFD0C3] dark:border-[#57463B]',
    editorBgClass: 'bg-[#F9F5F1] dark:bg-[#28201B]',
  },
  {
    id: 'chalk',
    name: '浅岩灰',
    swatchHex: '#EFEFF1',
    cardBgClass: 'bg-[#F3F4F6] dark:bg-[#26272B]',
    cardBorderClass: 'border-[#DCDEE3] dark:border-[#41434A]',
    editorBgClass: 'bg-[#F7F8FA] dark:bg-[#202124]',
  },
];

export const NOTE_COLOR_MAP: Record<NoteColorId, NoteColorConfig> = NOTE_COLOR_PALETTE.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<NoteColorId, NoteColorConfig>
);

export function getNoteColorConfig(color?: string): NoteColorConfig {
  if (color && color in NOTE_COLOR_MAP) {
    return NOTE_COLOR_MAP[color as NoteColorId];
  }
  return NOTE_COLOR_MAP.default;
}

export interface NoteSourceArticle {
  title: string;
  sourceName: string;
  sourceUrl: string;
  articleId?: string;
}

export interface UnifiedNote {
  id: string;
  folderId: string;
  prevFolderId?: string;
  title: string;
  blocks: UnifiedNoteBlock[];
  pinned: boolean;
  linkedDate: string;
  color: NoteColorId;
  labels: string[];
  reminderAt: number | null;
  archived: boolean;
  sourceArticle?: NoteSourceArticle;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number;
}

export interface UnifiedNoteFolder {
  id: string;
  name: string;
  isSystem?: boolean;
  createdAt: number;
}

export interface NoteOpenIntent {
  type: 'folders' | 'list' | 'edit' | 'create';
  folderId?: string;
  noteId?: string;
  linkedDate?: string;
  seq: number;
}

export const SYSTEM_FOLDER_IDS = {
  ALL: 'all',
  DAILY: 'daily',
  EXCERPTS: 'excerpts',
  TRASH: 'trash',
} as const;

export const SMART_ARCHIVE_FOLDER_ID = '__archived__';

export const SYSTEM_NOTE_FOLDERS: UnifiedNoteFolder[] = [
  { id: SYSTEM_FOLDER_IDS.ALL, name: '全部备忘录', isSystem: true, createdAt: 1 },
  { id: SYSTEM_FOLDER_IDS.DAILY, name: '日常随笔', isSystem: true, createdAt: 2 },
  { id: SYSTEM_FOLDER_IDS.EXCERPTS, name: '研读摘录', isSystem: true, createdAt: 3 },
  { id: SYSTEM_FOLDER_IDS.TRASH, name: '最近删除', isSystem: true, createdAt: 4 },
];

const SYSTEM_FOLDER_ID_SET = new Set<string>([
  SYSTEM_FOLDER_IDS.ALL,
  SYSTEM_FOLDER_IDS.DAILY,
  SYSTEM_FOLDER_IDS.EXCERPTS,
  SYSTEM_FOLDER_IDS.TRASH,
]);

const SYSTEM_FOLDER_NAME_MAP: Record<string, string> = {
  [SYSTEM_FOLDER_IDS.ALL]: '全部备忘录',
  [SYSTEM_FOLDER_IDS.DAILY]: '日常随笔',
  [SYSTEM_FOLDER_IDS.EXCERPTS]: '研读摘录',
  [SYSTEM_FOLDER_IDS.TRASH]: '最近删除',
  [SMART_ARCHIVE_FOLDER_ID]: '已归档',
};

const TRASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const LEGACY_MIGRATION_FLAG = 'smartcal_notes_v3_migrated';

export function isSystemNoteFolder(folderId: string): boolean {
  return SYSTEM_FOLDER_ID_SET.has(folderId);
}

export function makeNoteEntityId(prefix: 'note' | 'blk' | 'folder' = 'note'): string {
  const rand = Math.random().toString(36).slice(2, 7);
  return `${prefix}-${Date.now()}-${rand}`;
}

export function deriveNoteTitle(blocks: UnifiedNoteBlock[]): string {
  for (const blk of blocks) {
    if (blk.type === 'divider') continue;
    const trimmed = blk.text.trim();
    if (trimmed.length > 0) {
      return trimmed.slice(0, 40);
    }
  }
  return '';
}

export function getNotePreviewText(note: UnifiedNote): string {
  const firstNonEmptyIdx = note.blocks.findIndex(
    (b) => b.type !== 'divider' && b.text.trim().length > 0
  );
  const parts: string[] = [];
  note.blocks.forEach((b, idx) => {
    if (b.type === 'divider') return;
    if (idx === firstNonEmptyIdx && note.title && b.text.trim().startsWith(note.title)) {
      const rest = b.text.trim().slice(note.title.length).trim();
      if (rest) parts.push(rest);
      return;
    }
    const t = b.text.trim();
    if (!t) return;
    parts.push(b.type === 'todo' ? `${b.checked ? '☑' : '☐'} ${t}` : t);
  });
  if (parts.length === 0 && note.sourceArticle) {
    return `${note.sourceArticle.sourceName} · ${note.sourceArticle.title}`;
  }
  return parts.join(' ').slice(0, 180);
}

export function isNoteEffectivelyEmpty(note: UnifiedNote): boolean {
  if (note.sourceArticle) return false;
  if (Array.isArray(note.labels) && note.labels.length > 0) return false;
  if (typeof note.reminderAt === 'number' && Number.isFinite(note.reminderAt)) return false;
  return note.blocks.every((b) => b.text.trim().length === 0);
}

export function createBlankUnifiedNote(options?: {
  folderId?: string;
  linkedDate?: string;
  initialTodo?: boolean;
  color?: NoteColorId;
}): UnifiedNote {
  const now = Date.now();
  const folderId =
    options?.folderId &&
    options.folderId !== SYSTEM_FOLDER_IDS.ALL &&
    options.folderId !== SYSTEM_FOLDER_IDS.TRASH &&
    options.folderId !== SMART_ARCHIVE_FOLDER_ID
      ? options.folderId
      : SYSTEM_FOLDER_IDS.DAILY;
  const linkedDate =
    options?.linkedDate && /^\d{4}-\d{2}-\d{2}$/.test(options.linkedDate)
      ? options.linkedDate
      : toDateString(new Date());

  const firstBlock: UnifiedNoteBlock = {
    id: makeNoteEntityId('blk'),
    type: options?.initialTodo ? 'todo' : 'title',
    text: '',
    ...(options?.initialTodo ? { checked: false } : {}),
  };

  return {
    id: `note-${now}-${Math.random().toString(36).slice(2, 6)}`,
    folderId,
    title: '',
    blocks: [firstBlock],
    pinned: false,
    linkedDate,
    color: options?.color && options.color in NOTE_COLOR_MAP ? options.color : 'default',
    labels: [],
    reminderAt: null,
    archived: false,
    createdAt: now,
    updatedAt: now,
  };
}

export function normalizeUnifiedNote(raw: Partial<UnifiedNote>): UnifiedNote {
  const now = Date.now();
  const blocks: UnifiedNoteBlock[] =
    Array.isArray(raw.blocks) && raw.blocks.length > 0
      ? raw.blocks.map((b, idx) => {
          const allowedTypes: UnifiedNoteBlockType[] = [
            'title',
            'heading',
            'body',
            'todo',
            'quote',
            'divider',
          ];
          const bType = allowedTypes.includes(b?.type as UnifiedNoteBlockType)
            ? (b.type as UnifiedNoteBlockType)
            : idx === 0
            ? 'title'
            : 'body';
          return {
            id: typeof b?.id === 'string' && b.id ? b.id : makeNoteEntityId('blk'),
            type: bType,
            text: typeof b?.text === 'string' ? b.text : '',
            checked: bType === 'todo' ? Boolean(b?.checked) : undefined,
            bold: Boolean(b?.bold) || undefined,
            italic: Boolean(b?.italic) || undefined,
            highlight: Boolean(b?.highlight) || undefined,
          };
        })
      : [{ id: makeNoteEntityId('blk'), type: 'title', text: '' }];

  const safeFolderId =
    typeof raw.folderId === 'string' &&
    raw.folderId &&
    raw.folderId !== SYSTEM_FOLDER_IDS.ALL &&
    raw.folderId !== SMART_ARCHIVE_FOLDER_ID
      ? raw.folderId
      : SYSTEM_FOLDER_IDS.DAILY;

  const safeLinkedDate =
    typeof raw.linkedDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.linkedDate)
      ? raw.linkedDate
      : toDateString(new Date(typeof raw.createdAt === 'number' ? raw.createdAt : now));

  const safeColor: NoteColorId =
    typeof raw.color === 'string' && raw.color in NOTE_COLOR_MAP
      ? (raw.color as NoteColorId)
      : 'default';

  const safeLabels: string[] = Array.isArray(raw.labels)
    ? Array.from(
        new Set(
          raw.labels
            .filter((l): l is string => typeof l === 'string')
            .map((l) => l.trim().slice(0, 24))
            .filter(Boolean)
        )
      )
    : [];

  const safeReminderAt: number | null =
    typeof raw.reminderAt === 'number' && Number.isFinite(raw.reminderAt) && raw.reminderAt > 0
      ? raw.reminderAt
      : null;

  const safeArchived = safeFolderId === SYSTEM_FOLDER_IDS.TRASH ? false : Boolean(raw.archived);

  const src = raw.sourceArticle;
  const sourceArticle: NoteSourceArticle | undefined =
    src && typeof src.title === 'string' && typeof src.sourceName === 'string'
      ? {
          title: src.title,
          sourceName: src.sourceName,
          sourceUrl: typeof src.sourceUrl === 'string' ? src.sourceUrl : '',
          articleId: typeof src.articleId === 'string' ? src.articleId : undefined,
        }
      : undefined;

  const title = deriveNoteTitle(blocks);
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : `note-${now}-${Math.random().toString(36).slice(2, 6)}`,
    folderId: safeFolderId,
    prevFolderId: typeof raw.prevFolderId === 'string' ? raw.prevFolderId : undefined,
    title,
    blocks,
    pinned: safeArchived || safeFolderId === SYSTEM_FOLDER_IDS.TRASH ? false : Boolean(raw.pinned),
    linkedDate: safeLinkedDate,
    color: safeColor,
    labels: safeLabels,
    reminderAt: safeReminderAt,
    archived: safeArchived,
    ...(sourceArticle ? { sourceArticle } : {}),
    createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : now,
    updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : now,
    ...(safeFolderId === SYSTEM_FOLDER_IDS.TRASH
      ? { deletedAt: typeof raw.deletedAt === 'number' ? raw.deletedAt : now }
      : {}),
  };
}

export function noteToMarkdown(note: UnifiedNote): string {
  const lines: string[] = [];
  note.blocks.forEach((b, idx) => {
    let txt = b.text;
    if (b.bold && txt.trim()) txt = `**${txt}**`;
    if (b.italic && txt.trim()) txt = `*${txt}*`;
    switch (b.type) {
      case 'title':
        lines.push(`# ${txt}`);
        if (idx === 0 && note.linkedDate) {
          lines.push(`> 关联日期：${note.linkedDate}`);
        }
        break;
      case 'heading':
        lines.push(`## ${txt}`);
        break;
      case 'todo':
        lines.push(`- [${b.checked ? 'x' : ' '}] ${txt}`);
        break;
      case 'quote':
        lines.push(`> ${txt}`);
        break;
      case 'divider':
        lines.push('---');
        break;
      default:
        lines.push(txt);
        break;
    }
  });
  if (note.sourceArticle) {
    lines.push(
      '',
      `> 来源：《${note.sourceArticle.sourceName}》 · ${note.sourceArticle.title}`,
      ...(note.sourceArticle.sourceUrl ? [`> 原文：${note.sourceArticle.sourceUrl}`] : [])
    );
  }
  return lines.join('\n').trim();
}

export function emitNotesUpdated(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('notes-updated'));
  }
}

async function idbReadAll<T>(storeName: string): Promise<T[]> {
  const db = await openAppDB();
  if (!db || !db.objectStoreNames.contains(storeName)) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => resolve(Array.isArray(req.result) ? (req.result as T[]) : []);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

async function idbPutOne<T>(storeName: string, record: T): Promise<boolean> {
  const db = await openAppDB();
  if (!db || !db.objectStoreNames.contains(storeName)) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).put(record);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

async function idbDeleteOne(storeName: string, id: string): Promise<boolean> {
  const db = await openAppDB();
  if (!db || !db.objectStoreNames.contains(storeName)) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).delete(id);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

interface LegacyBlockLike {
  id?: string;
  type?: string;
  text?: string;
  checked?: boolean;
  highlight?: string;
  detailsText?: string;
  tableData?: string[][];
}

interface LegacyNoteLike {
  id?: string;
  title?: string;
  blocks?: LegacyBlockLike[];
  folderId?: string;
  pinned?: boolean;
  trashed?: boolean;
  trashedAt?: number;
  reminderAt?: string;
  createdAt?: number;
  updatedAt?: number;
}

interface LegacyWorkspacePayload {
  notes?: LegacyNoteLike[];
  folders?: Array<{ id?: string; name?: string; isSystem?: boolean }>;
}

function convertLegacyNote(legacy: LegacyNoteLike): UnifiedNote | null {
  if (!legacy || typeof legacy !== 'object') return null;
  const now = Date.now();
  const blocks: UnifiedNoteBlock[] = [];

  if (typeof legacy.title === 'string' && legacy.title.trim()) {
    blocks.push({
      id: makeNoteEntityId('blk'),
      type: 'title',
      text: legacy.title.trim(),
    });
  }

  if (Array.isArray(legacy.blocks)) {
    for (const lb of legacy.blocks) {
      if (!lb) continue;
      let mappedType: UnifiedNoteBlockType = 'body';
      if (lb.type === 'h1' || lb.type === 'title') mappedType = blocks.length === 0 ? 'title' : 'heading';
      else if (lb.type === 'h2' || lb.type === 'heading' || lb.type === 'collapsible') mappedType = 'heading';
      else if (lb.type === 'checklist' || lb.type === 'todo') mappedType = 'todo';
      else if (lb.type === 'quote') mappedType = 'quote';
      else if (lb.type === 'divider') mappedType = 'divider';
      else mappedType = 'body';

      let text = typeof lb.text === 'string' ? lb.text : '';
      if (lb.type === 'table' && Array.isArray(lb.tableData)) {
        text = lb.tableData.map((r) => r.join(' | ')).join('\n');
      } else if (lb.type === 'collapsible' && lb.detailsText) {
        text = text ? `${text}\n${lb.detailsText}` : lb.detailsText;
      }

      blocks.push({
        id: typeof lb.id === 'string' && lb.id ? lb.id : makeNoteEntityId('blk'),
        type: mappedType,
        text,
        checked: mappedType === 'todo' ? Boolean(lb.checked) : undefined,
        highlight: Boolean(lb.highlight && lb.highlight !== 'none') || undefined,
      });
    }
  }

  if (blocks.length === 0) return null;

  const isTrashed = Boolean(legacy.trashed) || legacy.folderId === SYSTEM_FOLDER_IDS.TRASH;
  const origFolder =
    !legacy.folderId || legacy.folderId === 'unfiled' || legacy.folderId === SYSTEM_FOLDER_IDS.ALL
      ? SYSTEM_FOLDER_IDS.DAILY
      : legacy.folderId;

  const createdAt = typeof legacy.createdAt === 'number' ? legacy.createdAt : now;
  const linkedDate =
    typeof legacy.reminderAt === 'string' && /^\d{4}-\d{2}-\d{2}/.test(legacy.reminderAt)
      ? legacy.reminderAt.slice(0, 10)
      : toDateString(new Date(createdAt));

  return normalizeUnifiedNote({
    id: typeof legacy.id === 'string' && legacy.id ? legacy.id : `note-${now}-${Math.random().toString(36).slice(2, 6)}`,
    folderId: isTrashed ? SYSTEM_FOLDER_IDS.TRASH : origFolder,
    prevFolderId: isTrashed ? origFolder : undefined,
    blocks,
    pinned: Boolean(legacy.pinned),
    linkedDate,
    createdAt,
    updatedAt: typeof legacy.updatedAt === 'number' ? legacy.updatedAt : createdAt,
    deletedAt: isTrashed ? (typeof legacy.trashedAt === 'number' ? legacy.trashedAt : now) : undefined,
  });
}

async function seedSystemFoldersAndMigrate(): Promise<void> {
  const db = await openAppDB();
  if (!db) return;

  // 1. Idempotently ensure the 4 fixed system folders exist with exact immutable names
  if (db.objectStoreNames.contains(STORE_NOTE_FOLDERS)) {
    const existingFolders = await idbReadAll<UnifiedNoteFolder>(STORE_NOTE_FOLDERS);
    const existingMap = new Map(existingFolders.map((f) => [f.id, f]));
    const needWrite: UnifiedNoteFolder[] = [];
    for (const sys of SYSTEM_NOTE_FOLDERS) {
      const curr = existingMap.get(sys.id);
      if (!curr || curr.name !== sys.name || !curr.isSystem) {
        needWrite.push({ ...sys });
      }
    }
    if (needWrite.length > 0) {
      await new Promise<void>((resolve) => {
        try {
          const tx = db.transaction(STORE_NOTE_FOLDERS, 'readwrite');
          const store = tx.objectStore(STORE_NOTE_FOLDERS);
          needWrite.forEach((f) => store.put(f));
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        } catch {
          resolve();
        }
      });
    }
  }

  // 2. One-time lossless migration from legacy workspace / localStorage if `notes` store is empty
  let alreadyMigrated = false;
  try {
    alreadyMigrated = window.localStorage.getItem(LEGACY_MIGRATION_FLAG) === '1';
  } catch {}

  if (!alreadyMigrated && db.objectStoreNames.contains(STORE_NOTES)) {
    const existingNotes = await idbReadAll<UnifiedNote>(STORE_NOTES);
    if (existingNotes.length === 0) {
      const migratedNotes: UnifiedNote[] = [];
      const customFolders: UnifiedNoteFolder[] = [];
      const seenIds = new Set<string>();

      // Check STORE_NOTES_WORKSPACE first
      let legacyWs: LegacyWorkspacePayload | null = null;
      if (db.objectStoreNames.contains(STORE_NOTES_WORKSPACE)) {
        legacyWs = await new Promise<LegacyWorkspacePayload | null>((resolve) => {
          try {
            const tx = db.transaction(STORE_NOTES_WORKSPACE, 'readonly');
            const req = tx.objectStore(STORE_NOTES_WORKSPACE).get('ios27_notes_workspace_v1');
            req.onsuccess = () => {
              const rec = req.result as { payload?: LegacyWorkspacePayload } | undefined;
              resolve(rec?.payload ?? null);
            };
            req.onerror = () => resolve(null);
          } catch {
            resolve(null);
          }
        });
      }

      if (!legacyWs) {
        try {
          const rawWs = window.localStorage.getItem('ios27_notes_workspace_v1');
          if (rawWs) legacyWs = safeJsonParse<LegacyWorkspacePayload>(rawWs);
        } catch {}
      }

      if (legacyWs) {
        if (Array.isArray(legacyWs.folders)) {
          for (const lf of legacyWs.folders) {
            if (!lf?.id || !lf?.name || lf.id === 'unfiled' || isSystemNoteFolder(lf.id)) continue;
            customFolders.push({
              id: lf.id,
              name: String(lf.name),
              isSystem: false,
              createdAt: Date.now(),
            });
          }
        }
        if (Array.isArray(legacyWs.notes)) {
          for (const ln of legacyWs.notes) {
            const converted = convertLegacyNote(ln);
            if (converted && !isNoteEffectivelyEmpty(converted) && !seenIds.has(converted.id)) {
              seenIds.add(converted.id);
              migratedNotes.push(converted);
            }
          }
        }
      }

      // Also check legacy tools_memos_v1
      try {
        const rawMemos = window.localStorage.getItem('tools_memos_v1');
        if (rawMemos) {
          const arr = safeJsonParse<Array<{ id?: string; title?: string; content?: string; date?: string; isPinned?: boolean }>>(rawMemos);
          if (Array.isArray(arr)) {
            for (const m of arr) {
              const id = String(m?.id || makeNoteEntityId('note'));
              if (seenIds.has(id)) continue;
              const converted = convertLegacyNote({
                id,
                title: m.title,
                blocks: String(m.content || '')
                  .split('\n')
                  .map((line) => ({ id: makeNoteEntityId('blk'), type: 'body', text: line })),
                folderId: SYSTEM_FOLDER_IDS.DAILY,
                pinned: Boolean(m.isPinned),
                createdAt: m.date ? new Date(m.date).getTime() || Date.now() : Date.now(),
              });
              if (converted && !isNoteEffectivelyEmpty(converted)) {
                seenIds.add(converted.id);
                migratedNotes.push(converted);
              }
            }
          }
        }
      } catch {}

      if (customFolders.length > 0 && db.objectStoreNames.contains(STORE_NOTE_FOLDERS)) {
        await new Promise<void>((resolve) => {
          try {
            const tx = db.transaction(STORE_NOTE_FOLDERS, 'readwrite');
            const st = tx.objectStore(STORE_NOTE_FOLDERS);
            customFolders.forEach((f) => st.put(f));
            tx.oncomplete = () => resolve();
            tx.onerror = () => resolve();
          } catch {
            resolve();
          }
        });
      }

      if (migratedNotes.length > 0) {
        await new Promise<void>((resolve) => {
          try {
            const tx = db.transaction(STORE_NOTES, 'readwrite');
            const st = tx.objectStore(STORE_NOTES);
            migratedNotes.forEach((n) => st.put(n));
            tx.oncomplete = () => resolve();
            tx.onerror = () => resolve();
          } catch {
            resolve();
          }
        });
      }
    }
    try {
      window.localStorage.setItem(LEGACY_MIGRATION_FLAG, '1');
    } catch {}
  }

  // 3. Auto physically purge notes in 'trash' whose deletedAt exceeds 30 days
  if (db.objectStoreNames.contains(STORE_NOTES)) {
    const now = Date.now();
    const trashRows = await queryNotesByFolderIdb(SYSTEM_FOLDER_IDS.TRASH);
    const expiredIds = trashRows
      .filter((n) => typeof n.deletedAt === 'number' && now - n.deletedAt > TRASH_RETENTION_MS)
      .map((n) => n.id);

    if (expiredIds.length > 0) {
      await new Promise<void>((resolve) => {
        try {
          const tx = db.transaction(STORE_NOTES, 'readwrite');
          const st = tx.objectStore(STORE_NOTES);
          expiredIds.forEach((id) => st.delete(id));
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        } catch {
          resolve();
        }
      });
    }
  }
}

let initOncePromise: Promise<void> | null = null;

export async function initNotesDb(): Promise<void> {
  if (!initOncePromise) {
    initOncePromise = seedSystemFoldersAndMigrate().catch(() => {
      initOncePromise = null;
    });
  }
  return initOncePromise;
}

export async function loadAllFoldersIdb(): Promise<UnifiedNoteFolder[]> {
  await initNotesDb();
  const rows = await idbReadAll<UnifiedNoteFolder>(STORE_NOTE_FOLDERS);
  const map = new Map<string, UnifiedNoteFolder>();
  for (const sys of SYSTEM_NOTE_FOLDERS) {
    map.set(sys.id, { ...sys });
  }
  const customs: UnifiedNoteFolder[] = [];
  for (const r of rows) {
    if (!r?.id || isSystemNoteFolder(r.id)) continue;
    customs.push({
      id: r.id,
      name: String(r.name || '未命名文件夹'),
      isSystem: false,
      createdAt: typeof r.createdAt === 'number' ? r.createdAt : Date.now(),
    });
  }
  customs.sort((a, b) => a.createdAt - b.createdAt);
  return [
    map.get(SYSTEM_FOLDER_IDS.ALL)!,
    map.get(SYSTEM_FOLDER_IDS.DAILY)!,
    map.get(SYSTEM_FOLDER_IDS.EXCERPTS)!,
    ...customs,
    map.get(SYSTEM_FOLDER_IDS.TRASH)!,
  ];
}

export async function loadAllNotesIdb(): Promise<UnifiedNote[]> {
  await initNotesDb();
  const rows = await idbReadAll<UnifiedNote>(STORE_NOTES);
  return rows.map((r) => normalizeUnifiedNote(r));
}

export async function queryNotesByFolderIdb(folderId: string): Promise<UnifiedNote[]> {
  const db = await openAppDB();
  if (!db || !db.objectStoreNames.contains(STORE_NOTES)) return [];

  if (folderId === SYSTEM_FOLDER_IDS.ALL) {
    const all = await idbReadAll<UnifiedNote>(STORE_NOTES);
    // Strict guard: 'all' MUST strictly exclude 'archived' and 'trash'
    return all
      .filter((n) => !n.archived && n.folderId !== SYSTEM_FOLDER_IDS.TRASH)
      .map((n) => normalizeUnifiedNote(n));
  }

  if (folderId === SMART_ARCHIVE_FOLDER_ID) {
    const all = await idbReadAll<UnifiedNote>(STORE_NOTES);
    return all
      .filter((n) => Boolean(n.archived) && n.folderId !== SYSTEM_FOLDER_IDS.TRASH)
      .map((n) => normalizeUnifiedNote(n));
  }

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NOTES, 'readonly');
      const store = tx.objectStore(STORE_NOTES);
      const req = store.indexNames.contains('folderId')
        ? store.index('folderId').getAll(IDBKeyRange.only(folderId))
        : store.getAll();
      req.onsuccess = () => {
        const res = Array.isArray(req.result) ? (req.result as UnifiedNote[]) : [];
        resolve(
          res
            .filter((n) => {
              if (folderId === SYSTEM_FOLDER_IDS.TRASH) {
                return n.folderId === SYSTEM_FOLDER_IDS.TRASH;
              }
              return n.folderId === folderId && !n.archived;
            })
            .map((n) => normalizeUnifiedNote(n))
        );
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function loadNotesByLinkedDateIdb(dateStr: string): Promise<UnifiedNote[]> {
  await initNotesDb();
  const db = await openAppDB();
  if (!db || !db.objectStoreNames.contains(STORE_NOTES)) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NOTES, 'readonly');
      const store = tx.objectStore(STORE_NOTES);
      const req = store.indexNames.contains('linkedDate')
        ? store.index('linkedDate').getAll(IDBKeyRange.only(dateStr))
        : store.getAll();
      req.onsuccess = () => {
        const res = Array.isArray(req.result) ? (req.result as UnifiedNote[]) : [];
        resolve(
          res
            .filter(
              (n) =>
                n.linkedDate === dateStr &&
                !n.archived &&
                n.folderId !== SYSTEM_FOLDER_IDS.TRASH
            )
            .map((n) => normalizeUnifiedNote(n))
            .sort((a, b) => (a.pinned !== b.pinned ? (a.pinned ? -1 : 1) : b.updatedAt - a.updatedAt))
        );
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function getDueNoteRemindersIdb(nowTs = Date.now()): Promise<UnifiedNote[]> {
  const all = await loadAllNotesIdb();
  return all
    .filter(
      (n) =>
        !n.archived &&
        n.folderId !== SYSTEM_FOLDER_IDS.TRASH &&
        typeof n.reminderAt === 'number' &&
        n.reminderAt <= nowTs
    )
    .sort((a, b) => (a.reminderAt || 0) - (b.reminderAt || 0));
}

export async function getNoteByIdIdb(noteId: string): Promise<UnifiedNote | null> {
  await initNotesDb();
  const db = await openAppDB();
  if (!db || !db.objectStoreNames.contains(STORE_NOTES)) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NOTES, 'readonly');
      const req = tx.objectStore(STORE_NOTES).get(noteId);
      req.onsuccess = () => {
        const rec = req.result as UnifiedNote | undefined;
        resolve(rec ? normalizeUnifiedNote(rec) : null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveNoteIdb(note: UnifiedNote): Promise<UnifiedNote> {
  await initNotesDb();
  const normalized = normalizeUnifiedNote({
    ...note,
    title: deriveNoteTitle(note.blocks),
  });
  await idbPutOne(STORE_NOTES, normalized);
  emitNotesUpdated();
  return normalized;
}

export async function deleteNotePhysicallyIdb(noteId: string): Promise<boolean> {
  await initNotesDb();
  const ok = await idbDeleteOne(STORE_NOTES, noteId);
  if (ok) emitNotesUpdated();
  return ok;
}

export async function moveNoteToTrashIdb(note: UnifiedNote): Promise<UnifiedNote> {
  const prevFolder =
    note.folderId !== SYSTEM_FOLDER_IDS.TRASH &&
    note.folderId !== SYSTEM_FOLDER_IDS.ALL &&
    note.folderId !== SMART_ARCHIVE_FOLDER_ID
      ? note.folderId
      : note.prevFolderId || SYSTEM_FOLDER_IDS.DAILY;
  const trashed: UnifiedNote = {
    ...note,
    folderId: SYSTEM_FOLDER_IDS.TRASH,
    prevFolderId: prevFolder,
    pinned: false,
    archived: false,
    deletedAt: Date.now(),
    updatedAt: Date.now(),
  };
  return saveNoteIdb(trashed);
}

export async function restoreNoteFromTrashIdb(note: UnifiedNote): Promise<UnifiedNote> {
  const folders = await loadAllFoldersIdb();
  const folderExists = folders.some(
    (f) => f.id === note.prevFolderId && f.id !== SYSTEM_FOLDER_IDS.TRASH && f.id !== SYSTEM_FOLDER_IDS.ALL
  );
  const restoredFolder = folderExists && note.prevFolderId ? note.prevFolderId : SYSTEM_FOLDER_IDS.DAILY;
  const restored: UnifiedNote = {
    ...note,
    folderId: restoredFolder,
    prevFolderId: undefined,
    deletedAt: undefined,
    archived: false,
    updatedAt: Date.now(),
  };
  return saveNoteIdb(restored);
}

export async function saveNotesBatchIdb(notes: UnifiedNote[]): Promise<void> {
  if (notes.length === 0) return;
  await initNotesDb();
  const db = await openAppDB();
  if (!db || !db.objectStoreNames.contains(STORE_NOTES)) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NOTES, 'readwrite');
      const st = tx.objectStore(STORE_NOTES);
      notes.forEach((n) => {
        st.put(
          normalizeUnifiedNote({
            ...n,
            title: deriveNoteTitle(n.blocks),
          })
        );
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
  emitNotesUpdated();
}

export async function deleteNotesBatchPhysicallyIdb(noteIds: string[]): Promise<void> {
  if (noteIds.length === 0) return;
  await initNotesDb();
  const db = await openAppDB();
  if (!db || !db.objectStoreNames.contains(STORE_NOTES)) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NOTES, 'readwrite');
      const st = tx.objectStore(STORE_NOTES);
      noteIds.forEach((id) => st.delete(id));
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
  emitNotesUpdated();
}

export async function emptyTrashNotesIdb(): Promise<void> {
  await initNotesDb();
  const db = await openAppDB();
  if (!db || !db.objectStoreNames.contains(STORE_NOTES)) return;
  const trashNotes = await queryNotesByFolderIdb(SYSTEM_FOLDER_IDS.TRASH);
  if (trashNotes.length === 0) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NOTES, 'readwrite');
      const st = tx.objectStore(STORE_NOTES);
      trashNotes.forEach((n) => st.delete(n.id));
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
  emitNotesUpdated();
}

export async function createCustomFolderIdb(name: string): Promise<UnifiedNoteFolder | null> {
  await initNotesDb();
  const trimmed = name.trim();
  if (!trimmed) return null;
  const folder: UnifiedNoteFolder = {
    id: makeNoteEntityId('folder'),
    name: trimmed.slice(0, 32),
    isSystem: false,
    createdAt: Date.now(),
  };
  const ok = await idbPutOne(STORE_NOTE_FOLDERS, folder);
  if (ok) emitNotesUpdated();
  return ok ? folder : null;
}

export async function renameCustomFolderIdb(folderId: string, newName: string): Promise<boolean> {
  if (isSystemNoteFolder(folderId)) return false;
  const trimmed = newName.trim();
  if (!trimmed) return false;
  await initNotesDb();
  const folders = await loadAllFoldersIdb();
  const target = folders.find((f) => f.id === folderId && !f.isSystem);
  if (!target) return false;
  const ok = await idbPutOne(STORE_NOTE_FOLDERS, {
    ...target,
    name: trimmed.slice(0, 32),
  });
  if (ok) emitNotesUpdated();
  return ok;
}

export async function deleteCustomFolderIdb(folderId: string): Promise<boolean> {
  if (isSystemNoteFolder(folderId)) return false;
  await initNotesDb();
  const db = await openAppDB();
  if (!db) return false;

  // Move all notes under this folder safely to 'daily'
  const notesInFolder = await queryNotesByFolderIdb(folderId);
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction([STORE_NOTES, STORE_NOTE_FOLDERS], 'readwrite');
      const noteStore = tx.objectStore(STORE_NOTES);
      const folderStore = tx.objectStore(STORE_NOTE_FOLDERS);
      for (const n of notesInFolder) {
        noteStore.put({
          ...n,
          folderId: SYSTEM_FOLDER_IDS.DAILY,
          updatedAt: Date.now(),
        });
      }
      folderStore.delete(folderId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
  emitNotesUpdated();
  return true;
}

export async function createExcerptNoteFromArticle(input: {
  articleId?: string;
  title: string;
  sourceName: string;
  sourceUrl: string;
  excerptParagraphs: string[];
}): Promise<UnifiedNote> {
  await initNotesDb();
  const now = Date.now();
  const cleanParas = input.excerptParagraphs
    .map((p) => p.replace(/^##\s*/, '').replace(/^>\s*/, '').trim())
    .filter(Boolean);

  const quoteBlocks: UnifiedNoteBlock[] =
    cleanParas.length > 0
      ? cleanParas.slice(0, 4).map((text) => ({
          id: makeNoteEntityId('blk'),
          type: 'quote' as const,
          text,
        }))
      : [
          {
            id: makeNoteEntityId('blk'),
            type: 'quote',
            text: input.title,
          },
        ];

  const note = normalizeUnifiedNote({
    id: `note-${now}-${Math.random().toString(36).slice(2, 6)}`,
    folderId: SYSTEM_FOLDER_IDS.EXCERPTS,
    pinned: false,
    color: 'sand',
    labels: [],
    reminderAt: null,
    archived: false,
    linkedDate: toDateString(new Date(now)),
    sourceArticle: {
      title: input.title,
      sourceName: input.sourceName,
      sourceUrl: input.sourceUrl,
      articleId: input.articleId,
    },
    blocks: [
      {
        id: makeNoteEntityId('blk'),
        type: 'title',
        text: input.title,
      },
      ...quoteBlocks,
      {
        id: makeNoteEntityId('blk'),
        type: 'body',
        text: '',
      },
    ],
    createdAt: now,
    updatedAt: now,
  });

  return saveNoteIdb(note);
}

export interface NotesBackupExportPayload {
  schema: 'smartcal_notes_backup_v3';
  exportedAt: string;
  folders: UnifiedNoteFolder[];
  notes: UnifiedNote[];
}

export async function exportNotesBackupJson(): Promise<{
  jsonText: string;
  noteCount: number;
  folderCount: number;
}> {
  const [folders, notes] = await Promise.all([loadAllFoldersIdb(), loadAllNotesIdb()]);
  const payload: NotesBackupExportPayload = {
    schema: 'smartcal_notes_backup_v3',
    exportedAt: new Date().toISOString(),
    folders: folders.filter((f) => !isSystemNoteFolder(f.id)),
    notes,
  };
  return {
    jsonText: JSON.stringify(payload, null, 2),
    noteCount: notes.length,
    folderCount: folders.length,
  };
}

export async function importNotesBackupJson(rawText: string): Promise<{
  ok: boolean;
  importedNotes: number;
  importedFolders: number;
  message: string;
}> {
  const parsedRaw = safeJsonParse<unknown>(rawText.trim());
  if (!parsedRaw || typeof parsedRaw !== 'object') {
    return { ok: false, importedNotes: 0, importedFolders: 0, message: 'JSON 格式无效，请检查内容' };
  }
  const clean = stripUnsafeKeysDeep(parsedRaw) as {
    notes?: unknown[];
    folders?: unknown[];
  };

  if (!Array.isArray(clean.notes)) {
    return {
      ok: false,
      importedNotes: 0,
      importedFolders: 0,
      message: '未找到有效的备忘录 notes 数组',
    };
  }

  await initNotesDb();
  const db = await openAppDB();
  if (!db) {
    return { ok: false, importedNotes: 0, importedFolders: 0, message: '无法打开本地数据库' };
  }

  const [existingNotes, existingFolders] = await Promise.all([
    loadAllNotesIdb(),
    loadAllFoldersIdb(),
  ]);
  const existingNoteMap = new Map(existingNotes.map((n) => [n.id, n]));
  const existingFolderMap = new Map(existingFolders.map((f) => [f.id, f]));

  const foldersToPut: UnifiedNoteFolder[] = [];
  if (Array.isArray(clean.folders)) {
    for (const rawFolder of clean.folders) {
      if (!rawFolder || typeof rawFolder !== 'object') continue;
      const rf = rawFolder as Partial<UnifiedNoteFolder>;
      if (typeof rf.id !== 'string' || !rf.id || isSystemNoteFolder(rf.id)) continue;
      if (typeof rf.name !== 'string' || !rf.name.trim()) continue;
      if (!existingFolderMap.has(rf.id)) {
        const nf: UnifiedNoteFolder = {
          id: rf.id,
          name: rf.name.trim().slice(0, 32),
          isSystem: false,
          createdAt: typeof rf.createdAt === 'number' ? rf.createdAt : Date.now(),
        };
        existingFolderMap.set(nf.id, nf);
        foldersToPut.push(nf);
      }
    }
  }

  const notesToPut: UnifiedNote[] = [];
  for (const rawNote of clean.notes) {
    if (!rawNote || typeof rawNote !== 'object') continue;
    const rn = rawNote as Partial<UnifiedNote>;
    if (typeof rn.id !== 'string' || !rn.id) continue;
    const normalized = normalizeUnifiedNote(rn);
    // Ensure non-system folder exists; else fall back to 'daily'
    if (
      normalized.folderId !== SYSTEM_FOLDER_IDS.TRASH &&
      !existingFolderMap.has(normalized.folderId)
    ) {
      normalized.folderId = SYSTEM_FOLDER_IDS.DAILY;
    }
    if (isNoteEffectivelyEmpty(normalized)) continue;
    const existing = existingNoteMap.get(normalized.id);
    if (!existing || normalized.updatedAt >= existing.updatedAt) {
      existingNoteMap.set(normalized.id, normalized);
      notesToPut.push(normalized);
    }
  }

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction([STORE_NOTE_FOLDERS, STORE_NOTES], 'readwrite');
      const fStore = tx.objectStore(STORE_NOTE_FOLDERS);
      const nStore = tx.objectStore(STORE_NOTES);
      foldersToPut.forEach((f) => fStore.put(f));
      notesToPut.forEach((n) => nStore.put(n));
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });

  emitNotesUpdated();
  return {
    ok: true,
    importedNotes: notesToPut.length,
    importedFolders: foldersToPut.length,
    message: `已幂等合并 ${notesToPut.length} 条备忘录`,
  };
}

export function getSystemFolderImmutableName(folderId: string, fallbackName: string): string {
  return SYSTEM_FOLDER_NAME_MAP[folderId] || fallbackName;
}
