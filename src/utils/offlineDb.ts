/**
 * Local IndexedDB Offline Cache Engine for English Training & Legal Resources + Progress Sync.
 * Ensures zero-network availability, removes 5MB localStorage quota ceilings by storing complete
 * parsed corpora & full-text statute markdowns in IndexedDB, requests persistent storage,
 * and bidirectionally synchronizes learning progress, drill states, and legal bookmarks across reloads.
 */

import type { VaultVocabItem, NceLesson } from '../data/englishVaultData';
import type {
  Listening179Item,
  SpeakingPrompt,
  Synonym538Pair,
  GrammarModule,
  IeltsBand,
} from '../data/ieltsData';
import type {
  LawDocument,
  JudicialCase,
  LegalTimeframe,
  LawCategory,
  LawScenarioId,
} from '../data/lawsData';
import type {
  HarvestedEnglishPack,
  HarvestedEnglishNote,
} from '../data/englishExpandedPack';
import type {
  HarvestedLawsPack,
  RemoteLawCatalogEntry,
} from '../data/lawsExpandedPack';
import type {
  OpinionArticle,
  OpinionSourceId,
  OpinionsOfflineArchivePack,
  OpinionsLiveCachePack,
} from '../data/opinionsArchivePack';
import type {
  LifeGuideCorpusPack,
  LifeGuideDocsPack,
  SelfCheckModule,
  SelfCheckProfile,
} from '../data/lifeGuideData';
import type { MacroOfflineArchiveJson } from '../data/macroOfflineArchive';
import type { MacroIndicator } from './financeService';
import { fetchWithTimeout } from './network';

const DB_NAME = 'smartcal_offline_v1';
const DB_VERSION = 1;

const STORE_RESOURCE_PACKS = 'resource_packs';
const STORE_LAW_FULLTEXTS = 'law_fulltexts';
const STORE_USER_PROGRESS = 'user_progress';

export interface ResourcePackRecord<T = unknown> {
  id: string;
  version: string;
  updatedAt: number;
  itemCount: number;
  payload: T;
}

export interface LawFullTextRecord {
  id: string;
  text: string;
  cachedAt: number;
}

export interface UserProgressRecord<T = unknown> {
  id: string;
  updatedAt: number;
  payload: T;
}

let dbOpenPromise: Promise<IDBDatabase | null> | null = null;

function openOfflineDb(forceReopen = false): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  if (forceReopen) {
    dbOpenPromise = null;
  }
  if (dbOpenPromise) return dbOpenPromise;

  dbOpenPromise = new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_RESOURCE_PACKS)) {
          db.createObjectStore(STORE_RESOURCE_PACKS, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_LAW_FULLTEXTS)) {
          db.createObjectStore(STORE_LAW_FULLTEXTS, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_USER_PROGRESS)) {
          db.createObjectStore(STORE_USER_PROGRESS, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          try {
            db.close();
          } catch {}
          dbOpenPromise = null;
        };
        db.onclose = () => {
          dbOpenPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        dbOpenPromise = null;
        resolve(null);
      };
      req.onblocked = () => {
        resolve(null);
      };
    } catch {
      dbOpenPromise = null;
      resolve(null);
    }
  });

  return dbOpenPromise;
}

async function withDbRetry<T>(fn: (db: IDBDatabase) => Promise<T>, fallback: T): Promise<T> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const db = await openOfflineDb(attempt > 0);
    if (!db) return fallback;
    try {
      return await fn(db);
    } catch (err) {
      const msg = err instanceof Error ? err.name + ' ' + err.message : '';
      if (attempt === 0 && /InvalidState|closing|closed/i.test(msg)) {
        dbOpenPromise = null;
        continue;
      }
      return fallback;
    }
  }
  return fallback;
}

async function idbGet<T>(storeName: string, key: string): Promise<T | null> {
  return withDbRetry<T | null>(
    (db) =>
      new Promise((resolve, reject) => {
        try {
          const tx = db.transaction(storeName, 'readonly');
          const store = tx.objectStore(storeName);
          const req = store.get(key);
          req.onsuccess = () => resolve((req.result as T) ?? null);
          req.onerror = () => resolve(null);
        } catch (err) {
          reject(err);
        }
      }),
    null
  );
}

async function idbGetAll<T>(storeName: string): Promise<T[]> {
  return withDbRetry<T[]>(
    (db) =>
      new Promise((resolve, reject) => {
        try {
          const tx = db.transaction(storeName, 'readonly');
          const store = tx.objectStore(storeName);
          const req = store.getAll();
          req.onsuccess = () => resolve(Array.isArray(req.result) ? (req.result as T[]) : []);
          req.onerror = () => resolve([]);
        } catch (err) {
          reject(err);
        }
      }),
    []
  );
}

async function idbPut<T>(storeName: string, value: T): Promise<boolean> {
  return withDbRetry<boolean>(
    (db) =>
      new Promise((resolve, reject) => {
        try {
          const tx = db.transaction(storeName, 'readwrite');
          const store = tx.objectStore(storeName);
          store.put(value);
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => resolve(false);
          tx.onabort = () => resolve(false);
        } catch (err) {
          reject(err);
        }
      }),
    false
  );
}

async function idbPutBatch<T>(
  storeName: string,
  values: T[],
  batchSize = 80
): Promise<number> {
  if (!Array.isArray(values) || values.length === 0) return 0;
  let written = 0;
  for (let i = 0; i < values.length; i += batchSize) {
    const chunk = values.slice(i, i + batchSize);
    const ok = await withDbRetry<boolean>(
      (db) =>
        new Promise((resolve, reject) => {
          try {
            const tx = db.transaction(storeName, 'readwrite');
            const store = tx.objectStore(storeName);
            for (const item of chunk) {
              store.put(item);
            }
            tx.oncomplete = () => resolve(true);
            tx.onerror = () => resolve(false);
            tx.onabort = () => resolve(false);
          } catch (err) {
            reject(err);
          }
        }),
      false
    );
    if (ok) {
      written += chunk.length;
    }
    if (i + batchSize < values.length) {
      await new Promise<void>((r) => setTimeout(r, 0));
    }
  }
  return written;
}

const UNSAFE_JSON_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function safeJsonParse<T = unknown>(rawText: string): T | null {
  try {
    return JSON.parse(rawText, (key, value) => {
      if (UNSAFE_JSON_KEYS.has(key)) return undefined;
      return value;
    }) as T;
  } catch {
    return null;
  }
}

export function stripUnsafeKeysDeep<T>(value: T, depth = 0): T {
  if (depth > 28 || value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => stripUnsafeKeysDeep(item, depth + 1)) as unknown as T;
  }
  const src = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(src)) {
    if (UNSAFE_JSON_KEYS.has(key)) continue;
    out[key] = stripUnsafeKeysDeep(src[key], depth + 1);
  }
  return out as T;
}

async function readBackupTextFromInput(input: File | Blob | string): Promise<string> {
  if (typeof input === 'string') return input;
  const headerBuf = await input.slice(0, 4).arrayBuffer();
  const headerBytes = new Uint8Array(headerBuf);
  const isGzipMagic = headerBytes.length >= 2 && headerBytes[0] === 0x1f && headerBytes[1] === 0x8b;
  const fileName = 'name' in input && typeof input.name === 'string' ? input.name.toLowerCase() : '';
  const shouldDecompress = isGzipMagic || fileName.endsWith('.gz');
  if (shouldDecompress) {
    const DecompCtor = (
      globalThis as unknown as {
        DecompressionStream?: new (format: string) => TransformStream<Uint8Array, Uint8Array>;
      }
    ).DecompressionStream;
    if (typeof DecompCtor !== 'function') {
      throw new Error('当前浏览器不支持 .gz 压缩备份解压，请使用未压缩的 .json 备份文件');
    }
    const stream = input.stream().pipeThrough(new DecompCtor('gzip') as unknown as TransformStream<Uint8Array, Uint8Array>);
    return await new Response(stream).text();
  }
  return await input.text();
}

async function finalizeBackupBlob(
  parts: BlobPart[],
  compress = false
): Promise<{ blob: Blob; compressed: boolean; rawBytes: number }> {
  const plainBlob = new Blob(parts, { type: 'application/json;charset=utf-8' });
  const rawBytes = plainBlob.size;
  if (compress) {
    const CompCtor = (
      globalThis as unknown as {
        CompressionStream?: new (format: string) => TransformStream<Uint8Array, Uint8Array>;
      }
    ).CompressionStream;
    if (typeof CompCtor === 'function') {
      try {
        const compressedStream = plainBlob
          .stream()
          .pipeThrough(new CompCtor('gzip') as unknown as TransformStream<Uint8Array, Uint8Array>);
        const gzBlob = await new Response(compressedStream).blob();
        return {
          blob: new Blob([gzBlob], { type: 'application/gzip' }),
          compressed: true,
          rawBytes,
        };
      } catch {
        // Fallback smoothly to uncompressed JSON Blob
      }
    }
  }
  return { blob: plainBlob, compressed: false, rawBytes };
}

function estimateJsonBytes(val: unknown): number {
  try {
    const str = typeof val === 'string' ? val : JSON.stringify(val);
    return new TextEncoder().encode(str).length;
  } catch {
    return 0;
  }
}

export async function requestPersistentStorage(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.storage) return false;
  try {
    if (typeof navigator.storage.persisted === 'function') {
      const already = await navigator.storage.persisted();
      if (already) return true;
    }
    if (typeof navigator.storage.persist === 'function') {
      return await navigator.storage.persist();
    }
  } catch {}
  return false;
}

export interface OfflineStorageReport {
  supported: boolean;
  persisted: boolean;
  browserUsageBytes: number | null;
  browserQuotaBytes: number | null;
  englishBytes: number;
  lawsPackBytes: number;
  lawsFullTextBytes: number;
  lawsFullTextCount: number;
  opinionsBytes: number;
  lifeGuideBytes: number;
  macroBytes: number;
  progressBytes: number;
  totalIdbBytes: number;
  lastUpdatedAt: number | null;
}

export async function getOfflineStorageReport(): Promise<OfflineStorageReport> {
  const supported = typeof window !== 'undefined' && 'indexedDB' in window;
  let persisted = false;
  let browserUsageBytes: number | null = null;
  let browserQuotaBytes: number | null = null;

  if (typeof navigator !== 'undefined' && navigator.storage) {
    try {
      if (typeof navigator.storage.persisted === 'function') {
        persisted = await navigator.storage.persisted();
      }
      if (typeof navigator.storage.estimate === 'function') {
        const est = await navigator.storage.estimate();
        if (typeof est.usage === 'number') browserUsageBytes = est.usage;
        if (typeof est.quota === 'number') browserQuotaBytes = est.quota;
      }
    } catch {}
  }

  const [packRows, lawRows, progRows] = await Promise.all([
    idbGetAll<ResourcePackRecord>(STORE_RESOURCE_PACKS),
    idbGetAll<LawFullTextRecord>(STORE_LAW_FULLTEXTS),
    idbGetAll<UserProgressRecord>(STORE_USER_PROGRESS),
  ]);

  let englishBytes = 0;
  let lawsPackBytes = 0;
  let opinionsBytes = 0;
  let lifeGuideBytes = 0;
  let macroBytes = 0;
  let lastUpdatedAt: number | null = null;

  for (const row of packRows) {
    const bytes = estimateJsonBytes(row);
    if (row.id.startsWith('english')) {
      englishBytes += bytes;
    } else if (row.id.startsWith('laws')) {
      lawsPackBytes += bytes;
    } else if (row.id.startsWith('opinions')) {
      opinionsBytes += bytes;
    } else if (row.id.startsWith('life_guide')) {
      lifeGuideBytes += bytes;
    } else if (row.id.startsWith('macro_')) {
      macroBytes += bytes;
    }
    if (typeof row.updatedAt === 'number') {
      lastUpdatedAt = lastUpdatedAt === null ? row.updatedAt : Math.max(lastUpdatedAt, row.updatedAt);
    }
  }

  let lawsFullTextBytes = 0;
  for (const row of lawRows) {
    lawsFullTextBytes += estimateJsonBytes(row.text || '') + 64;
    if (typeof row.cachedAt === 'number') {
      lastUpdatedAt = lastUpdatedAt === null ? row.cachedAt : Math.max(lastUpdatedAt, row.cachedAt);
    }
  }

  let progressBytes = 0;
  for (const row of progRows) {
    progressBytes += estimateJsonBytes(row);
  }

  return {
    supported,
    persisted,
    browserUsageBytes,
    browserQuotaBytes,
    englishBytes,
    lawsPackBytes,
    lawsFullTextBytes,
    lawsFullTextCount: lawRows.length,
    opinionsBytes,
    lifeGuideBytes,
    macroBytes,
    progressBytes,
    totalIdbBytes: englishBytes + lawsPackBytes + lawsFullTextBytes + opinionsBytes + lifeGuideBytes + macroBytes + progressBytes,
    lastUpdatedAt,
  };
}

