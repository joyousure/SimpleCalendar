/**
 * Khan Academy-inspired Learning & Mastery Engine powered by complete offline cn-math-taxonomy corpus.
 * Covers 11 K-12 subjects, 4,234 knowledge points, 6,671 prerequisite edges, 17,104 questions,
 * 1,039 MOE curriculum standard clauses, 30 English daily lessons, and textbook edition mappings.
 */

export type TaxonomySubject =
  | 'math'
  | 'chinese'
  | 'english'
  | 'physics'
  | 'chemistry'
  | 'biology'
  | 'history'
  | 'geography'
  | 'morality'
  | 'science'
  | 'politics';

export type EducationStage = 'primary' | 'junior' | 'senior';

export type MasteryLevel = 'unstarted' | 'familiar' | 'proficient' | 'mastered';

export interface TaxonomyTopic {
  id: string;
  name: string;
  subject?: TaxonomySubject;
  domain: string;
  grade: number;
  semester?: string;
  chapter: string;
  type?: string;
  description: string;
  mastery_criteria?: string[];
  diagnostic_question?: {
    question: string;
    answer: string;
  };
  external?: boolean;
  standards?: Array<{
    id: string;
    confidence?: string;
  }>;
}

export interface TaxonomyDependency {
  topicId: string;
  prerequisiteId: string;
  strength: 'hard' | 'soft';
  reason?: string;
}

export interface TaxonomyChoice {
  key: string;
  text: string;
}

export interface TaxonomyQuestion {
  id: string;
  topicId: string;
  difficulty?: 'basic' | 'medium' | 'hard' | string;
  type: 'choice' | 'numeric' | 'short' | 'self' | string;
  prompt: string;
  choices?: TaxonomyChoice[];
  answer: string;
  explanation?: string;
  verify?: string;
}

export interface CurriculumStandardItem {
  id: string;
  domain?: string;
  section?: string;
  clause?: string;
  text: string;
  page_or_ref?: string;
  subject?: string;
  stage?: string;
}

export interface EnglishDailyLesson {
  day: number;
  sentence: string;
  translation: string;
  words: Array<{ en: string; zh: string }>;
  tip?: string;
  variants?: Array<{ en: string; zh: string }>;
}

export interface SubjectCatalogMeta {
  id: TaxonomySubject;
  name: string;
  shortName: string;
  editionNote: string;
  accentHex: string;
  questionFile: string;
}

export const SUBJECT_CATALOG: SubjectCatalogMeta[] = [
  {
    id: 'math',
    name: '数学',
    shortName: '数学',
    editionNote: '小学一至六 · 初中七至九 · 高中必修一二/选必一至三 · 人教版',
    accentHex: '#2563EB',
    questionFile: 'math.json',
  },
  {
    id: 'chinese',
    name: '语文',
    shortName: '语文',
    editionNote: '一至九年级 · 高中必修上下/选必上中下 · 统编版',
    accentHex: '#B45309',
    questionFile: 'chinese.json',
  },
  {
    id: 'english',
    name: '英语',
    shortName: '英语',
    editionNote: '三至九年级 · 高中必修一至三/选必一至四',
    accentHex: '#0D9488',
    questionFile: 'english.json',
  },
  {
    id: 'physics',
    name: '物理',
    shortName: '物理',
    editionNote: '八至九年级 · 高中必修/选择性必修 · 人教版',
    accentHex: '#4F46E5',
    questionFile: 'physics.json',
  },
  {
    id: 'chemistry',
    name: '化学',
    shortName: '化学',
    editionNote: '九年级 · 高中必修一二/选必一至三 · 人教版',
    accentHex: '#059669',
    questionFile: 'chemistry.json',
  },
  {
    id: 'biology',
    name: '生物',
    shortName: '生物',
    editionNote: '七至八年级 · 高中必修/选择性必修 · 人教版',
    accentHex: '#16A34A',
    questionFile: 'biology.json',
  },
  {
    id: 'history',
    name: '历史',
    shortName: '历史',
    editionNote: '七至九年级 · 中外历史纲要/选必一至三 · 统编版',
    accentHex: '#9A3412',
    questionFile: 'history.json',
  },
  {
    id: 'geography',
    name: '地理',
    shortName: '地理',
    editionNote: '七至八年级 · 高中必修一二/选必一至三 · 人教版',
    accentHex: '##0284C7'.replace('##', '#'),
    questionFile: 'geography.json',
  },
  {
    id: 'morality',
    name: '道德与法治',
    shortName: '道法',
    editionNote: '小学一至六年级 · 初中七至九年级 · 统编版',
    accentHex: '#DC2626',
    questionFile: 'morality.json',
  },
  {
    id: 'science',
    name: '科学',
    shortName: '科学',
    editionNote: '小学一至六年级 · 教科版/课标对齐',
    accentHex: '#0891B2',
    questionFile: 'science.json',
  },
  {
    id: 'politics',
    name: '思想政治',
    shortName: '政治',
    editionNote: '高中必修一至四 · 选择性必修一至三 · 统编版',
    accentHex: '#E11D48',
    questionFile: 'politics.json',
  },
];

