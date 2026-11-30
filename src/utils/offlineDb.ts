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

function openOfflineDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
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
          db.close();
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

async function idbGet<T>(storeName: string, key: string): Promise<T | null> {
  const db = await openOfflineDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readonly');
      const store = tx.objectStore(storeName);
      const req = store.get(key);
      req.onsuccess = () => resolve((req.result as T) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbGetAll<T>(storeName: string): Promise<T[]> {
  const db = await openOfflineDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readonly');
      const store = tx.objectStore(storeName);
      const req = store.getAll();
      req.onsuccess = () => resolve(Array.isArray(req.result) ? (req.result as T[]) : []);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

async function idbPut<T>(storeName: string, value: T): Promise<boolean> {
  const db = await openOfflineDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      store.put(value);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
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
    progressBytes,
    totalIdbBytes: englishBytes + lawsPackBytes + lawsFullTextBytes + opinionsBytes + lifeGuideBytes + progressBytes,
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
    const res = await fetch(`/api/opinions/article-text?url=${encodeURIComponent(article.sourceUrl)}`);
    if (!res.ok) {
      return { ok: false, paragraphs: article.paragraphs, fullTextMap: currentMap };
    }
    const data = (await res.json()) as { ok?: boolean; paragraphs?: string[] };
    if (data.ok && Array.isArray(data.paragraphs) && data.paragraphs.length > 0) {
      const updatedMap = await saveOpinionFullTextIdb(article.id, data.paragraphs);
      return { ok: true, paragraphs: data.paragraphs, fullTextMap: updatedMap };
    }
  } catch {}
  return { ok: false, paragraphs: article.paragraphs, fullTextMap: currentMap };
}

export async function harvestLiveOpinionsIdb(force = false): Promise<{
  ok: boolean;
  archivePack: OpinionsOfflineArchivePack | null;
  livePack: OpinionsLiveCachePack | null;
}> {
  await requestPersistentStorage();
  const archivePack = await syncAndLoadOpinionsArchiveIdb();
  const existingLive = await loadOpinionsLiveCacheIdb();

  try {
    const res = await fetch(`/api/opinions/live-feed${force ? '?force=1' : ''}`);
    if (!res.ok) {
      return { ok: false, archivePack, livePack: existingLive };
    }
    const json = (await res.json()) as {
      ok?: boolean;
      syncedAt?: number;
      articles?: OpinionArticle[];
      channelStatuses?: OpinionsLiveCachePack['channelStatuses'];
    };

    const { ARCHIVE_CUTOFF_DATE, OPINIONS_ARCHIVE_VERSION } = await import(
      '../data/opinionsArchivePack'
    );

    const incoming = Array.isArray(json.articles) ? json.articles : [];
    const archiveMap = new Map<string, OpinionArticle>();
    (archivePack?.articles || []).forEach((a) => archiveMap.set(a.id, a));

    const liveMap = new Map<string, OpinionArticle>();
    (existingLive?.articles || []).forEach((a) => liveMap.set(a.id, a));

    let archiveUpdated = false;
    for (const art of incoming) {
      if (art.publishedAt < ARCHIVE_CUTOFF_DATE) {
        // Pre-2026-11 articles discovered online are promoted permanently into the offline archive!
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
      syncedAt: json.syncedAt || Date.now(),
      articles: mergedLive,
      channelStatuses: json.channelStatuses || existingLive?.channelStatuses || [],
    };
    await saveOpinionsLiveCacheIdb(livePack);

    return { ok: Boolean(json.ok), archivePack: finalArchivePack, livePack };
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

let prewarmStarted = false;

/**
 * Silently warms IndexedDB with full expanded English, Legal, Commentary & Life Guide corpora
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