// -------------------------------------------------------------
// English Explore Resource Pack, Full Corpus & Practice Sync
// -------------------------------------------------------------

export interface EnglishIndexedPack {
  vocabCount: number;
  nceCount: number;
  listening179Count: number;
  speakingCount: number;
  synonymCount: number;
  tfngCount: number;
  grammarCount: number;
  vocabSearchIndex: Array<{ id: string; tokens: string }>;
  nceLessonIds: string[];
}

export interface EnglishFullCorpusPayload {
  vocab: VaultVocabItem[];
  nceLessons: NceLesson[];
  listening179: Listening179Item[];
  speakingPrompts: SpeakingPrompt[];
  synonyms538: Synonym538Pair[];
  grammarModules: GrammarModule[];
}

const ENGLISH_PACK_ID = 'english_vault_pack_v1';
const ENGLISH_FULL_CORPUS_ID = 'english_full_corpus_v2';
const ENGLISH_REMOTE_HARVEST_ID = 'english_remote_harvest_v2';
const ENGLISH_PACK_VERSION = '2026.11.2';

export async function syncAndLoadExplorePackIdb<
  TVocab extends { id: string; word: string; meaning: string; meaningEn: string; collocation: string; group: string },
  TNce extends { id: string }
>(datasets: {
  vocab: TVocab[];
  nceLessons: TNce[];
  listening179Count: number;
  speakingCount: number;
  synonymCount: number;
  tfngCount: number;
  grammarCount: number;
}): Promise<ResourcePackRecord<EnglishIndexedPack> | null> {
  const existing = await idbGet<ResourcePackRecord<EnglishIndexedPack>>(STORE_RESOURCE_PACKS, ENGLISH_PACK_ID);
  if (
    existing &&
    existing.version === ENGLISH_PACK_VERSION &&
    existing.payload?.vocabCount === datasets.vocab.length &&
    existing.payload?.nceCount === datasets.nceLessons.length
  ) {
    return existing;
  }

  const record: ResourcePackRecord<EnglishIndexedPack> = {
    id: ENGLISH_PACK_ID,
    version: ENGLISH_PACK_VERSION,
    updatedAt: Date.now(),
    itemCount:
      datasets.vocab.length +
      datasets.nceLessons.length +
      datasets.listening179Count +
      datasets.speakingCount +
      datasets.synonymCount +
      datasets.tfngCount +
      datasets.grammarCount,
    payload: {
      vocabCount: datasets.vocab.length,
      nceCount: datasets.nceLessons.length,
      listening179Count: datasets.listening179Count,
      speakingCount: datasets.speakingCount,
      synonymCount: datasets.synonymCount,
      tfngCount: datasets.tfngCount,
      grammarCount: datasets.grammarCount,
      vocabSearchIndex: datasets.vocab.map((v) => ({
        id: v.id,
        tokens: `${v.word} ${v.meaning} ${v.meaningEn} ${v.collocation} ${v.group}`.toLowerCase(),
      })),
      nceLessonIds: datasets.nceLessons.map((l) => l.id),
    },
  };

  await idbPut(STORE_RESOURCE_PACKS, record);
  return record;
}

export async function saveFullEnglishCorpusIdb(
  corpus: EnglishFullCorpusPayload
): Promise<boolean> {
  const existing = await idbGet<ResourcePackRecord<EnglishFullCorpusPayload>>(
    STORE_RESOURCE_PACKS,
    ENGLISH_FULL_CORPUS_ID
  );
  if (
    existing &&
    existing.version === ENGLISH_PACK_VERSION &&
    existing.payload?.vocab?.length === corpus.vocab.length &&
    existing.payload?.nceLessons?.length === corpus.nceLessons.length
  ) {
    return true;
  }

  return idbPut<ResourcePackRecord<EnglishFullCorpusPayload>>(STORE_RESOURCE_PACKS, {
    id: ENGLISH_FULL_CORPUS_ID,
    version: ENGLISH_PACK_VERSION,
    updatedAt: Date.now(),
    itemCount:
      corpus.vocab.length +
      corpus.nceLessons.length +
      corpus.listening179.length +
      corpus.speakingPrompts.length +
      corpus.synonyms538.length +
      corpus.grammarModules.length,
    payload: corpus,
  });
}

export async function loadFullEnglishCorpusIdb(): Promise<EnglishFullCorpusPayload | null> {
  const rec = await idbGet<ResourcePackRecord<EnglishFullCorpusPayload>>(
    STORE_RESOURCE_PACKS,
    ENGLISH_FULL_CORPUS_ID
  );
  return rec?.payload ?? null;
}

export async function saveRemoteEnglishPackIdb(pack: HarvestedEnglishPack): Promise<boolean> {
  return idbPut<ResourcePackRecord<HarvestedEnglishPack>>(STORE_RESOURCE_PACKS, {
    id: ENGLISH_REMOTE_HARVEST_ID,
    version: pack.version,
    updatedAt: pack.syncedAt,
    itemCount: pack.extraVocab.length + pack.notes.length,
    payload: pack,
  });
}

export async function loadRemoteEnglishPackIdb(): Promise<HarvestedEnglishPack | null> {
  const rec = await idbGet<ResourcePackRecord<HarvestedEnglishPack>>(
    STORE_RESOURCE_PACKS,
    ENGLISH_REMOTE_HARVEST_ID
  );
  return rec?.payload ?? null;
}

export interface ExploreProgressPayload {
  masteredIds: string[];
  completedModules: string[];
  weakIds: string[];
  xp: number;
  favoriteWords: string[];
  favoriteSentences: Array<{
    id: string;
    source: 'vocab' | 'speaking' | 'upgrade' | 'task1' | 'grammar' | 'nce';
    title: string;
    en: string;
    zh?: string;
    band?: string;
  }>;
  reviewMap: Record<string, { stage: 0 | 1 | 2 | 3; nextReviewAt: number; reps: number }>;
}

export interface ExplorePracticeStatePayload {
  activeTab: string;
  vocabTrack: string;
  vocabIndex: number;
  orderMode: 'sequential' | 'shuffled';
  bandFilter: IeltsBand | 'ALL';
  nceBookFilter: 'ALL' | 1 | 2 | 3 | 4;
  selectedNceId: string;
  corpusInputs: Record<string, string>;
  corpusChecks: Record<string, 'correct' | 'wrong'>;
  tfngPicked: Record<string, 'TRUE' | 'FALSE' | 'NOT GIVEN'>;
  essayDraft: string;
  grammarQuizAnswer: Record<string, number>;
  guInputs: Record<string, string>;
  calcScores: { listening: number; reading: number; writing: number; speaking: number };
  writingTask1Score: number;
  writingTask2Score: number;
  revisionAuditChecked: Record<string, boolean>;
}

const EXPLORE_PROGRESS_IDB_KEY = 'explore_progress';
const EXPLORE_PRACTICE_STATE_IDB_KEY = 'explore_practice_state_v1';

export function mergeExploreProgress(
  local: ExploreProgressPayload,
  remote: ExploreProgressPayload
): ExploreProgressPayload {
  const uniq = (a: string[], b: string[]) => Array.from(new Set([...a, ...b]));
  const sentMap = new Map(local.favoriteSentences.map((s) => [s.id, s]));
  remote.favoriteSentences.forEach((s) => {
    if (!sentMap.has(s.id)) sentMap.set(s.id, s);
  });
  const mergedReview = { ...remote.reviewMap };
  Object.entries(local.reviewMap).forEach(([k, v]) => {
    const prev = mergedReview[k];
    if (!prev || v.reps >= prev.reps) {
      mergedReview[k] = v;
    }
  });
  return {
    masteredIds: uniq(local.masteredIds, remote.masteredIds),
    completedModules: uniq(local.completedModules, remote.completedModules),
    weakIds: local.weakIds.length > 0 ? local.weakIds : remote.weakIds,
    xp: Math.max(local.xp, remote.xp),
    favoriteWords: uniq(local.favoriteWords, remote.favoriteWords),
    favoriteSentences: Array.from(sentMap.values()),
    reviewMap: mergedReview,
  };
}

export async function loadExploreProgressIdb(): Promise<ExploreProgressPayload | null> {
  const rec = await idbGet<UserProgressRecord<ExploreProgressPayload>>(
    STORE_USER_PROGRESS,
    EXPLORE_PROGRESS_IDB_KEY
  );
  return rec?.payload ?? null;
}

export async function saveExploreProgressIdb(payload: ExploreProgressPayload): Promise<boolean> {
  return idbPut<UserProgressRecord<ExploreProgressPayload>>(STORE_USER_PROGRESS, {
    id: EXPLORE_PROGRESS_IDB_KEY,
    updatedAt: Date.now(),
    payload,
  });
}

export async function loadExplorePracticeStateIdb(): Promise<ExplorePracticeStatePayload | null> {
  const rec = await idbGet<UserProgressRecord<ExplorePracticeStatePayload>>(
    STORE_USER_PROGRESS,
    EXPLORE_PRACTICE_STATE_IDB_KEY
  );
  return rec?.payload ?? null;
}

export async function saveExplorePracticeStateIdb(
  payload: ExplorePracticeStatePayload
): Promise<boolean> {
  return idbPut<UserProgressRecord<ExplorePracticeStatePayload>>(STORE_USER_PROGRESS, {
    id: EXPLORE_PRACTICE_STATE_IDB_KEY,
    updatedAt: Date.now(),
    payload,
  });
}

// -------------------------------------------------------------
// Legal Corpus Pack, Full-Text Statutes, Remote Harvest & Bookmarks Sync
// -------------------------------------------------------------

export interface LawsIndexedPack {
  statuteCount: number;
  articleCount: number;
  caseCount: number;
  timeframeCount: number;
  statuteIndex: Array<{ id: string; title: string; keywords: string }>;
}

export interface LawsFullCorpusPayload {
  laws: LawDocument[];
  cases: JudicialCase[];
  timeframes: LegalTimeframe[];
}

export interface LawsUiStatePayload {
  modeTab: 'statutes' | 'cases' | 'timeframes' | 'bookmarks';
  category: Exclude<LawCategory, 'cases'>;
  scenario: LawScenarioId;
  lastLawId: string | null;
  showFullMarkdown: boolean;
}

const LAWS_PACK_ID = 'laws_corpus_pack_v1';
const LAWS_FULL_CORPUS_ID = 'laws_full_corpus_v2';
const LAWS_REMOTE_HARVEST_ID = 'laws_remote_harvest_v2';
const LAWS_PACK_VERSION = '2026.11.2';

export async function syncAndLoadLawsPackIdb<
  TDoc extends { id: string; title: string; category: string; articles: Array<{ number: string; summary: string }> }
>(datasets: {
  laws: TDoc[];
  caseCount: number;
  timeframeCount: number;
}): Promise<ResourcePackRecord<LawsIndexedPack> | null> {
  const existing = await idbGet<ResourcePackRecord<LawsIndexedPack>>(STORE_RESOURCE_PACKS, LAWS_PACK_ID);
  const articleCount = datasets.laws.reduce((sum, d) => sum + d.articles.length, 0);
  if (
    existing &&
    existing.version === LAWS_PACK_VERSION &&
    existing.payload?.statuteCount === datasets.laws.length &&
    existing.payload?.articleCount === articleCount
  ) {
    return existing;
  }

  const record: ResourcePackRecord<LawsIndexedPack> = {
    id: LAWS_PACK_ID,
    version: LAWS_PACK_VERSION,
    updatedAt: Date.now(),
    itemCount: datasets.laws.length + datasets.caseCount + datasets.timeframeCount,
    payload: {
      statuteCount: datasets.laws.length,
      articleCount,
      caseCount: datasets.caseCount,
      timeframeCount: datasets.timeframeCount,
      statuteIndex: datasets.laws.map((d) => ({
        id: d.id,
        title: d.title,
        keywords: `${d.title} ${d.category} ${d.articles.slice(0, 8).map((a) => `${a.number} ${a.summary}`).join(' ')}`.toLowerCase(),
      })),
    },
  };

  await idbPut(STORE_RESOURCE_PACKS, record);
  return record;
}