export const SUBJECT_MAP: Record<TaxonomySubject, SubjectCatalogMeta> = SUBJECT_CATALOG.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<TaxonomySubject, SubjectCatalogMeta>
);

export function resolveTopicSubject(topic: Pick<TaxonomyTopic, 'id' | 'subject'>): TaxonomySubject {
  if (topic.subject && topic.subject in SUBJECT_MAP) {
    return topic.subject;
  }
  const id = topic.id || '';
  if (id.startsWith('cnm_')) return 'math';
  if (id.startsWith('cnc_')) return 'chinese';
  if (id.startsWith('cne_')) return 'english';
  if (id.startsWith('cnp_')) return 'physics';
  if (id.startsWith('cnk_')) return 'chemistry';
  if (id.startsWith('cnb_')) return 'biology';
  if (id.startsWith('cnh_')) return 'history';
  if (id.startsWith('cng_')) return 'geography';
  if (id.startsWith('cnd_')) return 'morality';
  if (id.startsWith('cns_')) return 'science';
  if (id.startsWith('cnz_')) return 'politics';
  return 'math';
}

export function getTopicStage(grade: number): EducationStage {
  if (grade <= 6) return 'primary';
  if (grade <= 9) return 'junior';
  return 'senior';
}

export function getStageLabel(stage: EducationStage): string {
  if (stage === 'primary') return '小学';
  if (stage === 'junior') return '初中';
  return '高中';
}

export function formatGradeLabel(subject: TaxonomySubject, grade: number): string {
  const numNames: Record<number, string> = {
    1: '一年级',
    2: '二年级',
    3: '三年级',
    4: '四年级',
    5: '五年级',
    6: '六年级',
    7: '七年级',
    8: '八年级',
    9: '九年级',
  };
  if (grade >= 1 && grade <= 9) return numNames[grade];

  if (subject === 'chinese') {
    const map: Record<number, string> = {
      10: '必修上',
      11: '必修下',
      12: '选必上',
      13: '选必中',
      14: '选必下',
    };
    return map[grade] || `高中 ${grade}`;
  }
  if (subject === 'english') {
    const map: Record<number, string> = {
      10: '必修一',
      11: '必修二',
      12: '必修三',
      13: '选必一',
      14: '选必二',
      15: '选必三',
      16: '选必四',
    };
    return map[grade] || `高中 ${grade}`;
  }
  if (subject === 'politics') {
    const map: Record<number, string> = {
      10: '必修一',
      11: '必修二',
      12: '必修三',
      13: '必修四',
      14: '选必一',
      15: '选必二',
      16: '选必三',
    };
    return map[grade] || `高中 ${grade}`;
  }
  if (subject === 'history') {
    const map: Record<number, string> = {
      10: '纲要上',
      11: '纲要下',
      12: '选必一',
      13: '选必二',
      14: '选必三',
    };
    return map[grade] || `高中 ${grade}`;
  }
  if (subject === 'physics') {
    const map: Record<number, string> = {
      10: '必修一',
      11: '必修二',
      12: '必修三',
      13: '选必一',
      14: '选必二',
      15: '选必三',
    };
    return map[grade] || `高中 ${grade}`;
  }
  // math, chemistry, biology, geography
  const stdMap: Record<number, string> = {
    10: '必修一',
    11: '必修二',
    12: '选必一',
    13: '选必二',
    14: '选必三',
  };
  return stdMap[grade] || `高中 ${grade}`;
}