export async function saveFullLawsCorpusIdb(corpus: LawsFullCorpusPayload): Promise<boolean> {
  const existing = await idbGet<ResourcePackRecord<LawsFullCorpusPayload>>(
    STORE_RESOURCE_PACKS,
    LAWS_FULL_CORPUS_ID
  );
  if (
    existing &&
    existing.version === LAWS_PACK_VERSION &&
    existing.payload?.laws?.length === corpus.laws.length &&
    existing.payload?.cases?.length === corpus.cases.length
  ) {
    return true;
  }

  return idbPut<ResourcePackRecord<LawsFullCorpusPayload>>(STORE_RESOURCE_PACKS, {
    id: LAWS_FULL_CORPUS_ID,
    version: LAWS_PACK_VERSION,
    updatedAt: Date.now(),
    itemCount: corpus.laws.length + corpus.cases.length + corpus.timeframes.length,
    payload: corpus,
  });
}

export async function loadFullLawsCorpusIdb(): Promise<LawsFullCorpusPayload | null> {
  const rec = await idbGet<ResourcePackRecord<LawsFullCorpusPayload>>(
    STORE_RESOURCE_PACKS,
    LAWS_FULL_CORPUS_ID
  );
  return rec?.payload ?? null;
}

export async function saveRemoteLawsPackIdb(pack: HarvestedLawsPack): Promise<boolean> {
  return idbPut<ResourcePackRecord<HarvestedLawsPack>>(STORE_RESOURCE_PACKS, {
    id: LAWS_REMOTE_HARVEST_ID,
    version: pack.version,
    updatedAt: pack.syncedAt,
    itemCount: pack.catalogCount + pack.extraDocuments.length,
    payload: pack,
  });
}

export async function loadRemoteLawsPackIdb(): Promise<HarvestedLawsPack | null> {
  const rec = await idbGet<ResourcePackRecord<HarvestedLawsPack>>(
    STORE_RESOURCE_PACKS,
    LAWS_REMOTE_HARVEST_ID
  );
  return rec?.payload ?? null;
}

export async function saveLawFullTextIdb(id: string, text: string): Promise<boolean> {
  return idbPut<LawFullTextRecord>(STORE_LAW_FULLTEXTS, {
    id,
    text,
    cachedAt: Date.now(),
  });
}

export async function getAllLawFullTextsIdb(): Promise<Record<string, { text: string; cachedAt: number }>> {
  const rows = await idbGetAll<LawFullTextRecord>(STORE_LAW_FULLTEXTS);
  const map: Record<string, { text: string; cachedAt: number }> = {};
  rows.forEach((r) => {
    if (r?.id && typeof r.text === 'string') {
      map[r.id] = { text: r.text, cachedAt: r.cachedAt || Date.now() };
    }
  });
  return map;
}

export interface LawsBookmarksPayload {
  statuteIds: string[];
  articleKeys: string[];
  caseIds: string[];
}

const LAWS_BOOKMARKS_IDB_KEY = 'laws_bookmarks';
const LAWS_RECENT_IDB_KEY = 'laws_recent';
const LAWS_UI_STATE_IDB_KEY = 'laws_ui_state_v1';

export async function loadLawsBookmarksIdb(): Promise<LawsBookmarksPayload | null> {
  const rec = await idbGet<UserProgressRecord<LawsBookmarksPayload>>(
    STORE_USER_PROGRESS,
    LAWS_BOOKMARKS_IDB_KEY
  );
  return rec?.payload ?? null;
}

export async function saveLawsBookmarksIdb(payload: LawsBookmarksPayload): Promise<boolean> {
  return idbPut<UserProgressRecord<LawsBookmarksPayload>>(STORE_USER_PROGRESS, {
    id: LAWS_BOOKMARKS_IDB_KEY,
    updatedAt: Date.now(),
    payload,
  });
}

export async function loadLawsRecentIdb(): Promise<string[] | null> {
  const rec = await idbGet<UserProgressRecord<string[]>>(STORE_USER_PROGRESS, LAWS_RECENT_IDB_KEY);
  return rec?.payload ?? null;
}

export async function saveLawsRecentIdb(ids: string[]): Promise<boolean> {
  return idbPut<UserProgressRecord<string[]>>(STORE_USER_PROGRESS, {
    id: LAWS_RECENT_IDB_KEY,
    updatedAt: Date.now(),
    payload: ids,
  });
}

export async function loadLawsUiStateIdb(): Promise<LawsUiStatePayload | null> {
  const rec = await idbGet<UserProgressRecord<LawsUiStatePayload>>(
    STORE_USER_PROGRESS,
    LAWS_UI_STATE_IDB_KEY
  );
  return rec?.payload ?? null;
}

export async function saveLawsUiStateIdb(payload: LawsUiStatePayload): Promise<boolean> {
  return idbPut<UserProgressRecord<LawsUiStatePayload>>(STORE_USER_PROGRESS, {
    id: LAWS_UI_STATE_IDB_KEY,
    updatedAt: Date.now(),
    payload,
  });
}

const TICKTICK_WORKSPACE_IDB_KEY = 'ticktick_workspace_v1';

export async function loadTickTickWorkspaceIdb<T>(): Promise<T | null> {
  const rec = await idbGet<UserProgressRecord<T>>(STORE_USER_PROGRESS, TICKTICK_WORKSPACE_IDB_KEY);
  return rec?.payload ?? null;
}

export async function saveTickTickWorkspaceIdb<T>(payload: T): Promise<boolean> {
  return idbPut<UserProgressRecord<T>>(STORE_USER_PROGRESS, {
    id: TICKTICK_WORKSPACE_IDB_KEY,
    updatedAt: Date.now(),
    payload,
  });
}

// -------------------------------------------------------------
// Live Collector Orchestrators (Server + IndexedDB Persistence)
// -------------------------------------------------------------

export async function harvestAndCacheEnglishIdb(
  force = true
): Promise<{ ok: boolean; pack: HarvestedEnglishPack | null }> {
  try {
    await requestPersistentStorage();
    const res = await fetch(`/api/offline-pack/english-harvest${force ? '?force=1' : ''}`);
    if (!res.ok) return { ok: false, pack: null };
    const json = (await res.json()) as {
      ok?: boolean;
      fetchedAt?: number;
      files?: Array<{
        repo: 'lilinji/English' | 'mcxiaoxiao/openIELTS' | 'hefengxian/my-ielts';
        filePath: string;
        url: string;
        ok: boolean;
        bytes: number;
        markdown: string;
      }>;
      repoSummary?: Array<{
        repo: 'lilinji/English' | 'mcxiaoxiao/openIELTS' | 'hefengxian/my-ielts';
        url: string;
        ok: boolean;
        bytes: number;
        fileCount: number;
      }>;
    };

    const { parseEnglishMarkdownDocument } = await import('../data/englishExpandedPack');
    const notes: HarvestedEnglishNote[] = [];
    const extraVocabMap = new Map<string, VaultVocabItem>();
    const perRepoExtracted = new Map<string, number>();

    for (const file of json.files || []) {
      const parsed = parseEnglishMarkdownDocument({
        repo: file.repo,
        filePath: file.filePath,
        markdown: file.markdown,
      });
      notes.push(parsed.note);
      for (const v of parsed.extractedVocab) {
        const key = v.word.toLowerCase();
        if (!extraVocabMap.has(key)) {
          extraVocabMap.set(key, v);
        }
      }
      perRepoExtracted.set(
        file.repo,
        (perRepoExtracted.get(file.repo) || 0) + parsed.extractedVocab.length + parsed.note.bulletPoints.length
      );
    }

    const extraVocab = Array.from(extraVocabMap.values());
    const sources = (json.repoSummary || []).map((s) => ({
      repo: s.repo,
      url: s.url,
      ok: s.ok,
      bytes: s.bytes,
      itemsExtracted: perRepoExtracted.get(s.repo) || s.fileCount,
    }));

    const pack: HarvestedEnglishPack = {
      version: ENGLISH_PACK_VERSION,
      syncedAt: json.fetchedAt || Date.now(),
      sources,
      extraVocab,
      notes,
      totalBytes: sources.reduce((sum, s) => sum + s.bytes, 0),
    };

    if (notes.length > 0 || extraVocab.length > 0) {
      await saveRemoteEnglishPackIdb(pack);
    }
    return { ok: notes.length > 0 || extraVocab.length > 0, pack };
  } catch {
    return { ok: false, pack: null };
  }
}

export async function fetchSingleLawTextWithFallback(lawRefPath: string): Promise<string | null> {
  try {
    const apiRes = await fetch(`/api/offline-pack/law-text?path=${encodeURIComponent(lawRefPath)}`);
    if (apiRes.ok) {
      const data = (await apiRes.json()) as { ok?: boolean; markdown?: string };
      if (data.ok && data.markdown && data.markdown.length > 40) {
        return data.markdown;
      }
    }
  } catch {}

  try {
    const { getLawRefRawUrl } = await import('../data/lawsData');
    const directRes = await fetch(getLawRefRawUrl(lawRefPath));
    if (directRes.ok) {
      const md = await directRes.text();
      if (md && md.length > 40) return md;
    }
  } catch {}

  return null;
}

export async function harvestAndCacheLawsIdb(
  baseDocs: LawDocument[],
  force = true,
  onProgress?: (done: number, total: number, currentTitle: string) => void
): Promise<{
  ok: boolean;
  cachedCount: number;
  totalCount: number;
  remotePack: HarvestedLawsPack | null;
  newFullTexts: Record<string, { text: string; cachedAt: number }>;
}> {
  await requestPersistentStorage();
  const existingTexts = await getAllLawFullTextsIdb();
  const newFullTexts: Record<string, { text: string; cachedAt: number }> = { ...existingTexts };

  const { inferLawCategoryFromPath, parseMarkdownToLawArticles } = await import(
    '../data/lawsExpandedPack'
  );

  let catalog: RemoteLawCatalogEntry[] = [];
  let extraDocuments: LawDocument[] = [];
  let catalogCount = 0;

  try {
    const harvestRes = await fetch(`/api/offline-pack/laws-harvest${force ? '?force=1' : ''}`);
    if (harvestRes.ok) {
      const data = (await harvestRes.json()) as {
        ok?: boolean;
        catalogCount?: number;
        catalog?: Array<{ path: string; title: string; folder: string }>;
        fullTexts?: Record<string, string>;
      };
      catalogCount = data.catalogCount || (data.catalog?.length ?? 0);
      catalog = (data.catalog || []).map((c) => ({
        path: c.path,
        title: c.title,
        folder: c.folder,
        category: inferLawCategoryFromPath(c.path),
      }));

      const knownTitles = new Set(baseDocs.map((d) => d.shortTitle));
      const serverTexts = data.fullTexts || {};
      for (const [mdPath, mdContent] of Object.entries(serverTexts)) {
        if (!mdContent || mdContent.length < 60) continue;
        const matchedBase = baseDocs.find((d) => d.lawRefPath === mdPath);
        if (matchedBase) {
          await saveLawFullTextIdb(matchedBase.id, mdContent);
          newFullTexts[matchedBase.id] = { text: mdContent, cachedAt: Date.now() };
          continue;
        }
        const catEntry = catalog.find((c) => c.path === mdPath);
        const cleanTitle = (catEntry?.title || mdPath.split('/').pop() || mdPath).replace(/\.md$/i, '');
        if (!knownTitles.has(cleanTitle) && extraDocuments.length < 18) {
          knownTitles.add(cleanTitle);
          const safeId = `gh-law-${mdPath.replace(/[^a-zA-Z0-9\u4e00-\u9fa5]+/g, '-').slice(0, 48)}`;
          const parsedArts = parseMarkdownToLawArticles(mdContent, safeId, 45);
          if (parsedArts.length > 0) {
            await saveLawFullTextIdb(safeId, mdContent);
            newFullTexts[safeId] = { text: mdContent, cachedAt: Date.now() };
            extraDocuments.push({
              id: safeId,
              title: cleanTitle.startsWith('中华人民共和国') ? cleanTitle : `中华人民共和国${cleanTitle}`,
              shortTitle: cleanTitle,
              category: inferLawCategoryFromPath(mdPath),
              scenarios: ['company'],
              authority: '全国人大及其常委会 / 国务院（LawRefBook 收录）',
              effectiveDate: '现行有效版（已本地离线缓存）',
              lawRefPath: mdPath,
              articlesCountHint: `共解析 ${parsedArts.length} 条全文索引`,
              tags: [catEntry?.folder || 'LawRefBook扩展库', '离线全文'],
              articles: parsedArts,
            });
          }
        }
      }
    }
  } catch {}

  const allTargetDocs = [...baseDocs, ...extraDocuments];
  const missingDocs = allTargetDocs.filter((d) => !newFullTexts[d.id]);
  let completed = allTargetDocs.length - missingDocs.length;
  onProgress?.(completed, allTargetDocs.length, '');

  for (let i = 0; i < missingDocs.length; i += 3) {
    const batch = missingDocs.slice(i, i + 3);
    const results = await Promise.all(
      batch.map(async (doc) => ({
        doc,
        markdown: await fetchSingleLawTextWithFallback(doc.lawRefPath),
      }))
    );
    for (const item of results) {
      completed += 1;
      if (item.markdown) {
        await saveLawFullTextIdb(item.doc.id, item.markdown);
        newFullTexts[item.doc.id] = { text: item.markdown, cachedAt: Date.now() };
      }
      onProgress?.(completed, allTargetDocs.length, item.doc.shortTitle);
    }
  }

  let totalBytes = 0;
  Object.values(newFullTexts).forEach((v) => {
    totalBytes += estimateJsonBytes(v.text);
  });

  const remotePack: HarvestedLawsPack = {
    version: LAWS_PACK_VERSION,
    syncedAt: Date.now(),
    source: 'github.com/LawRefBook/Laws',
    catalogCount: Math.max(catalogCount, catalog.length),
    catalog,
    extraDocuments,
    totalBytes,
  };
  await saveRemoteLawsPackIdb(remotePack);

  return {
    ok: Object.keys(newFullTexts).length > existingTextsLength(existingTexts) || extraDocuments.length > 0,
    cachedCount: Object.keys(newFullTexts).length,
    totalCount: allTargetDocs.length,
    remotePack,
    newFullTexts,
  };
}

function existingTextsLength(map: Record<string, { text: string; cachedAt: number }>): number {
  return Object.keys(map).length;
}

// -------------------------------------------------------------
// 观点荟萃（2025-2026.10 离线存档 + 2026.11+ 实时更新缓存 + IndexedDB）
// -------------------------------------------------------------

const OPINIONS_ARCHIVE_PACK_ID = 'opinions_offline_archive_v1';
const OPINIONS_LIVE_CACHE_ID = 'opinions_live_cache_v1';
const OPINIONS_USER_STATE_ID = 'opinions_user_state_v1';
const OPINIONS_FULLTEXT_MAP_ID = 'opinions_article_fulltexts_v1';

export interface OpinionsUserStatePayload {
  bookmarkedIds: string[];
  readIds: string[];
  selectedSource: 'all' | OpinionSourceId;
  tierFilter: 'all' | 'offline_archive' | 'live_cache' | 'bookmarks';
  yearFilter: 'all' | '2026' | '2025';
  selectedArticleId: string | null;
  einkMode?: boolean;
  fontSize?: 'sm' | 'md' | 'lg';
}

export async function syncAndLoadOpinionsArchiveIdb(): Promise<OpinionsOfflineArchivePack | null> {
  try {
    const mod = await import('../data/opinionsArchivePack');
    const existing = await idbGet<ResourcePackRecord<OpinionsOfflineArchivePack>>(
      STORE_RESOURCE_PACKS,
      OPINIONS_ARCHIVE_PACK_ID
    );
    const existingMap = new Map<string, OpinionArticle>();
    (existing?.payload?.articles || []).forEach((a) => existingMap.set(a.id, a));

    let changed = !existing || existing.version !== mod.OPINIONS_ARCHIVE_VERSION;
    for (const baseArt of mod.OFFLINE_ARCHIVED_OPINIONS) {
      if (!existingMap.has(baseArt.id)) {
        changed = true;
      }
      existingMap.set(baseArt.id, {
        ...existingMap.get(baseArt.id),
        ...baseArt,
        tier: 'offline_archive',
      });
    }

    const merged = Array.from(existingMap.values()).sort((a, b) =>
      b.publishedAt.localeCompare(a.publishedAt)
    );

    if (!changed && existing?.payload) {
      return existing.payload;
    }

    const pack: OpinionsOfflineArchivePack = {
      version: mod.OPINIONS_ARCHIVE_VERSION,
      archivedCutoff: '2026-10-31',
      updatedAt: Date.now(),
      articles: merged,
    };
    await idbPut<ResourcePackRecord<OpinionsOfflineArchivePack>>(STORE_RESOURCE_PACKS, {
      id: OPINIONS_ARCHIVE_PACK_ID,
      version: mod.OPINIONS_ARCHIVE_VERSION,
      updatedAt: pack.updatedAt,
      itemCount: merged.length,
      payload: pack,
    });
    return pack;
  } catch {
    return null;
  }
}

export async function loadOpinionsLiveCacheIdb(): Promise<OpinionsLiveCachePack | null> {
  const rec = await idbGet<ResourcePackRecord<OpinionsLiveCachePack>>(
    STORE_RESOURCE_PACKS,
    OPINIONS_LIVE_CACHE_ID
  );
  return rec?.payload ?? null;
}

export async function saveOpinionsLiveCacheIdb(pack: OpinionsLiveCachePack): Promise<boolean> {
  return idbPut<ResourcePackRecord<OpinionsLiveCachePack>>(STORE_RESOURCE_PACKS, {
    id: OPINIONS_LIVE_CACHE_ID,
    version: pack.version,
    updatedAt: pack.syncedAt,
    itemCount: pack.articles.length,
    payload: pack,
  });
}

export async function loadOpinionsFullTextsMapIdb(): Promise<
  Record<string, { paragraphs: string[]; cachedAt: number }>
> {
  const rec = await idbGet<
    ResourcePackRecord<Record<string, { paragraphs: string[]; cachedAt: number }>>
  >(STORE_RESOURCE_PACKS, OPINIONS_FULLTEXT_MAP_ID);
  return rec?.payload ?? {};
}

export async function saveOpinionFullTextIdb(
  articleId: string,
  paragraphs: string[]
): Promise<Record<string, { paragraphs: string[]; cachedAt: number }>> {
  const current = await loadOpinionsFullTextsMapIdb();
  const next = {
    ...current,
    [articleId]: { paragraphs, cachedAt: Date.now() },
  };
  await idbPut<
    ResourcePackRecord<Record<string, { paragraphs: string[]; cachedAt: number }>>
  >(STORE_RESOURCE_PACKS, {
    id: OPINIONS_FULLTEXT_MAP_ID,
    version: '2026.11.2',
    updatedAt: Date.now(),
    itemCount: Object.keys(next).length,
    payload: next,
  });
  return next;
}

export interface ExtractedArticleDto {
  id: number;
  url_hash: string;
  source_url: string;
  title: string;
  author: string;
  publish_date: string;
  summary: string;
  clean_html?: string;
  markdown?: string;
  created_at: string;
}

export function cleanHtmlToParagraphs(cleanHtml: string): string[] {
  if (!cleanHtml || typeof DOMParser === 'undefined') return [];
  try {
    const doc = new DOMParser().parseFromString(cleanHtml, 'text/html');
    const out: string[] = [];
    const walk = (node: Element) => {
      const tag = node.tagName.toLowerCase();
      const text = (node.textContent || '').replace(/\s+/g, ' ').trim();
      if (!text) return;
      if (tag === 'h2' || tag === 'h3') {
        out.push(`## ${text}`);
      } else if (tag === 'blockquote') {
        out.push(`> ${text}`);
      } else if (tag === 'li') {
        const parentTag = node.parentElement?.tagName.toLowerCase();
        if (parentTag === 'ol') {
          const idx = Array.from(node.parentElement?.children || []).indexOf(node) + 1;
          out.push(`${Math.max(1, idx)}. ${text}`);
        } else {
          out.push(`- ${text}`);
        }
      } else if (tag === 'p') {
        if (node.parentElement?.tagName.toLowerCase() !== 'blockquote') {
          out.push(text);
        }
      } else {
        Array.from(node.children).forEach(walk);
      }
    };
    Array.from(doc.body.children).forEach(walk);
    return out;
  } catch {
    return [];
  }
}

export async function extractCleanArticleByUrlIdb(
  url: string
): Promise<{ ok: boolean; article?: OpinionArticle; error?: string }> {
  try {
    const res = await fetch('/api/articles/extract', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    });
    const data = (await res.json()) as ExtractedArticleDto & { error?: string };
    if (!res.ok) {
      return { ok: false, error: data.error || '采集失败，请检查链接是否可公网访问' };
    }
    const paragraphs = data.clean_html ? cleanHtmlToParagraphs(data.clean_html) : [];
    const finalParagraphs =
      paragraphs.length > 0
        ? paragraphs
        : (data.markdown || '')
            .split(/\n{2,}/)
            .map((s) => s.trim())
            .filter(Boolean);

    let hostLabel = '外部精选';
    try {
      hostLabel = new URL(data.source_url).hostname.replace(/^www\./, '');
    } catch {}

    const article: OpinionArticle = {
      id: `extracted-${data.id}-${data.url_hash.slice(0, 8)}`,
      sourceId: 'yicai',
      sourceName: hostLabel,
      column: '链接采编·纯净正文',
      author: data.author || '专栏作者',
      title: data.title || '采编文章',
      publishedAt: (data.publish_date || new Date().toISOString()).slice(0, 10),
      issueLabel: `SQLite 归档 #${data.id}`,
      tier: 'live_cache',
      summary: data.summary || '',
      paragraphs: finalParagraphs,
      keyTakeaways: ['已完成网页导航/广告/脚本深度净化，以纯净正文格式离线保存'],
      sourceUrl: data.source_url,
      cachedAt: Date.now(),
    };

    const existingLive = await loadOpinionsLiveCacheIdb();
    const mergedLive: OpinionsLiveCachePack = {
      version: existingLive?.version || '2026.11.2',
      syncedAt: Date.now(),
      articles: [
        article,
        ...(existingLive?.articles || []).filter((a) => a.id !== article.id),
      ],
      channelStatuses: existingLive?.channelStatuses || [],
    };
    await saveOpinionsLiveCacheIdb(mergedLive);
    if (finalParagraphs.length > 0) {
      await saveOpinionFullTextIdb(article.id, finalParagraphs);
    }
    return { ok: true, article };
  } catch {
    return { ok: false, error: '网络请求异常，请确认本地服务已启动' };
  }
}

export async function fetchAndCacheOpinionFullTextIdb(
  article: OpinionArticle
): Promise<{ ok: boolean; paragraphs: string[]; fullTextMap: Record<string, { paragraphs: string[]; cachedAt: number }> }> {
  const currentMap = await loadOpinionsFullTextsMapIdb();
  if (!article.sourceUrl) {
    return {
      ok: article.paragraphs.length > 0,
      paragraphs: article.paragraphs,
      fullTextMap: currentMap,
    };
  }
  try {
    const res = await fetchWithTimeout(
      `/api/opinions/article-text?url=${encodeURIComponent(article.sourceUrl)}`,
      { cache: 'no-store', headers: { Accept: 'application/json' } },
      14000
    );
    if (!res.ok) {
      return { ok: false, paragraphs: article.paragraphs, fullTextMap: currentMap };
    }
    const rawText = await res.text();
    const data = JSON.parse(rawText) as {
      ok?: boolean;
      paragraphs?: string[];
      cleanHtml?: string;
    };
    const parsedFromHtml =
      data.cleanHtml && (!data.paragraphs || data.paragraphs.length === 0)
        ? cleanHtmlToParagraphs(data.cleanHtml)
        : [];
    const finalParagraphs =
      Array.isArray(data.paragraphs) && data.paragraphs.length > 0
        ? data.paragraphs
        : parsedFromHtml;
    if (data.ok && finalParagraphs.length > 0) {
      const updatedMap = await saveOpinionFullTextIdb(article.id, finalParagraphs);
      return { ok: true, paragraphs: finalParagraphs, fullTextMap: updatedMap };
    }
  } catch {}
  return { ok: false, paragraphs: article.paragraphs, fullTextMap: currentMap };
}