export interface TopicMasteryEntry {
  level: MasteryLevel;
  attempts: number;
  correct: number;
  lastPracticedAt: number;
}

export interface MistakeRecord {
  questionId: string;
  topicId: string;
  subject: TaxonomySubject;
  prompt: string;
  userAnswer: string;
  correctAnswer: string;
  explanation?: string;
  wrongCount: number;
  lastWrongAt: number;
}

export interface ExploreLearningProgress {
  xp: number;
  streakDays: number;
  lastStudyDate: string;
  selectedSubject: TaxonomySubject;
  masteryMap: Record<string, TopicMasteryEntry>;
  mistakes: MistakeRecord[];
  recentTopicIds: string[];
}

const PROGRESS_STORAGE_KEY = 'explore_khan_progress_v1';

export function createDefaultLearningProgress(): ExploreLearningProgress {
  return {
    xp: 0,
    streakDays: 0,
    lastStudyDate: '',
    selectedSubject: 'math',
    masteryMap: {},
    mistakes: [],
    recentTopicIds: [],
  };
}

export function loadLearningProgressSync(): ExploreLearningProgress {
  try {
    const raw = localStorage.getItem(PROGRESS_STORAGE_KEY);
    if (!raw) return createDefaultLearningProgress();
    const parsed = JSON.parse(raw) as Partial<ExploreLearningProgress>;
    return {
      ...createDefaultLearningProgress(),
      ...parsed,
      masteryMap: parsed.masteryMap || {},
      mistakes: Array.isArray(parsed.mistakes) ? parsed.mistakes : [],
      recentTopicIds: Array.isArray(parsed.recentTopicIds) ? parsed.recentTopicIds : [],
    };
  } catch {
    return createDefaultLearningProgress();
  }
}

export function saveLearningProgressSync(progress: ExploreLearningProgress): void {
  try {
    localStorage.setItem(PROGRESS_STORAGE_KEY, JSON.stringify(progress));
  } catch {}
}

export function computeUpdatedStreak(prev: ExploreLearningProgress, todayIso: string): { streakDays: number; lastStudyDate: string } {
  if (prev.lastStudyDate === todayIso) {
    return { streakDays: Math.max(1, prev.streakDays), lastStudyDate: todayIso };
  }
  if (!prev.lastStudyDate) {
    return { streakDays: 1, lastStudyDate: todayIso };
  }
  const prevDate = new Date(`${prev.lastStudyDate}T00:00:00`);
  const curDate = new Date(`${todayIso}T00:00:00`);
  const diffDays = Math.round((curDate.getTime() - prevDate.getTime()) / 86400000);
  if (diffDays === 1) {
    return { streakDays: prev.streakDays + 1, lastStudyDate: todayIso };
  }
  return { streakDays: 1, lastStudyDate: todayIso };
}

export function computeMasteryLevel(attempts: number, correct: number, prevLevel?: MasteryLevel): MasteryLevel {
  if (attempts <= 0) return prevLevel || 'unstarted';
  const ratio = correct / attempts;
  if (correct >= 3 && ratio >= 0.8) return 'mastered';
  if (correct >= 2 && ratio >= 0.65) return 'proficient';
  if (correct >= 1 || attempts >= 1) {
    return prevLevel === 'mastered' ? 'mastered' : prevLevel === 'proficient' ? 'proficient' : 'familiar';
  }
  return 'unstarted';
}