async function harvestDirectClientOpinionsFallback(): Promise<{
  ok: boolean;
  articles: OpinionArticle[];
  channelStatuses: OpinionsLiveCachePack['channelStatuses'];
}> {
  const now = Date.now();
  const collected: OpinionArticle[] = [];
  const channelStatuses: OpinionsLiveCachePack['channelStatuses'] = [];

  const stripTags = (raw: string) =>
    raw
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&quot;/gi, '"')
      .replace(/&ldquo;/gi, '“')
      .replace(/&rdquo;/gi, '”')
      .replace(/\s+/g, ' ')
      .trim();

  const fmtDate = (raw: string): string | null => {
    const m = raw.match(/(202[5-9])[-/.]?(\d{2})[-/.]?(\d{2})/);
    if (!m) return null;
    return `${m[1]}-${m[2]}-${m[3]}`;
  };

  const fetchViaCors = async (url: string, timeoutMs = 8500): Promise<{ ok: boolean; text: string; latencyMs: number }> => {
    const t0 = Date.now();
    try {
      const res = await fetchWithTimeout(
        `https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`,
        { cache: 'no-store' },
        timeoutMs
      );
      if (!res.ok) return { ok: false, text: '', latencyMs: Date.now() - t0 };
      const text = await res.text();
      return { ok: text.length > 150, text, latencyMs: Date.now() - t0 };
    } catch {
      return { ok: false, text: '', latencyMs: Date.now() - t0 };
    }
  };

  const [yicaiDirect, zaobaoCors, zjxcCors, caixinCors] = await Promise.all([
    (async () => {
      const t0 = Date.now();
      try {
        const res = await fetchWithTimeout(
          'https://www.yicai.com/api/ajax/getlatest?page=1&pagesize=45',
          { cache: 'no-store' },
          7500
        );
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data)) return { ok: true, data, latencyMs: Date.now() - t0 };
        }
      } catch {}
      const viaCors = await fetchViaCors('https://www.yicai.com/api/ajax/getlatest?page=1&pagesize=45', 8500);
      if (viaCors.ok) {
        try {
          const parsed = JSON.parse(viaCors.text);
          if (Array.isArray(parsed)) return { ok: true, data: parsed, latencyMs: viaCors.latencyMs };
        } catch {}
      }
      return { ok: false, data: [] as unknown[], latencyMs: Date.now() - t0 };
    })(),
    fetchViaCors('https://www.zaobao.com.sg/forum/editorial', 8500),
    fetchViaCors('https://zjnews.zjol.com.cn/zjxc/', 8500),
    fetchViaCors('https://weekly.caixin.com/', 8500),
  ]);

  // 1. Yicai
  {
    let count = 0;
    const seen = new Set<string>();
    for (const row of yicaiDirect.data as Array<{
      NewsTitle?: string;
      CreateDate?: string;
      url?: string;
      ChannelName?: string;
      NewsNotes?: string;
      NewsAuthor?: string;
    }>) {
      const title = (row?.NewsTitle || '').trim();
      const ch = (row?.ChannelName || '').trim();
      const combined = `${ch} ${title}`;
      if (!title || !/(编者按|一财社论|社论|评论|观点|洞察|商论)/.test(combined)) continue;
      const fullUrl = row?.url?.startsWith('http') ? row.url : `https://www.yicai.com${row?.url || ''}`;
      if (!fullUrl.startsWith('https://') || seen.has(fullUrl)) continue;
      seen.add(fullUrl);
      const dateStr = fmtDate(row?.CreateDate || '') || '2026-11-01';
      const notes = stripTags(row?.NewsNotes || '');
      collected.push({
        id: `live-yicai-${fullUrl.replace(/\D/g, '').slice(-10) || count}`,
        sourceId: 'yicai',
        sourceName: '《第一财经》',
        column: /编者按/.test(combined) ? '编者按' : /社论/.test(combined) ? '一财社论' : '商业评论',
        author: (row?.NewsAuthor || '').trim() || '第一财经评论员',
        title,
        publishedAt: dateStr,
        issueLabel: `${dateStr} ${ch || '评论'}`,
        tier: dateStr < '2026-11-01' ? 'offline_archive' : 'live_cache',
        summary: notes || `${title}——《第一财经》编者按与商业评论实时采编。`,
        paragraphs: notes ? [notes] : [],
        keyTakeaways: ['来源：《第一财经》官网评论与编者按频道'],
        sourceUrl: fullUrl,
        cachedAt: now,
      });
      count += 1;
      if (count >= 10) break;
    }
    channelStatuses.push({
      sourceId: 'yicai',
      sourceName: '《第一财经》',
      ok: yicaiDirect.ok || count > 0,
      fetchedCount: count,
      latencyMs: yicaiDirect.latencyMs,
    });
  }

  // 2. Zaobao
  {
    let count = 0;
    if (zaobaoCors.ok) {
      const seen = new Set<string>();
      const re = /<a[^>]+href="(\/forum\/editorial\/story[^"]+)"[^>]*>([\s\S]{6,220}?)<\/a>/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(zaobaoCors.text)) !== null && count < 8) {
        const href = `https://www.zaobao.com.sg${m[1]}`;
        const title = stripTags(m[2]);
        const dateStr = fmtDate(m[1]) || '2026-11-01';
        if (title.length >= 6 && !seen.has(href) && dateStr >= '2025-01-01') {
          seen.add(href);
          collected.push({
            id: `live-zaobao-${m[1].replace(/[^a-zA-Z0-9]/g, '').slice(-14)}`,
            sourceId: 'zaobao',
            sourceName: '《联合早报》',
            column: '社论',
            author: '联合早报社论委员会',
            title,
            publishedAt: dateStr,
            issueLabel: `${dateStr} 社论`,
            tier: dateStr < '2026-11-01' ? 'offline_archive' : 'live_cache',
            summary: `${title}——刊载于《联合早报》言论·社论栏目。`,
            paragraphs: [],
            keyTakeaways: ['来源：新加坡《联合早报》社论官方专栏'],
            sourceUrl: href,
            cachedAt: now,
          });
          count += 1;
        }
      }
    }
    channelStatuses.push({
      sourceId: 'zaobao',
      sourceName: '《联合早报》社论',
      ok: zaobaoCors.ok && count > 0,
      fetchedCount: count,
      latencyMs: zaobaoCors.latencyMs,
    });
  }

  // 3. ZJXC
  {
    let count = 0;
    if (zjxcCors.ok) {
      const seen = new Set<string>();
      const re = /<a[^>]+href="([^"]*\/zjxc\/202[5-9]\d{2}\/t(202[5-9]\d{4})_[^"]+\.shtml)"[^>]*>([\s\S]{4,160}?)<\/a>/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(zjxcCors.text)) !== null && count < 8) {
        const href = m[1].startsWith('http') ? m[1] : `https://zjnews.zjol.com.cn${m[1]}`;
        const dateStr = fmtDate(m[2]) || '2026-11-01';
        const title = stripTags(m[3]);
        if (href.startsWith('https://') && title.length >= 5 && !seen.has(href)) {
          seen.add(href);
          collected.push({
            id: `live-zjxc-${m[2]}-${count}`,
            sourceId: 'zjxc',
            sourceName: '浙江宣传',
            column: '浙江宣传专栏',
            author: '浙江宣传编辑部',
            title,
            publishedAt: dateStr,
            issueLabel: `${dateStr} 发布`,
            tier: dateStr < '2026-11-01' ? 'offline_archive' : 'live_cache',
            summary: `${title}——中共浙江省委宣传部“浙江宣传”权威专栏文章。`,
            paragraphs: [],
            keyTakeaways: ['来源：中共浙江省委宣传部“浙江宣传”'],
            sourceUrl: href,
            cachedAt: now,
          });
          count += 1;
        }
      }
    }
    channelStatuses.push({
      sourceId: 'zjxc',
      sourceName: '浙江宣传',
      ok: zjxcCors.ok && count > 0,
      fetchedCount: count,
      latencyMs: zjxcCors.latencyMs,
    });
  }

  // 4. Caixin
  {
    let count = 0;
    if (caixinCors.ok) {
      const seen = new Set<string>();
      const re = /<a[^>]+href="(https?:\/\/(?:weekly|opinion)\.caixin\.com\/(202[5-9]-\d{2}-\d{2})\/[^"]+\.html)"[^>]*>([\s\S]{5,180}?)<\/a>/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(caixinCors.text)) !== null && count < 8) {
        const href = m[1].replace(/^http:/, 'https:');
        const dateStr = m[2];
        const title = stripTags(m[3]);
        if (title.length >= 6 && !seen.has(href)) {
          seen.add(href);
          collected.push({
            id: `live-caixin-${dateStr}-${count}`,
            sourceId: 'caixin',
            sourceName: '《财新周刊》',
            column: /社评|社论/.test(title) ? '社评' : '周刊重点评论',
            author: '财新周刊编辑部',
            title,
            publishedAt: dateStr,
            issueLabel: `${dateStr} 财新周刊`,
            tier: dateStr < '2026-11-01' ? 'offline_archive' : 'live_cache',
            summary: `${title}——《财新周刊》深度社评与政策观察。`,
            paragraphs: [],
            keyTakeaways: ['来源：《财新周刊》社评栏目'],
            sourceUrl: href,
            cachedAt: now,
          });
          count += 1;
        }
      }
    }
    channelStatuses.push({
      sourceId: 'caixin',
      sourceName: '《财新周刊》社评',
      ok: caixinCors.ok && count > 0,
      fetchedCount: count,
      latencyMs: caixinCors.latencyMs,
    });
  }

  return {
    ok: collected.length > 0 || channelStatuses.some((c) => c.ok),
    articles: collected,
    channelStatuses,
  };
}

export async function harvestLiveOpinionsIdb(force = false): Promise<{
  ok: boolean;
  archivePack: OpinionsOfflineArchivePack | null;
  livePack: OpinionsLiveCachePack | null;
}> {
  try {
    await requestPersistentStorage();
  } catch {}
  const archivePack = await syncAndLoadOpinionsArchiveIdb();
  const existingLive = await loadOpinionsLiveCacheIdb();

  let syncedOk = false;
  let syncedAt = Date.now();
  let incoming: OpinionArticle[] = [];
  let channelStatuses: OpinionsLiveCachePack['channelStatuses'] = existingLive?.channelStatuses || [];

  try {
    const res = await fetchWithTimeout(
      `/api/opinions/live-feed${force ? '?force=1' : ''}`,
      {
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      },
      18000
    );
    if (res.ok) {
      const rawText = await res.text();
      if (rawText.trim().startsWith('{')) {
        const json = JSON.parse(rawText) as {
          ok?: boolean;
          syncedAt?: number;
          articles?: OpinionArticle[];
          channelStatuses?: OpinionsLiveCachePack['channelStatuses'];
        };
        if (json.ok || (Array.isArray(json.articles) && json.articles.length > 0)) {
          syncedOk = true;
          syncedAt = json.syncedAt || Date.now();
          incoming = Array.isArray(json.articles) ? json.articles : [];
          if (Array.isArray(json.channelStatuses) && json.channelStatuses.length > 0) {
            channelStatuses = json.channelStatuses;
          }
        }
      }
    }
  } catch {}

  // Fallback to direct client HTTPS multi-source sync if backend proxy is unavailable
  if (!syncedOk) {
    try {
      const direct = await harvestDirectClientOpinionsFallback();
      if (direct.ok) {
        syncedOk = true;
        syncedAt = Date.now();
        incoming = direct.articles;
        channelStatuses = direct.channelStatuses;
      }
    } catch {}
  }

  if (!syncedOk) {
    return { ok: false, archivePack, livePack: existingLive };
  }

  try {
    const { ARCHIVE_CUTOFF_DATE, OPINIONS_ARCHIVE_VERSION } = await import(
      '../data/opinionsArchivePack'
    );

    const archiveMap = new Map<string, OpinionArticle>();
    (archivePack?.articles || []).forEach((a) => archiveMap.set(a.id, a));

    const liveMap = new Map<string, OpinionArticle>();
    (existingLive?.articles || []).forEach((a) => liveMap.set(a.id, a));

    let archiveUpdated = false;
    for (const art of incoming) {
      if (art.publishedAt < ARCHIVE_CUTOFF_DATE) {
        if (!archiveMap.has(art.id)) {
          archiveUpdated = true;
        }
        archiveMap.set(art.id, { ...art, tier: 'offline_archive' });
      } else {
        liveMap.set(art.id, { ...art, tier: 'live_cache' });
      }
    }

    let finalArchivePack = archivePack;
    if (archiveUpdated) {
      const mergedArchived = Array.from(archiveMap.values()).sort((a, b) =>
        b.publishedAt.localeCompare(a.publishedAt)
      );
      finalArchivePack = {
        version: OPINIONS_ARCHIVE_VERSION,
        archivedCutoff: '2026-10-31',
        updatedAt: Date.now(),
        articles: mergedArchived,
      };
      await idbPut<ResourcePackRecord<OpinionsOfflineArchivePack>>(STORE_RESOURCE_PACKS, {
        id: OPINIONS_ARCHIVE_PACK_ID,
        version: OPINIONS_ARCHIVE_VERSION,
        updatedAt: finalArchivePack.updatedAt,
        itemCount: mergedArchived.length,
        payload: finalArchivePack,
      });
    }

    const mergedLive = Array.from(liveMap.values()).sort((a, b) =>
      b.publishedAt.localeCompare(a.publishedAt)
    );
    const livePack: OpinionsLiveCachePack = {
      version: OPINIONS_ARCHIVE_VERSION,
      syncedAt,
      articles: mergedLive,
      channelStatuses,
    };
    await saveOpinionsLiveCacheIdb(livePack);

    return { ok: true, archivePack: finalArchivePack, livePack };
  } catch {
    return { ok: false, archivePack, livePack: existingLive };
  }
}

export async function loadOpinionsUserStateIdb(): Promise<OpinionsUserStatePayload | null> {
  const rec = await idbGet<UserProgressRecord<OpinionsUserStatePayload>>(
    STORE_USER_PROGRESS,
    OPINIONS_USER_STATE_ID
  );
  return rec?.payload ?? null;
}

export async function saveOpinionsUserStateIdb(
  payload: OpinionsUserStatePayload
): Promise<boolean> {
  return idbPut<UserProgressRecord<OpinionsUserStatePayload>>(STORE_USER_PROGRESS, {
    id: OPINIONS_USER_STATE_ID,
    updatedAt: Date.now(),
    payload,
  });
}

const OPINIONS_ALLOWED_SOURCES = new Set<OpinionSourceId>([
  'qiushi',
  'zjxc',
  'zaobao',
  'banyuetan',
  'infzm',
  'lifeweek',
  'caixin',
  'liaowang',
  'yicai',
]);

export interface OpinionsBackupBundle {
  schema: 'smartcal_opinions_backup_v1' | 'smartcal_opinions_backup_v2';
  exportedAt: string;
  version: string;
  archiveArticles: OpinionArticle[];
  liveArticles: OpinionArticle[];
  fullTextMap: Record<string, { paragraphs: string[]; cachedAt: number }>;
  userState: OpinionsUserStatePayload | null;
}

export async function exportOpinionsBackupJson(): Promise<string> {
  const [archivePack, livePack, fullTextMap, userState, mod] = await Promise.all([
    syncAndLoadOpinionsArchiveIdb(),
    loadOpinionsLiveCacheIdb(),
    loadOpinionsFullTextsMapIdb(),
    loadOpinionsUserStateIdb(),
    import('../data/opinionsArchivePack'),
  ]);
  const bundle: OpinionsBackupBundle = {
    schema: 'smartcal_opinions_backup_v2',
    exportedAt: new Date().toISOString(),
    version: mod.OPINIONS_ARCHIVE_VERSION,
    archiveArticles: archivePack?.articles || [],
    liveArticles: livePack?.articles || [],
    fullTextMap,
    userState,
  };
  return JSON.stringify(bundle);
}

export async function exportOpinionsBackupBlob(options?: {
  compress?: boolean;
}): Promise<{ blob: Blob; compressed: boolean; articleCount: number; rawBytes: number }> {
  const [archivePack, livePack, fullTextMap, userState, mod] = await Promise.all([
    syncAndLoadOpinionsArchiveIdb(),
    loadOpinionsLiveCacheIdb(),
    loadOpinionsFullTextsMapIdb(),
    loadOpinionsUserStateIdb(),
    import('../data/opinionsArchivePack'),
  ]);
  const archiveArticles = archivePack?.articles || [];
  const liveArticles = livePack?.articles || [];
  const parts: BlobPart[] = [
    `{"schema":"smartcal_opinions_backup_v2","exportedAt":${JSON.stringify(new Date().toISOString())},"version":${JSON.stringify(mod.OPINIONS_ARCHIVE_VERSION)},"archiveArticles":[`,
  ];
  for (let i = 0; i < archiveArticles.length; i += 1) {
    if (i > 0) parts.push(',');
    parts.push(JSON.stringify(archiveArticles[i]));
  }
  parts.push('],"liveArticles":[');
  for (let i = 0; i < liveArticles.length; i += 1) {
    if (i > 0) parts.push(',');
    parts.push(JSON.stringify(liveArticles[i]));
  }
  parts.push(`],"fullTextMap":${JSON.stringify(fullTextMap)},"userState":${JSON.stringify(userState)}}`);
  const finalized = await finalizeBackupBlob(parts, Boolean(options?.compress));
  return {
    ...finalized,
    articleCount: archiveArticles.length + liveArticles.length,
  };
}

export async function importOpinionsBackup(
  input: File | Blob | string
): Promise<{ ok: boolean; importedCount: number; message: string }> {
  let rawText = '';
  try {
    rawText = await readBackupTextFromInput(input);
  } catch (err) {
    return {
      ok: false,
      importedCount: 0,
      message: err instanceof Error ? err.message : '读取备份文件失败',
    };
  }
  if (typeof rawText !== 'string' || !rawText.trim()) {
    return { ok: false, importedCount: 0, message: '备份文件内容为空' };
  }
  const parsed = safeJsonParse<unknown>(rawText);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, importedCount: 0, message: '备份文件不是有效的 JSON 格式或根结构不合法' };
  }
  const obj = parsed as Record<string, unknown>;
  if (
    obj.schema !== 'smartcal_opinions_backup_v1' &&
    obj.schema !== 'smartcal_opinions_backup_v2'
  ) {
    return { ok: false, importedCount: 0, message: '不支持的观点备份 schema 版本' };
  }

  await requestPersistentStorage();
  const mod = await import('../data/opinionsArchivePack');
  const sanitizeArticle = (raw: unknown): OpinionArticle | null => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const r = raw as Record<string, unknown>;
    const id = typeof r.id === 'string' ? r.id.trim().slice(0, 120) : '';
    const sourceId =
      typeof r.sourceId === 'string' && OPINIONS_ALLOWED_SOURCES.has(r.sourceId as OpinionSourceId)
        ? (r.sourceId as OpinionSourceId)
        : null;
    const title = typeof r.title === 'string' ? r.title.trim().slice(0, 260) : '';
    const publishedAt =
      typeof r.publishedAt === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.publishedAt.trim())
        ? r.publishedAt.trim()
        : null;
    if (!id || !sourceId || !title || !publishedAt) return null;

    const sourceMeta = mod.OPINION_SOURCES.find((s) => s.id === sourceId);
    const paragraphs = Array.isArray(r.paragraphs)
      ? r.paragraphs
          .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
          .slice(0, 400)
          .map((p) => p.trim().slice(0, 8000))
      : [];
    const keyTakeaways = Array.isArray(r.keyTakeaways)
      ? r.keyTakeaways
          .filter((k): k is string => typeof k === 'string' && k.trim().length > 0)
          .slice(0, 20)
          .map((k) => k.trim().slice(0, 600))
      : [];
    const summary =
      typeof r.summary === 'string' && r.summary.trim()
        ? r.summary.trim().slice(0, 800)
        : (paragraphs[0] || title).slice(0, 300);

    const rawUrl = typeof r.sourceUrl === 'string' ? r.sourceUrl.trim() : '';
    const safeUrl = /^https?:\/\/[^\s"'<>]+$/i.test(rawUrl) ? rawUrl.slice(0, 500) : undefined;
    return {
      id,
      sourceId,
      sourceName:
        typeof r.sourceName === 'string'
          ? r.sourceName.trim().slice(0, 60)
          : sourceMeta?.name || sourceId,
      column:
        typeof r.column === 'string'
          ? r.column.trim().slice(0, 60)
          : sourceMeta?.columnLabel || '评论',
      author: typeof r.author === 'string' ? r.author.trim().slice(0, 80) : '评论员',
      title,
      publishedAt,
      issueLabel:
        typeof r.issueLabel === 'string'
          ? r.issueLabel.trim().slice(0, 60)
          : publishedAt.slice(0, 7),
      tier: mod.classifyOpinionTier(publishedAt),
      summary,
      paragraphs,
      keyTakeaways,
      ...(safeUrl ? { sourceUrl: safeUrl } : {}),
      cachedAt:
        typeof r.cachedAt === 'number' && Number.isFinite(r.cachedAt) ? r.cachedAt : Date.now(),
    };
  };

  const incomingArchive = Array.isArray(obj.archiveArticles) ? obj.archiveArticles : [];
  const incomingLive = Array.isArray(obj.liveArticles) ? obj.liveArticles : [];

  const [existingArchive, existingLive, existingFullMap] = await Promise.all([
    syncAndLoadOpinionsArchiveIdb(),
    loadOpinionsLiveCacheIdb(),
    loadOpinionsFullTextsMapIdb(),
  ]);

  const archiveMap = new Map<string, OpinionArticle>();
  (existingArchive?.articles || []).forEach((a) => archiveMap.set(a.id, a));
  const liveMap = new Map<string, OpinionArticle>();
  (existingLive?.articles || []).forEach((a) => liveMap.set(a.id, a));

  let importedCount = 0;
  const allIncoming = [...incomingArchive, ...incomingLive];
  for (let i = 0; i < allIncoming.length; i += 1) {
    const clean = sanitizeArticle(allIncoming[i]);
    if (!clean) continue;
    importedCount += 1;
    if (clean.tier === 'offline_archive') {
      archiveMap.set(clean.id, clean);
    } else {
      liveMap.set(clean.id, clean);
    }
    if (i > 0 && i % 200 === 0) {
      await new Promise<void>((r) => setTimeout(r, 0));
    }
  }

  const mergedArchived = Array.from(archiveMap.values()).sort((a, b) =>
    b.publishedAt.localeCompare(a.publishedAt)
  );
  const mergedLive = Array.from(liveMap.values()).sort((a, b) =>
    b.publishedAt.localeCompare(a.publishedAt)
  );

  await idbPut<ResourcePackRecord<OpinionsOfflineArchivePack>>(STORE_RESOURCE_PACKS, {
    id: OPINIONS_ARCHIVE_PACK_ID,
    version: mod.OPINIONS_ARCHIVE_VERSION,
    updatedAt: Date.now(),
    itemCount: mergedArchived.length,
    payload: {
      version: mod.OPINIONS_ARCHIVE_VERSION,
      archivedCutoff: '2026-10-31',
      updatedAt: Date.now(),
      articles: mergedArchived,
    },
  });

  await saveOpinionsLiveCacheIdb({
    version: mod.OPINIONS_ARCHIVE_VERSION,
    syncedAt: Date.now(),
    articles: mergedLive,
    channelStatuses: existingLive?.channelStatuses || [],
  });

  if (obj.fullTextMap && typeof obj.fullTextMap === 'object' && !Array.isArray(obj.fullTextMap)) {
    const nextFullMap = { ...existingFullMap };
    const entries = Object.entries(obj.fullTextMap as Record<string, unknown>);
    for (let i = 0; i < entries.length; i += 1) {
      const [k, v] = entries[i];
      if (typeof k !== 'string' || !k.trim() || k.length > 120 || UNSAFE_JSON_KEYS.has(k)) continue;
      if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
      const rec = v as Record<string, unknown>;
      if (!Array.isArray(rec.paragraphs)) continue;
      const paras = rec.paragraphs
        .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
        .slice(0, 400)
        .map((p) => p.trim().slice(0, 8000));
      if (paras.length > 0) {
        nextFullMap[k] = {
          paragraphs: paras,
          cachedAt:
            typeof rec.cachedAt === 'number' && Number.isFinite(rec.cachedAt)
              ? rec.cachedAt
              : Date.now(),
        };
      }
      if (i > 0 && i % 200 === 0) {
        await new Promise<void>((r) => setTimeout(r, 0));
      }
    }
    await idbPut<ResourcePackRecord<Record<string, { paragraphs: string[]; cachedAt: number }>>>(
      STORE_RESOURCE_PACKS,
      {
        id: OPINIONS_FULLTEXT_MAP_ID,
        version: mod.OPINIONS_ARCHIVE_VERSION,
        updatedAt: Date.now(),
        itemCount: Object.keys(nextFullMap).length,
        payload: nextFullMap,
      }
    );
  }

  if (obj.userState && typeof obj.userState === 'object' && !Array.isArray(obj.userState)) {
    const us = obj.userState as Record<string, unknown>;
    const cleanIds = (val: unknown) =>
      Array.isArray(val)
        ? val.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
        : [];
    const safeSource =
      us.selectedSource === 'all' ||
      (typeof us.selectedSource === 'string' &&
        OPINIONS_ALLOWED_SOURCES.has(us.selectedSource as OpinionSourceId))
        ? (us.selectedSource as 'all' | OpinionSourceId)
        : 'all';
    const safeTier =
      us.tierFilter === 'all' ||
      us.tierFilter === 'offline_archive' ||
      us.tierFilter === 'live_cache' ||
      us.tierFilter === 'bookmarks'
        ? us.tierFilter
        : 'all';
    const safeYear =
      us.yearFilter === 'all' || us.yearFilter === '2026' || us.yearFilter === '2025'
        ? us.yearFilter
        : 'all';
    const safeFont =
      us.fontSize === 'sm' || us.fontSize === 'md' || us.fontSize === 'lg' ? us.fontSize : 'md';
    await saveOpinionsUserStateIdb({
      bookmarkedIds: cleanIds(us.bookmarkedIds),
      readIds: cleanIds(us.readIds),
      selectedSource: safeSource,
      tierFilter: safeTier,
      yearFilter: safeYear,
      selectedArticleId:
        typeof us.selectedArticleId === 'string' ? us.selectedArticleId.slice(0, 120) : null,
      einkMode: Boolean(us.einkMode),
      fontSize: safeFont,
    });
  }

  return {
    ok: importedCount > 0,
    importedCount,
    message:
      importedCount > 0
        ? `已无上限校验并恢复 ${importedCount} 篇评论及完整离线正文`
        : '未检测到合法评论条目',
  };
}