export function normalizeAnswerToken(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .replace(/，/g, ',')
    .replace(/。/g, '')
    .replace(/：/g, ':')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function tryParseNumericValue(raw: string): number | null {
  const cleaned = normalizeAnswerToken(raw).replace(/%$/, '');
  if (!cleaned) return null;
  if (/^-?\d+(\.\d+)?$/.test(cleaned)) {
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : null;
  }
  const frac = cleaned.match(/^(-?\d+)\s*\/\s*(\d+)$/);
  if (frac) {
    const den = Number(frac[2]);
    if (den !== 0) return Number(frac[1]) / den;
  }
  return null;
}

export function checkQuestionAnswer(q: TaxonomyQuestion, userAnswer: string): boolean {
  const userNorm = normalizeAnswerToken(userAnswer);
  const ansNorm = normalizeAnswerToken(q.answer);
  if (!userNorm) return false;
  if (userNorm === ansNorm) return true;

  if (q.type === 'choice') {
    const firstUser = userNorm.replace(/[^a-z]/g, '').slice(0, 1);
    const firstAns = ansNorm.replace(/[^a-z]/g, '').slice(0, 1);
    if (firstUser && firstAns && firstUser === firstAns) return true;
    const matchedChoice = q.choices?.find((c) => normalizeAnswerToken(c.text) === userNorm);
    if (matchedChoice && normalizeAnswerToken(matchedChoice.key) === ansNorm) return true;
    return false;
  }

  if (q.type === 'numeric') {
    const uNum = tryParseNumericValue(userAnswer);
    const aNum = tryParseNumericValue(q.answer);
    if (uNum !== null && aNum !== null) {
      return Math.abs(uNum - aNum) < 1e-4;
    }
  }

  // Strip common unit suffixes for numeric/short answers
  const uCompact = userNorm.replace(/[个只本支元角分米厘米毫米千米克千克吨秒分时°℃%]/g, '').trim();
  const aCompact = ansNorm.replace(/[个只本支元角分米厘米毫米千米克千克吨秒分时°℃%]/g, '').trim();
  if (uCompact && aCompact && uCompact === aCompact) return true;

  return false;
}

export interface LocalGraphNode {
  id: string;
  topic: TaxonomyTopic;
  layer: number; // negative = prerequisites (-2, -1), 0 = center, positive = unlocked (+1)
  stage: EducationStage;
  isCenter: boolean;
}

export interface LocalGraphEdge {
  from: string; // prerequisiteId
  to: string; // topicId
  strength: 'hard' | 'soft';
  reason?: string;
}

export interface LocalPrerequisiteGraph {
  centerId: string;
  nodes: LocalGraphNode[];
  edges: LocalGraphEdge[];
}

export function buildLocalPrerequisiteGraph(
  centerId: string,
  topicMap: Map<string, TaxonomyTopic>,
  prereqsByTopic: Map<string, TaxonomyDependency[]>,
  dependentsByTopic: Map<string, TaxonomyDependency[]>,
  upDepth = 2,
  downDepth = 1
): LocalPrerequisiteGraph {
  const centerTopic = topicMap.get(centerId);
  if (!centerTopic) {
    return { centerId, nodes: [], edges: [] };
  }

  const nodeLayerMap = new Map<string, number>();
  nodeLayerMap.set(centerId, 0);

  // BFS Upstream (prerequisites)
  const upQueue: Array<{ id: string; depth: number }> = [{ id: centerId, depth: 0 }];
  while (upQueue.length > 0) {
    const cur = upQueue.shift()!;
    if (cur.depth >= upDepth) continue;
    const prereqs = prereqsByTopic.get(cur.id) || [];
    for (const dep of prereqs.slice(0, 10)) {
      if (!topicMap.has(dep.prerequisiteId)) continue;
      const nextLayer = -(cur.depth + 1);
      const prevLayer = nodeLayerMap.get(dep.prerequisiteId);
      if (prevLayer === undefined || nextLayer < prevLayer) {
        nodeLayerMap.set(dep.prerequisiteId, nextLayer);
        upQueue.push({ id: dep.prerequisiteId, depth: cur.depth + 1 });
      }
    }
  }

  // BFS Downstream (unlocks)
  const downQueue: Array<{ id: string; depth: number }> = [{ id: centerId, depth: 0 }];
  while (downQueue.length > 0) {
    const cur = downQueue.shift()!;
    if (cur.depth >= downDepth) continue;
    const deps = dependentsByTopic.get(cur.id) || [];
    for (const dep of deps.slice(0, 10)) {
      if (!topicMap.has(dep.topicId)) continue;
      const nextLayer = cur.depth + 1;
      if (!nodeLayerMap.has(dep.topicId)) {
        nodeLayerMap.set(dep.topicId, nextLayer);
        downQueue.push({ id: dep.topicId, depth: cur.depth + 1 });
      }
    }
  }

  const nodes: LocalGraphNode[] = [];
  nodeLayerMap.forEach((layer, id) => {
    const topic = topicMap.get(id);
    if (!topic) return;
    nodes.push({
      id,
      topic,
      layer,
      stage: getTopicStage(topic.grade),
      isCenter: id === centerId,
    });
  });

  const nodeIds = new Set(nodes.map((n) => n.id));
  const edges: LocalGraphEdge[] = [];
  const edgeSeen = new Set<string>();

  nodeIds.forEach((tid) => {
    const prereqs = prereqsByTopic.get(tid) || [];
    for (const dep of prereqs) {
      if (nodeIds.has(dep.prerequisiteId)) {
        const key = `${dep.prerequisiteId}->${dep.topicId}`;
        if (!edgeSeen.has(key)) {
          edgeSeen.add(key);
          edges.push({
            from: dep.prerequisiteId,
            to: dep.topicId,
            strength: dep.strength,
            reason: dep.reason,
          });
        }
      }
    }
  });

  return { centerId, nodes, edges };
}

export interface DiagnosticEvaluationResult {
  totalQuestions: number;
  correctCount: number;
  accuracyPct: number;
  masteredTopics: TaxonomyTopic[];
  unstableTopics: TaxonomyTopic[];
  rootCauseTopics: Array<{
    topic: TaxonomyTopic;
    reason: string;
    blockedTargetNames: string[];
  }>;
  learningPath: TaxonomyTopic[];
}

export function evaluateDiagnosticResults(
  answers: Array<{ question: TaxonomyQuestion; isCorrect: boolean }>,
  topicMap: Map<string, TaxonomyTopic>,
  prereqsByTopic: Map<string, TaxonomyDependency[]>
): DiagnosticEvaluationResult {
  const byTopic = new Map<string, { total: number; correct: number }>();
  for (const item of answers) {
    const prev = byTopic.get(item.question.topicId) || { total: 0, correct: 0 };
    byTopic.set(item.question.topicId, {
      total: prev.total + 1,
      correct: prev.correct + (item.isCorrect ? 1 : 0),
    });
  }

  const masteredTopics: TaxonomyTopic[] = [];
  const unstableTopics: TaxonomyTopic[] = [];
  const weakTopicIds = new Set<string>();

  byTopic.forEach((stat, tid) => {
    const topic = topicMap.get(tid);
    if (!topic) return;
    if (stat.correct === stat.total) {
      masteredTopics.push(topic);
    } else if (stat.correct > 0) {
      unstableTopics.push(topic);
      weakTopicIds.add(tid);
    } else {
      weakTopicIds.add(tid);
    }
  });

  // Trace upstream prerequisites for weak topics to pinpoint root causes
  const rootCauseMap = new Map<string, { topic: TaxonomyTopic; reason: string; blockedTargetNames: Set<string> }>();
  const pathCandidateIds = new Set<string>(weakTopicIds);

  weakTopicIds.forEach((weakId) => {
    const weakTopic = topicMap.get(weakId);
    if (!weakTopic) return;
    const prereqs = prereqsByTopic.get(weakId) || [];
    const hardPrereqs = prereqs.filter((d) => d.strength === 'hard' && topicMap.has(d.prerequisiteId));
    const chosen = hardPrereqs.length > 0 ? hardPrereqs : prereqs.filter((d) => topicMap.has(d.prerequisiteId));

    if (chosen.length === 0) {
      const existing = rootCauseMap.get(weakId) || {
        topic: weakTopic,
        reason: '当前核心薄弱知识点，建议直接从基础概念与例题精讲入手。',
        blockedTargetNames: new Set<string>(),
      };
      existing.blockedTargetNames.add(weakTopic.name);
      rootCauseMap.set(weakId, existing);
    } else {
      for (const dep of chosen.slice(0, 2)) {
        const preTopic = topicMap.get(dep.prerequisiteId)!;
        pathCandidateIds.add(preTopic.id);
        // Only treat prerequisite as root cause if not already mastered in this diagnostic
        const preStat = byTopic.get(preTopic.id);
        if (!preStat || preStat.correct < preStat.total) {
          const existing = rootCauseMap.get(preTopic.id) || {
            topic: preTopic,
            reason: dep.reason || `掌握「${weakTopic.name}」需要先夯实前置基础「${preTopic.name}」。`,
            blockedTargetNames: new Set<string>(),
          };
          existing.blockedTargetNames.add(weakTopic.name);
          rootCauseMap.set(preTopic.id, existing);
        }
      }
    }
  });

  // Topologically order learning path by grade ascending, then prerequisites first
  const learningPath = Array.from(pathCandidateIds)
    .map((id) => topicMap.get(id))
    .filter((t): t is TaxonomyTopic => Boolean(t))
    .sort((a, b) => {
      if (a.grade !== b.grade) return a.grade - b.grade;
      const aIsRoot = rootCauseMap.has(a.id) ? 0 : 1;
      const bIsRoot = rootCauseMap.has(b.id) ? 0 : 1;
      return aIsRoot - bIsRoot;
    });

  const correctCount = answers.filter((a) => a.isCorrect).length;
  return {
    totalQuestions: answers.length,
    correctCount,
    accuracyPct: answers.length > 0 ? Math.round((correctCount / answers.length) * 100) : 0,
    masteredTopics,
    unstableTopics,
    rootCauseTopics: Array.from(rootCauseMap.values()).map((entry) => ({
      topic: entry.topic,
      reason: entry.reason,
      blockedTargetNames: Array.from(entry.blockedTargetNames),
    })),
    learningPath,
  };
}

export interface CoreTaxonomyDataset {
  topics: TaxonomyTopic[];
  dependencies: TaxonomyDependency[];
  standardsMap: Map<string, CurriculumStandardItem>;
  allStandards: CurriculumStandardItem[];
  englishDays: EnglishDailyLesson[];
}

export interface TextbookMappingSummary {
  id: string;
  label: string;
  subject: string;
  status: string;
  entriesCount: number;
  previewEntries: Array<{ unit: string; topicNames: string[] }>;
}

const TAXONOMY_IDB_CORE_KEY = 'explore_taxonomy_core_v1';
const TAXONOMY_IDB_SUBJECT_PREFIX = 'explore_taxonomy_q_v1_';

async function openExploreIdb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) return null;
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open('smartcal_offline_v1', 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('resource_packs')) {
          db.createObjectStore('resource_packs', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('law_fulltexts')) {
          db.createObjectStore('law_fulltexts', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('user_progress')) {
          db.createObjectStore('user_progress', { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function readPackFromIdb<T>(id: string): Promise<T | null> {
  const db = await openExploreIdb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction('resource_packs', 'readonly');
      const req = tx.objectStore('resource_packs').get(id);
      req.onsuccess = () => {
        const res = req.result as { payload?: T } | undefined;
        resolve(res?.payload ?? null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function writePackToIdb<T>(id: string, itemCount: number, payload: T): Promise<void> {
  const db = await openExploreIdb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction('resource_packs', 'readwrite');
      tx.objectStore('resource_packs').put({
        id,
        version: '2026.12.1',
        updatedAt: Date.now(),
        itemCount,
        payload,
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

function flattenStandardsPayload(raw: Record<string, unknown>): CurriculumStandardItem[] {
  const out: CurriculumStandardItem[] = [];
  const seen = new Set<string>();

  const pushItem = (item: Record<string, unknown>, subjectHint?: string, stageHint?: string) => {
    const id = String(item.id || '');
    const text = String(item.text || item.requirement || item.content || '').trim();
    if (!id || !text || seen.has(id)) return;
    seen.add(id);
    out.push({
      id,
      domain: item.domain ? String(item.domain) : undefined,
      section: item.section ? String(item.section) : undefined,
      clause: item.clause ? String(item.clause) : undefined,
      text,
      page_or_ref: item.page_or_ref ? String(item.page_or_ref) : undefined,
      subject: subjectHint,
      stage: stageHint,
    });
  };

  if (Array.isArray(raw.items)) {
    raw.items.forEach((it) => {
      if (it && typeof it === 'object') pushItem(it as Record<string, unknown>, '数学', '义务教育/高中');
    });
  }

  for (const [key, val] of Object.entries(raw)) {
    if (key === 'source' || key === 'items' || !val || typeof val !== 'object') continue;
    const obj = val as Record<string, unknown>;
    if (Array.isArray(obj.items)) {
      obj.items.forEach((it) => {
        if (it && typeof it === 'object') pushItem(it as Record<string, unknown>, key, String(obj.stage || ''));
      });
    }
    // Check nested section / senior arrays
    for (const subVal of Object.values(obj)) {
      if (Array.isArray(subVal)) {
        subVal.forEach((it) => {
          if (it && typeof it === 'object' && 'id' in it) {
            pushItem(it as Record<string, unknown>, key, String(obj.stage || ''));
          }
        });
      }
    }
  }
  return out;
}

let inMemoryCoreCache: CoreTaxonomyDataset | null = null;
const inMemorySubjectQuestions = new Map<TaxonomySubject, TaxonomyQuestion[]>();

export async function loadExploreCoreDataset(): Promise<CoreTaxonomyDataset> {
  if (inMemoryCoreCache) return inMemoryCoreCache;

  const cachedIdb = await readPackFromIdb<{
    topics: TaxonomyTopic[];
    dependencies: TaxonomyDependency[];
    allStandards: CurriculumStandardItem[];
    englishDays: EnglishDailyLesson[];
  }>(TAXONOMY_IDB_CORE_KEY);

  if (cachedIdb && cachedIdb.topics?.length > 4000) {
    const standardsMap = new Map<string, CurriculumStandardItem>();
    cachedIdb.allStandards.forEach((s) => standardsMap.set(s.id, s));
    inMemoryCoreCache = {
      topics: cachedIdb.topics,
      dependencies: cachedIdb.dependencies,
      allStandards: cachedIdb.allStandards,
      standardsMap,
      englishDays: cachedIdb.englishDays || [],
    };
    return inMemoryCoreCache;
  }

  const [topicsResp, depsResp, stdsResp, daysResp] = await Promise.all([
    fetch('/data/cn-math-taxonomy/topics.json'),
    fetch('/data/cn-math-taxonomy/dependencies.json'),
    fetch('/data/cn-math-taxonomy/cn-curriculum-standards.json'),
    fetch('/data/cn-math-taxonomy/english/days.json'),
  ]);

  const [topics, dependencies, rawStandards, englishDays] = await Promise.all([
    topicsResp.json() as Promise<TaxonomyTopic[]>,
    depsResp.json() as Promise<TaxonomyDependency[]>,
    stdsResp.json() as Promise<Record<string, unknown>>,
    daysResp.json() as Promise<EnglishDailyLesson[]>,
  ]);

  const allStandards = flattenStandardsPayload(rawStandards);
  const standardsMap = new Map<string, CurriculumStandardItem>();
  allStandards.forEach((s) => standardsMap.set(s.id, s));

  inMemoryCoreCache = {
    topics,
    dependencies,
    allStandards,
    standardsMap,
    englishDays: Array.isArray(englishDays) ? englishDays : [],
  };

  void writePackToIdb(TAXONOMY_IDB_CORE_KEY, topics.length, {
    topics,
    dependencies,
    allStandards,
    englishDays: inMemoryCoreCache.englishDays,
  });

  return inMemoryCoreCache;
}

export async function loadSubjectQuestions(subject: TaxonomySubject): Promise<TaxonomyQuestion[]> {
  const mem = inMemorySubjectQuestions.get(subject);
  if (mem) return mem;

  const idbKey = `${TAXONOMY_IDB_SUBJECT_PREFIX}${subject}`;
  const cached = await readPackFromIdb<TaxonomyQuestion[]>(idbKey);
  if (cached && cached.length > 0) {
    inMemorySubjectQuestions.set(subject, cached);
    return cached;
  }

  const meta = SUBJECT_MAP[subject];
  const resp = await fetch(`/data/cn-math-taxonomy/questions/${meta.questionFile}`);
  const questions = (await resp.json()) as TaxonomyQuestion[];
  inMemorySubjectQuestions.set(subject, questions);
  void writePackToIdb(idbKey, questions.length, questions);
  return questions;
}

export async function getCachedSubjectsSet(): Promise<Set<TaxonomySubject>> {
  const result = new Set<TaxonomySubject>();
  for (const subj of SUBJECT_CATALOG) {
    if (inMemorySubjectQuestions.has(subj.id)) {
      result.add(subj.id);
      continue;
    }
    const cached = await readPackFromIdb<TaxonomyQuestion[]>(`${TAXONOMY_IDB_SUBJECT_PREFIX}${subj.id}`);
    if (cached && cached.length > 0) {
      inMemorySubjectQuestions.set(subj.id, cached);
      result.add(subj.id);
    }
  }
  return result;
}

export async function cacheAllSubjectsOffline(
  onProgress?: (done: number, total: number, currentName: string) => void
): Promise<number> {
  await loadExploreCoreDataset();
  let done = 0;
  const total = SUBJECT_CATALOG.length;
  for (const subj of SUBJECT_CATALOG) {
    onProgress?.(done, total, subj.name);
    await loadSubjectQuestions(subj.id);
    done += 1;
    onProgress?.(done, total, subj.name);
  }
  return done;
}

export async function loadTextbookMappingsSummary(): Promise<TextbookMappingSummary[]> {
  const files = [
    { file: 'hujiao-math.json', id: 'hujiao-math', defaultLabel: '沪教版小学数学（五四制/六三制）' },
    { file: 'hujiao-math-junior.json', id: 'hujiao-math-junior', defaultLabel: '沪教版初中数学' },
    { file: 'sujiao_math.json', id: 'sujiao-math', defaultLabel: '苏教版小学数学' },
    { file: 'sd54_math.json', id: 'sd54-math', defaultLabel: '鲁教版五四制数学' },
    { file: 'hujiao-english.json', id: 'hujiao-english', defaultLabel: '沪教版英语' },
    { file: 'yilin_english.json', id: 'yilin-english', defaultLabel: '译林版英语' },
    { file: 'hukeji-physics-junior.json', id: 'hukeji-physics', defaultLabel: '沪科版初中物理' },
  ];

  const summaries: TextbookMappingSummary[] = [];
  for (const spec of files) {
    try {
      const resp = await fetch(`/data/cn-math-taxonomy/mappings/${spec.file}`);
      if (!resp.ok) continue;
      const data = (await resp.json()) as Record<string, unknown>;
      const entries = Array.isArray(data.entries)
        ? (data.entries as Array<Record<string, unknown>>)
        : Array.isArray(data.units)
        ? (data.units as Array<Record<string, unknown>>)
        : [];
      const previewEntries = entries.slice(0, 8).map((e) => ({
        unit: String(e.unit || e.chapter || e.grade || e.title || '单元'),
        topicNames: Array.isArray(e.topics)
          ? (e.topics as unknown[]).map((x) => (typeof x === 'string' ? x : String((x as Record<string, unknown>)?.name || '')))
          : Array.isArray(e.topicIds)
          ? (e.topicIds as string[])
          : [],
      }));
      summaries.push({
        id: spec.id,
        label: String(data.label || spec.defaultLabel),
        subject: String(data.subject || ''),
        status: String(data.status || '离线已内置'),
        entriesCount: entries.length,
        previewEntries,
      });
    } catch {}
  }
  return summaries;
}