export async function importOpinionsBackupJson(
  rawText: string
): Promise<{ ok: boolean; importedCount: number; message: string }> {
  return importOpinionsBackup(rawText);
}

// -------------------------------------------------------------
// 全站无上限离线库全量备份与恢复 (IndexedDB 全存储 + 本地用户数据)
// -------------------------------------------------------------

const VAULT_LOCAL_STORAGE_ALLOWLIST = new Set<string>([
  'smart_calendar_events_v2',
  'smart_calendar_categories_v2',
  'smart_calendar_settings_v2',
  'simple_calendar_countdowns_v1',
  'smartcal_ticktick_workspace_v1',
  'keep_quick_notes_v1',
  'keep_custom_labels_v1',
  'apple_health_store_v1',
  'calendar_focus_prefs_v1',
  'calendar_focus_sessions_v1',
  'user_device_detected_location',
  'weather_saved_location_v2',
]);

export interface FullVaultBackupResult {
  ok: boolean;
  restoredResourcePacks: number;
  restoredLawFullTexts: number;
  restoredProgress: number;
  restoredLocalKeys: number;
  message: string;
}

export async function exportFullVaultBackupBlob(options?: {
  compress?: boolean;
  onProgress?: (pct: number, stage: string) => void;
}): Promise<{ blob: Blob; compressed: boolean; totalRecords: number; rawBytes: number }> {
  options?.onProgress?.(10, '正在读取 IndexedDB 离线资源库...');
  const [resourcePacks, lawFullTexts, userProgress] = await Promise.all([
    idbGetAll<ResourcePackRecord>(STORE_RESOURCE_PACKS),
    idbGetAll<LawFullTextRecord>(STORE_LAW_FULLTEXTS),
    idbGetAll<UserProgressRecord>(STORE_USER_PROGRESS),
  ]);

  options?.onProgress?.(45, '正在收集本地日程、待办、笔记与设置...');
  const localData: Record<string, string> = {};
  if (typeof localStorage !== 'undefined') {
    for (const key of VAULT_LOCAL_STORAGE_ALLOWLIST) {
      try {
        const val = localStorage.getItem(key);
        if (typeof val === 'string') {
          localData[key] = val;
        }
      } catch {}
    }
  }

  options?.onProgress?.(70, '正在流式分块打包大体积离线档案...');
  const parts: BlobPart[] = [
    `{"schema":"smartcal_full_vault_v2","exportedAt":${JSON.stringify(new Date().toISOString())},"localStorage":${JSON.stringify(localData)},"indexedDb":{"resourcePacks":[`,
  ];

  for (let i = 0; i < resourcePacks.length; i += 1) {
    if (i > 0) parts.push(',');
    parts.push(JSON.stringify(resourcePacks[i]));
    if (i > 0 && i % 20 === 0) {
      await new Promise<void>((r) => setTimeout(r, 0));
    }
  }
  parts.push('],"lawFullTexts":[');
  for (let i = 0; i < lawFullTexts.length; i += 1) {
    if (i > 0) parts.push(',');
    parts.push(JSON.stringify(lawFullTexts[i]));
    if (i > 0 && i % 50 === 0) {
      await new Promise<void>((r) => setTimeout(r, 0));
    }
  }
  parts.push('],"userProgress":[');
  for (let i = 0; i < userProgress.length; i += 1) {
    if (i > 0) parts.push(',');
    parts.push(JSON.stringify(userProgress[i]));
  }
  parts.push(']}}');

  options?.onProgress?.(90, options?.compress ? '正在压缩离线档案 (.json.gz)...' : '正在生成离线备份文件...');
  const finalized = await finalizeBackupBlob(parts, Boolean(options?.compress));
  options?.onProgress?.(100, '导出完成');
  return {
    ...finalized,
    totalRecords: resourcePacks.length + lawFullTexts.length + userProgress.length + Object.keys(localData).length,
  };
}

export async function importFullVaultBackup(
  input: File | Blob | string,
  onProgress?: (pct: number, stage: string) => void
): Promise<FullVaultBackupResult> {
  onProgress?.(10, '正在读取并解压备份文件...');
  let rawText = '';
  try {
    rawText = await readBackupTextFromInput(input);
  } catch (err) {
    return {
      ok: false,
      restoredResourcePacks: 0,
      restoredLawFullTexts: 0,
      restoredProgress: 0,
      restoredLocalKeys: 0,
      message: err instanceof Error ? err.message : '读取备份文件失败',
    };
  }
  if (!rawText || !rawText.trim()) {
    return {
      ok: false,
      restoredResourcePacks: 0,
      restoredLawFullTexts: 0,
      restoredProgress: 0,
      restoredLocalKeys: 0,
      message: '备份文件内容为空',
    };
  }

  onProgress?.(25, '正在执行安全校验与结构解析...');
  const parsed = safeJsonParse<unknown>(rawText);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      ok: false,
      restoredResourcePacks: 0,
      restoredLawFullTexts: 0,
      restoredProgress: 0,
      restoredLocalKeys: 0,
      message: '备份文件不是合法的 JSON 结构',
    };
  }
  const root = parsed as Record<string, unknown>;

  // Graceful compatibility: if user picked an opinions backup here, route seamlessly
  if (root.schema === 'smartcal_opinions_backup_v1' || root.schema === 'smartcal_opinions_backup_v2') {
    const opRes = await importOpinionsBackup(rawText);
    return {
      ok: opRes.ok,
      restoredResourcePacks: opRes.ok ? 2 : 0,
      restoredLawFullTexts: 0,
      restoredProgress: opRes.ok ? 1 : 0,
      restoredLocalKeys: 0,
      message: opRes.message,
    };
  }

  // Graceful compatibility: calendar-only backup
  if (!root.schema && Array.isArray(root.events)) {
    const { importDatabaseBackup } = await import('./storage');
    const calRes = importDatabaseBackup(rawText);
    return {
      ok: calRes.success,
      restoredResourcePacks: 0,
      restoredLawFullTexts: 0,
      restoredProgress: 0,
      restoredLocalKeys: calRes.success ? 1 : 0,
      message: calRes.success
        ? `已兼容恢复 ${calRes.eventCount} 条日程备份`
        : calRes.error || '日程备份格式校验失败',
    };
  }

  if (root.schema !== 'smartcal_full_vault_v2') {
    return {
      ok: false,
      restoredResourcePacks: 0,
      restoredLawFullTexts: 0,
      restoredProgress: 0,
      restoredLocalKeys: 0,
      message: '不支持的备份 schema 版本',
    };
  }

  await requestPersistentStorage();

  // 1. Validate & restore allowlisted localStorage keys
  let restoredLocalKeys = 0;
  if (root.localStorage && typeof root.localStorage === 'object' && !Array.isArray(root.localStorage)) {
    const lsObj = root.localStorage as Record<string, unknown>;
    const { importDatabaseBackup } = await import('./storage');
    const calEventsRaw = lsObj['smart_calendar_events_v2'];
    const calCatsRaw = lsObj['smart_calendar_categories_v2'];
    const calSettingsRaw = lsObj['smart_calendar_settings_v2'];
    if (typeof calEventsRaw === 'string') {
      const evParsed = safeJsonParse<unknown>(calEventsRaw);
      const catsParsed = typeof calCatsRaw === 'string' ? safeJsonParse<unknown>(calCatsRaw) : undefined;
      const settingsParsed = typeof calSettingsRaw === 'string' ? safeJsonParse<unknown>(calSettingsRaw) : undefined;
      if (Array.isArray(evParsed)) {
        const res = importDatabaseBackup(
          JSON.stringify({
            events: evParsed,
            categories: Array.isArray(catsParsed) ? catsParsed : undefined,
            settings: settingsParsed && typeof settingsParsed === 'object' ? settingsParsed : undefined,
          })
        );
        if (res.success) restoredLocalKeys += 1;
      }
    }

    for (const [key, val] of Object.entries(lsObj)) {
      if (
        !VAULT_LOCAL_STORAGE_ALLOWLIST.has(key) ||
        key === 'smart_calendar_events_v2' ||
        key === 'smart_calendar_categories_v2' ||
        key === 'smart_calendar_settings_v2'
      ) {
        continue;
      }
      if (typeof val !== 'string' || val.length > 4_500_000) continue;
      const parsedVal = safeJsonParse<unknown>(val);
      if (parsedVal === null) continue;
      try {
        localStorage.setItem(key, JSON.stringify(stripUnsafeKeysDeep(parsedVal)));
        restoredLocalKeys += 1;
      } catch {}
    }
  }

  // 2. Validate & batch-restore IndexedDB stores without 8MB cap
  const idbObj =
    root.indexedDb && typeof root.indexedDb === 'object' && !Array.isArray(root.indexedDb)
      ? (root.indexedDb as Record<string, unknown>)
      : {};

  onProgress?.(50, '正在分批写入 IndexedDB 离线资源包...');
  const cleanPacks: ResourcePackRecord[] = [];
  if (Array.isArray(idbObj.resourcePacks)) {
    for (const raw of idbObj.resourcePacks) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      const r = raw as Record<string, unknown>;
      const id = typeof r.id === 'string' ? r.id.trim().slice(0, 120) : '';
      if (!id || UNSAFE_JSON_KEYS.has(id) || r.payload === undefined) continue;
      cleanPacks.push({
        id,
        version: typeof r.version === 'string' ? r.version.slice(0, 64) : 'restored',
        updatedAt: typeof r.updatedAt === 'number' && Number.isFinite(r.updatedAt) ? r.updatedAt : Date.now(),
        itemCount: typeof r.itemCount === 'number' && Number.isFinite(r.itemCount) ? r.itemCount : 0,
        payload: stripUnsafeKeysDeep(r.payload),
      });
    }
  }
  const restoredResourcePacks = await idbPutBatch(STORE_RESOURCE_PACKS, cleanPacks, 10);

  onProgress?.(75, '正在写入法律法规与全文离线缓存...');
  const cleanLaws: LawFullTextRecord[] = [];
  if (Array.isArray(idbObj.lawFullTexts)) {
    for (const raw of idbObj.lawFullTexts) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      const r = raw as Record<string, unknown>;
      const id = typeof r.id === 'string' ? r.id.trim().slice(0, 160) : '';
      const text = typeof r.text === 'string' ? r.text : '';
      if (!id || !text || UNSAFE_JSON_KEYS.has(id)) continue;
      cleanLaws.push({
        id,
        text,
        cachedAt: typeof r.cachedAt === 'number' && Number.isFinite(r.cachedAt) ? r.cachedAt : Date.now(),
      });
    }
  }
  const restoredLawFullTexts = await idbPutBatch(STORE_LAW_FULLTEXTS, cleanLaws, 40);

  onProgress?.(90, '正在恢复学习进度、书签与待办状态...');
  const cleanProgress: UserProgressRecord[] = [];
  if (Array.isArray(idbObj.userProgress)) {
    for (const raw of idbObj.userProgress) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      const r = raw as Record<string, unknown>;
      const id = typeof r.id === 'string' ? r.id.trim().slice(0, 120) : '';
      if (!id || UNSAFE_JSON_KEYS.has(id) || r.payload === undefined) continue;
      cleanProgress.push({
        id,
        updatedAt: typeof r.updatedAt === 'number' && Number.isFinite(r.updatedAt) ? r.updatedAt : Date.now(),
        payload: stripUnsafeKeysDeep(r.payload),
      });
    }
  }
  const restoredProgress = await idbPutBatch(STORE_USER_PROGRESS, cleanProgress, 20);

  onProgress?.(100, '全量恢复完成');
  const totalRestored = restoredResourcePacks + restoredLawFullTexts + restoredProgress + restoredLocalKeys;
  return {
    ok: totalRestored > 0,
    restoredResourcePacks,
    restoredLawFullTexts,
    restoredProgress,
    restoredLocalKeys,
    message:
      totalRestored > 0
        ? `已安全恢复全站离线备份：资源包 ${restoredResourcePacks} 项、法条全文 ${restoredLawFullTexts} 篇、进度状态 ${restoredProgress} 项、本地数据 ${restoredLocalKeys} 项`
        : '备份中未检测到可恢复的有效数据项',
  };
}

// -------------------------------------------------------------
// 人生指南（HowToLiveBetter 全 35 节 785 条 + 9 篇专题 + 生活自查 + IndexedDB 离线存档）
// -------------------------------------------------------------

const LIFE_GUIDE_CORPUS_PACK_ID = 'life_guide_corpus_v1';
const LIFE_GUIDE_DOCS_PACK_ID = 'life_guide_docs_v1';
const LIFE_GUIDE_USER_STATE_ID = 'life_guide_user_state_v1';

export interface LifeGuideUserStatePayload {
  doneEntryIds: string[];
  todoEntryIds: string[];
  bookmarkedIds: string[];
  selfcheckProfile: SelfCheckProfile;
  selfcheckDisabledMods: SelfCheckModule[];
  selfcheckAnswers: Record<string, 'y' | 'n' | 's'>;
  lastMode?: 'explore' | 'selfcheck' | 'docs' | 'saved';
  lastChapterSec?: number;
  lastEntryId?: string | null;
  lastDocId?: string | null;
}

export async function syncAndLoadLifeGuideCorpusIdb(
  forceRewrite = false
): Promise<LifeGuideCorpusPack | null> {
  try {
    const { LIFE_GUIDE_VERSION, loadBuiltInLifeGuideCorpus } = await import(
      '../data/lifeGuideData'
    );
    if (!forceRewrite) {
      const existing = await idbGet<ResourcePackRecord<LifeGuideCorpusPack>>(
        STORE_RESOURCE_PACKS,
        LIFE_GUIDE_CORPUS_PACK_ID
      );
      if (
        existing?.version === LIFE_GUIDE_VERSION &&
        existing.payload?.chapters?.length >= 35
      ) {
        return existing.payload;
      }
    }

    const pack = await loadBuiltInLifeGuideCorpus();
    const totalEntries = pack.chapters.reduce((sum, ch) => sum + ch.entries.length, 0);
    await requestPersistentStorage();
    await idbPut<ResourcePackRecord<LifeGuideCorpusPack>>(STORE_RESOURCE_PACKS, {
      id: LIFE_GUIDE_CORPUS_PACK_ID,
      version: pack.version,
      updatedAt: Date.now(),
      itemCount: totalEntries,
      payload: pack,
    });
    return pack;
  } catch {
    return null;
  }
}

export async function syncAndLoadLifeGuideDocsIdb(
  forceRewrite = false
): Promise<LifeGuideDocsPack | null> {
  try {
    const { LIFE_GUIDE_VERSION, loadBuiltInLifeGuideDocs } = await import(
      '../data/lifeGuideData'
    );
    if (!forceRewrite) {
      const existing = await idbGet<ResourcePackRecord<LifeGuideDocsPack>>(
        STORE_RESOURCE_PACKS,
        LIFE_GUIDE_DOCS_PACK_ID
      );
      if (
        existing?.version === LIFE_GUIDE_VERSION &&
        existing.payload?.docs?.length >= 9
      ) {
        return existing.payload;
      }
    }

    const pack = await loadBuiltInLifeGuideDocs();
    await idbPut<ResourcePackRecord<LifeGuideDocsPack>>(STORE_RESOURCE_PACKS, {
      id: LIFE_GUIDE_DOCS_PACK_ID,
      version: pack.version,
      updatedAt: Date.now(),
      itemCount: pack.docs.length,
      payload: pack,
    });
    return pack;
  } catch {
    return null;
  }
}

export async function loadLifeGuideUserStateIdb(): Promise<LifeGuideUserStatePayload | null> {
  const rec = await idbGet<UserProgressRecord<LifeGuideUserStatePayload>>(
    STORE_USER_PROGRESS,
    LIFE_GUIDE_USER_STATE_ID
  );
  return rec?.payload ?? null;
}

export async function saveLifeGuideUserStateIdb(
  payload: LifeGuideUserStatePayload
): Promise<boolean> {
  return idbPut<UserProgressRecord<LifeGuideUserStatePayload>>(STORE_USER_PROGRESS, {
    id: LIFE_GUIDE_USER_STATE_ID,
    updatedAt: Date.now(),
    payload,
  });
}

// -------------------------------------------------------------
// 宏观经济指标 (2016-01 至 2026-11 校准离线库 + 实时同步快照 IndexedDB)
// -------------------------------------------------------------

const MACRO_ARCHIVE_PACK_ID = 'macro_offline_archive_v1';
const MACRO_LIVE_SNAPSHOT_ID = 'macro_live_snapshot_v1';

export async function syncAndLoadMacroArchiveIdb(): Promise<MacroOfflineArchiveJson | null> {
  try {
    const mod = await import('../data/macroOfflineArchive');
    const existing = await idbGet<ResourcePackRecord<MacroOfflineArchiveJson>>(
      STORE_RESOURCE_PACKS,
      MACRO_ARCHIVE_PACK_ID
    );
    if (
      existing &&
      existing.version === mod.MACRO_OFFLINE_ARCHIVE_VERSION &&
      existing.payload?.months?.length >= 130
    ) {
      return existing.payload;
    }
    await requestPersistentStorage();
    await idbPut<ResourcePackRecord<MacroOfflineArchiveJson>>(STORE_RESOURCE_PACKS, {
      id: MACRO_ARCHIVE_PACK_ID,
      version: mod.MACRO_OFFLINE_ARCHIVE_VERSION,
      updatedAt: Date.now(),
      itemCount: mod.MACRO_OFFLINE_ARCHIVE.months.length,
      payload: mod.MACRO_OFFLINE_ARCHIVE,
    });
    return mod.MACRO_OFFLINE_ARCHIVE;
  } catch {
    return null;
  }
}

export async function saveLiveMacroSnapshotIdb(items: MacroIndicator[]): Promise<boolean> {
  if (!Array.isArray(items) || items.length === 0) return false;
  return idbPut<ResourcePackRecord<MacroIndicator[]>>(STORE_RESOURCE_PACKS, {
    id: MACRO_LIVE_SNAPSHOT_ID,
    version: '2026.11.30',
    updatedAt: Date.now(),
    itemCount: items.length,
    payload: items,
  });
}

export async function loadLiveMacroSnapshotIdb(): Promise<MacroIndicator[] | null> {
  const rec = await idbGet<ResourcePackRecord<MacroIndicator[]>>(
    STORE_RESOURCE_PACKS,
    MACRO_LIVE_SNAPSHOT_ID
  );
  if (rec && Array.isArray(rec.payload) && rec.payload.length > 0) {
    return rec.payload;
  }
  return null;
}

let prewarmStarted = false;

/**
 * Silently warms IndexedDB with full expanded English, Legal, Commentary, Life Guide & Macro corpora
 * in idle time after app launch, and requests durable storage persistence.
 */
export function scheduleIdleOfflineDbPrewarm(): void {
  if (prewarmStarted || typeof window === 'undefined') return;
  prewarmStarted = true;

  const run = async () => {
    try {
      await requestPersistentStorage();
      const [englishExpandedMod, ieltsMod, lawsExpandedMod] = await Promise.all([
        import('../data/englishExpandedPack'),
        import('../data/ieltsData'),
        import('../data/lawsExpandedPack'),
      ]);
      await Promise.all([
        syncAndLoadExplorePackIdb({
          vocab: englishExpandedMod.COMPLETE_VAULT_VOCAB,
          nceLessons: englishExpandedMod.COMPLETE_NCE_LESSONS,
          listening179Count: englishExpandedMod.COMPLETE_LISTENING_179.length,
          speakingCount: englishExpandedMod.COMPLETE_SPEAKING_PROMPTS.length,
          synonymCount: englishExpandedMod.COMPLETE_SYNONYM_538.length,
          tfngCount: ieltsMod.TFNG_DRILLS.length,
          grammarCount: englishExpandedMod.COMPLETE_GRAMMAR_MODULES.length,
        }),
        saveFullEnglishCorpusIdb({
          vocab: englishExpandedMod.COMPLETE_VAULT_VOCAB,
          nceLessons: englishExpandedMod.COMPLETE_NCE_LESSONS,
          listening179: englishExpandedMod.COMPLETE_LISTENING_179,
          speakingPrompts: englishExpandedMod.COMPLETE_SPEAKING_PROMPTS,
          synonyms538: englishExpandedMod.COMPLETE_SYNONYM_538,
          grammarModules: englishExpandedMod.COMPLETE_GRAMMAR_MODULES,
        }),
        syncAndLoadLawsPackIdb({
          laws: lawsExpandedMod.COMPLETE_LAW_DOCUMENTS,
          caseCount: lawsExpandedMod.COMPLETE_JUDICIAL_CASES.length,
          timeframeCount: lawsExpandedMod.COMPLETE_LEGAL_TIMEFRAMES.length,
        }),
        saveFullLawsCorpusIdb({
          laws: lawsExpandedMod.COMPLETE_LAW_DOCUMENTS,
          cases: lawsExpandedMod.COMPLETE_JUDICIAL_CASES,
          timeframes: lawsExpandedMod.COMPLETE_LEGAL_TIMEFRAMES,
        }),
        syncAndLoadOpinionsArchiveIdb(),
        syncAndLoadLifeGuideCorpusIdb(),
        syncAndLoadLifeGuideDocsIdb(),
        syncAndLoadMacroArchiveIdb(),
      ]);
    } catch {}
  };

  if ('requestIdleCallback' in window && typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(() => {
      void run();
    }, { timeout: 4000 });
  } else {
    window.setTimeout(() => {
      void run();
    }, 1600);
  }
}
