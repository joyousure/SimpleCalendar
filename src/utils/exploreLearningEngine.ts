/**
 * Khan Academy-inspired Learning & Mastery Engine powered by complete built-in cn-math-taxonomy v2026.11.27 corpus
 * with live GitHub repository sync-update support to IndexedDB offline storage.
 */
import { fetchWithTimeout } from './network';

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

export const TAXONOMY_DATASET_VERSION = 'v2026.11.27';
export const TAXONOMY_DATASET_COMMIT = '4ca1854';

export interface IdAliasEntry {
  name: string;
  targets: string[];
}

export interface QuestionsIndexMeta {
  total: number;
  subjects: Record<string, { file: string; count: number }>;
}

export interface CoreTaxonomyDataset {
  version: string;
  topics: TaxonomyTopic[];
  dependencies: TaxonomyDependency[];
  standardsMap: Map<string, CurriculumStandardItem>;
  allStandards: CurriculumStandardItem[];
  englishDays: EnglishDailyLesson[];
  idAliasesMap: Map<string, IdAliasEntry>;
  questionsIndex: QuestionsIndexMeta;
}

export interface TextbookMappingSummary {
  id: string;
  label: string;
  subject: string;
  stage?: string;
  status: string;
  entriesCount: number;
  previewEntries: Array<{ unit: string; grade?: number; term?: string; topicNames: string[] }>;
}

export interface TaxonomySyncMeta {
  versionLabel: string;
  commitSha: string;
  shortSha: string;
  commitDate: string;
  commitMessage?: string;
  syncedAt: number;
  source: 'builtin' | 'synced';
  topicsCount: number;
  depsCount: number;
  questionsCount: number;
  standardsCount: number;
  mappingsCount: number;
}

export interface TaxonomyRemoteManifest {
  ok: boolean;
  repo: string;
  branch: string;
  commitSha: string;
  shortSha: string;
  commitDate: string;
  commitMessage: string;
  latestReleaseTag: string;
  latestReleaseName: string;
  questionsTotal: number;
  questionsBySubject: Record<string, { file: string; count: number }>;
  mappingFiles: string[];
  checkedAt: number;
  hasUpdate: boolean;
}

export interface TaxonomySyncProgress {
  phase: string;
  done: number;
  total: number;
  label: string;
}

const TAXONOMY_IDB_CORE_KEY = 'explore_taxonomy_core_v2026_11_27';
const TAXONOMY_IDB_SUBJECT_PREFIX = 'explore_taxonomy_q_v2026_11_27_';
const TAXONOMY_IDB_SYNCED_CORE_KEY = 'explore_taxonomy_core_synced';
const TAXONOMY_IDB_SYNCED_SUBJECT_PREFIX = 'explore_taxonomy_q_synced_';
const TAXONOMY_IDB_SYNCED_MAPPINGS_KEY = 'explore_taxonomy_mappings_synced';
const TAXONOMY_SYNC_META_LS_KEY = 'explore_taxonomy_sync_meta_v1';

interface CachedCorePayload {
  topics: TaxonomyTopic[];
  dependencies: TaxonomyDependency[];
  allStandards: CurriculumStandardItem[];
  englishDays: EnglishDailyLesson[];
  idAliasesRaw?: unknown;
  questionsIndex?: QuestionsIndexMeta;
}

interface RawSyncedMappingFile {
  id: string;
  fileName: string;
  data: Record<string, unknown>;
}

export function createBuiltinTaxonomySyncMeta(): TaxonomySyncMeta {
  return {
    versionLabel: TAXONOMY_DATASET_VERSION,
    commitSha: TAXONOMY_DATASET_COMMIT,
    shortSha: TAXONOMY_DATASET_COMMIT,
    commitDate: '2026-11-27T15:35:15Z',
    commitMessage: '内置 v2026.11.27 离线知识图谱数据包',
    syncedAt: 0,
    source: 'builtin',
    topicsCount: 4231,
    depsCount: 6700,
    questionsCount: 17071,
    standardsCount: 1039,
    mappingsCount: 4,
  };
}

export function getActiveTaxonomySyncMeta(): TaxonomySyncMeta {
  try {
    if (typeof localStorage === 'undefined') return createBuiltinTaxonomySyncMeta();
    const raw = localStorage.getItem(TAXONOMY_SYNC_META_LS_KEY);
    if (!raw) return createBuiltinTaxonomySyncMeta();
    const parsed = JSON.parse(raw) as Partial<TaxonomySyncMeta>;
    if (parsed.source === 'synced' && parsed.commitSha && parsed.topicsCount && parsed.topicsCount >= 4000) {
      return {
        ...createBuiltinTaxonomySyncMeta(),
        ...parsed,
      };
    }
  } catch {}
  return createBuiltinTaxonomySyncMeta();
}

function saveActiveTaxonomySyncMeta(meta: TaxonomySyncMeta): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(TAXONOMY_SYNC_META_LS_KEY, JSON.stringify(meta));
  } catch {}
}

function clearActiveTaxonomySyncMeta(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(TAXONOMY_SYNC_META_LS_KEY);
  } catch {}
}

function isSameCommitSha(a: string, b: string): boolean {
  const ca = (a || '').trim().toLowerCase();
  const cb = (b || '').trim().toLowerCase();
  if (!ca || !cb) return false;
  return ca === cb || ca.startsWith(cb) || cb.startsWith(ca);
}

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

async function readPackFromIdb<T>(id: string, expectedVersion: string = TAXONOMY_DATASET_VERSION): Promise<T | null> {
  const db = await openExploreIdb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction('resource_packs', 'readonly');
      const req = tx.objectStore('resource_packs').get(id);
      req.onsuccess = () => {
        const res = req.result as { version?: string; payload?: T } | undefined;
        if (!res || (expectedVersion !== '*' && res.version !== expectedVersion)) {
          resolve(null);
          return;
        }
        resolve(res.payload ?? null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function writePackToIdb<T>(
  id: string,
  itemCount: number,
  payload: T,
  versionLabel: string = TAXONOMY_DATASET_VERSION
): Promise<void> {
  const db = await openExploreIdb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction('resource_packs', 'readwrite');
      tx.objectStore('resource_packs').put({
        id,
        version: versionLabel,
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

async function purgeLegacyTaxonomyIdbKeys(): Promise<void> {
  const db = await openExploreIdb();
  if (!db) return;
  try {
    const tx = db.transaction('resource_packs', 'readwrite');
    const store = tx.objectStore('resource_packs');
    store.delete('explore_taxonomy_core_v1');
    for (const subj of SUBJECT_CATALOG) {
      store.delete(`explore_taxonomy_q_v1_${subj.id}`);
    }
  } catch {}
}

async function purgeSyncedTaxonomyIdbKeys(): Promise<void> {
  const db = await openExploreIdb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction('resource_packs', 'readwrite');
      const store = tx.objectStore('resource_packs');
      store.delete(TAXONOMY_IDB_SYNCED_CORE_KEY);
      store.delete(TAXONOMY_IDB_SYNCED_MAPPINGS_KEY);
      for (const subj of SUBJECT_CATALOG) {
        store.delete(`${TAXONOMY_IDB_SYNCED_SUBJECT_PREFIX}${subj.id}`);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

function parseIdAliasesPayload(raw: unknown): Map<string, IdAliasEntry> {
  const map = new Map<string, IdAliasEntry>();
  if (!raw || typeof raw !== 'object') return map;
  const aliasesObj = (raw as { aliases?: Record<string, unknown> }).aliases;
  if (!aliasesObj || typeof aliasesObj !== 'object') return map;
  for (const [aliasId, val] of Object.entries(aliasesObj)) {
    if (!val || typeof val !== 'object') continue;
    const entry = val as { name?: unknown; targets?: unknown };
    const targets = Array.isArray(entry.targets)
      ? entry.targets.map((t) => String(t)).filter(Boolean)
      : [];
    if (targets.length > 0) {
      map.set(aliasId, {
        name: String(entry.name || aliasId),
        targets,
      });
    }
  }
  return map;
}

export function resolveAliasTopicIds(
  topicOrAliasId: string,
  idAliasesMap: Map<string, IdAliasEntry>,
  topicMap: Map<string, TaxonomyTopic>
): string[] {
  if (topicMap.has(topicOrAliasId)) return [topicOrAliasId];
  const alias = idAliasesMap.get(topicOrAliasId);
  if (!alias) return [];
  return alias.targets.filter((tid) => topicMap.has(tid));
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

async function importSubjectQuestionsModule(subject: TaxonomySubject): Promise<TaxonomyQuestion[]> {
  switch (subject) {
    case 'math':
      return (await import('../data/cn-math-taxonomy/questions/math.json')).default as TaxonomyQuestion[];
    case 'chinese':
      return (await import('../data/cn-math-taxonomy/questions/chinese.json')).default as TaxonomyQuestion[];
    case 'english':
      return (await import('../data/cn-math-taxonomy/questions/english.json')).default as TaxonomyQuestion[];
    case 'physics':
      return (await import('../data/cn-math-taxonomy/questions/physics.json')).default as TaxonomyQuestion[];
    case 'chemistry':
      return (await import('../data/cn-math-taxonomy/questions/chemistry.json')).default as TaxonomyQuestion[];
    case 'biology':
      return (await import('../data/cn-math-taxonomy/questions/biology.json')).default as TaxonomyQuestion[];
    case 'history':
      return (await import('../data/cn-math-taxonomy/questions/history.json')).default as TaxonomyQuestion[];
    case 'geography':
      return (await import('../data/cn-math-taxonomy/questions/geography.json')).default as TaxonomyQuestion[];
    case 'morality':
      return (await import('../data/cn-math-taxonomy/questions/morality.json')).default as TaxonomyQuestion[];
    case 'science':
      return (await import('../data/cn-math-taxonomy/questions/science.json')).default as TaxonomyQuestion[];
    case 'politics':
      return (await import('../data/cn-math-taxonomy/questions/politics.json')).default as TaxonomyQuestion[];
  }
}

function hydrateCoreDataset(version: string, cached: CachedCorePayload): CoreTaxonomyDataset {
  const standardsMap = new Map<string, CurriculumStandardItem>();
  cached.allStandards.forEach((s) => standardsMap.set(s.id, s));
  return {
    version,
    topics: cached.topics,
    dependencies: cached.dependencies,
    allStandards: cached.allStandards,
    standardsMap,
    englishDays: cached.englishDays || [],
    idAliasesMap: parseIdAliasesPayload(cached.idAliasesRaw),
    questionsIndex: cached.questionsIndex || { total: 17071, subjects: {} },
  };
}

export async function loadExploreCoreDataset(): Promise<CoreTaxonomyDataset> {
  if (inMemoryCoreCache) return inMemoryCoreCache;

  void purgeLegacyTaxonomyIdbKeys();

  const activeMeta = getActiveTaxonomySyncMeta();
  if (activeMeta.source === 'synced') {
    const syncedCore = await readPackFromIdb<CachedCorePayload>(
      TAXONOMY_IDB_SYNCED_CORE_KEY,
      activeMeta.commitSha
    );
    if (syncedCore && syncedCore.topics?.length >= 4000 && syncedCore.questionsIndex?.total) {
      inMemoryCoreCache = hydrateCoreDataset(activeMeta.versionLabel, syncedCore);
      return inMemoryCoreCache;
    }
    // Synced pack missing in IDB -> restore builtin metadata gracefully
    clearActiveTaxonomySyncMeta();
  }

  const cachedIdb = await readPackFromIdb<CachedCorePayload>(TAXONOMY_IDB_CORE_KEY);
  if (cachedIdb && cachedIdb.topics?.length >= 4200 && cachedIdb.questionsIndex?.total) {
    inMemoryCoreCache = hydrateCoreDataset(TAXONOMY_DATASET_VERSION, cachedIdb);
    return inMemoryCoreCache;
  }

  const [topicsMod, depsMod, stdsMod, daysMod, aliasesMod, qIndexMod] = await Promise.all([
    import('../data/cn-math-taxonomy/topics.json'),
    import('../data/cn-math-taxonomy/dependencies.json'),
    import('../data/cn-math-taxonomy/cn-curriculum-standards.json'),
    import('../data/cn-math-taxonomy/english/days.json'),
    import('../data/cn-math-taxonomy/id-aliases.json'),
    import('../data/cn-math-taxonomy/questions/index.json'),
  ]);

  const topics = topicsMod.default as TaxonomyTopic[];
  const dependencies = depsMod.default as TaxonomyDependency[];
  const rawStandards = stdsMod.default as Record<string, unknown>;
  const englishDays = daysMod.default as EnglishDailyLesson[];
  const idAliasesRaw = aliasesMod.default;
  const questionsIndex = qIndexMod.default as QuestionsIndexMeta;

  const allStandards = flattenStandardsPayload(rawStandards);
  const payload: CachedCorePayload = {
    topics,
    dependencies,
    allStandards,
    englishDays: Array.isArray(englishDays) ? englishDays : [],
    idAliasesRaw,
    questionsIndex,
  };

  inMemoryCoreCache = hydrateCoreDataset(TAXONOMY_DATASET_VERSION, payload);
  void writePackToIdb(TAXONOMY_IDB_CORE_KEY, topics.length, payload, TAXONOMY_DATASET_VERSION);

  return inMemoryCoreCache;
}

export async function loadSubjectQuestions(subject: TaxonomySubject): Promise<TaxonomyQuestion[]> {
  const mem = inMemorySubjectQuestions.get(subject);
  if (mem) return mem;

  const activeMeta = getActiveTaxonomySyncMeta();
  if (activeMeta.source === 'synced') {
    const syncedQs = await readPackFromIdb<TaxonomyQuestion[]>(
      `${TAXONOMY_IDB_SYNCED_SUBJECT_PREFIX}${subject}`,
      activeMeta.commitSha
    );
    if (syncedQs && syncedQs.length > 0) {
      inMemorySubjectQuestions.set(subject, syncedQs);
      return syncedQs;
    }
  }

  const idbKey = `${TAXONOMY_IDB_SUBJECT_PREFIX}${subject}`;
  const cached = await readPackFromIdb<TaxonomyQuestion[]>(idbKey);
  if (cached && cached.length > 0) {
    inMemorySubjectQuestions.set(subject, cached);
    return cached;
  }

  const questions = await importSubjectQuestionsModule(subject);
  inMemorySubjectQuestions.set(subject, questions);
  void writePackToIdb(idbKey, questions.length, questions, TAXONOMY_DATASET_VERSION);
  return questions;
}

export async function getCachedSubjectsSet(): Promise<Set<TaxonomySubject>> {
  const result = new Set<TaxonomySubject>();
  const activeMeta = getActiveTaxonomySyncMeta();
  const useSynced = activeMeta.source === 'synced';
  for (const subj of SUBJECT_CATALOG) {
    if (inMemorySubjectQuestions.has(subj.id)) {
      result.add(subj.id);
      continue;
    }
    const idbKey = useSynced
      ? `${TAXONOMY_IDB_SYNCED_SUBJECT_PREFIX}${subj.id}`
      : `${TAXONOMY_IDB_SUBJECT_PREFIX}${subj.id}`;
    const expectedVer = useSynced ? activeMeta.commitSha : TAXONOMY_DATASET_VERSION;
    const cached = await readPackFromIdb<TaxonomyQuestion[]>(idbKey, expectedVer);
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

function parseMappingJsonToSummary(
  id: string,
  defaultLabel: string,
  defaultSubject: string,
  data: Record<string, unknown>,
  topicMap?: Map<string, TaxonomyTopic>
): TextbookMappingSummary {
  const rawEntries = data.entries;
  let entriesCount = 0;
  const previewEntries: Array<{ unit: string; grade?: number; term?: string; topicNames: string[] }> = [];

  if (Array.isArray(rawEntries)) {
    const arr = rawEntries as Array<Record<string, unknown>>;
    entriesCount = arr.length;
    const byUnit = new Map<string, { grade?: number; term?: string; topics: string[] }>();
    for (const item of arr) {
      const unit = String(item.unit || item.chapter || '单元');
      const tid = String(item.topicId || '');
      const tName = topicMap?.get(tid)?.name || tid;
      const bucket = byUnit.get(unit) || {
        grade: typeof item.grade === 'number' ? item.grade : undefined,
        term: item.term !== undefined ? String(item.term) : undefined,
        topics: [],
      };
      if (tName && !bucket.topics.includes(tName)) bucket.topics.push(tName);
      byUnit.set(unit, bucket);
    }
    Array.from(byUnit.entries())
      .slice(0, 6)
      .forEach(([unit, meta]) => {
        previewEntries.push({
          unit,
          grade: meta.grade,
          term: meta.term,
          topicNames: meta.topics.slice(0, 4),
        });
      });
  } else if (rawEntries && typeof rawEntries === 'object') {
    const dict = rawEntries as Record<string, Record<string, unknown>>;
    const pairs = Object.entries(dict);
    entriesCount = pairs.length;
    const byUnit = new Map<string, { grade?: number; term?: string; topics: string[] }>();
    for (const [tid, item] of pairs) {
      if (!item || typeof item !== 'object') continue;
      const unit = String(item.unit || item.chapter || '单元');
      const tName = topicMap?.get(tid)?.name || tid;
      const bucket = byUnit.get(unit) || {
        grade: typeof item.grade === 'number' ? item.grade : undefined,
        term: item.term !== undefined ? String(item.term) : undefined,
        topics: [],
      };
      if (tName && !bucket.topics.includes(tName)) bucket.topics.push(tName);
      byUnit.set(unit, bucket);
    }
    Array.from(byUnit.entries())
      .slice(0, 6)
      .forEach(([unit, meta]) => {
        previewEntries.push({
          unit,
          grade: meta.grade,
          term: meta.term,
          topicNames: meta.topics.slice(0, 4),
        });
      });
  }

  return {
    id,
    label: String(data.label || defaultLabel),
    subject: String(data.subject || defaultSubject),
    stage: data.stage ? String(data.stage) : undefined,
    status: String(data.status || 'built-in'),
    entriesCount,
    previewEntries,
  };
}

export async function loadTextbookMappingsSummary(
  topicMap?: Map<string, TaxonomyTopic>
): Promise<TextbookMappingSummary[]> {
  const activeMeta = getActiveTaxonomySyncMeta();
  if (activeMeta.source === 'synced') {
    const syncedMappings = await readPackFromIdb<RawSyncedMappingFile[]>(
      TAXONOMY_IDB_SYNCED_MAPPINGS_KEY,
      activeMeta.commitSha
    );
    if (syncedMappings && syncedMappings.length > 0) {
      return syncedMappings.map((item) =>
        parseMappingJsonToSummary(item.id, item.fileName.replace(/\.json$/i, ''), '', item.data, topicMap)
      );
    }
  }

  const specs = [
    {
      id: 'hujiao-math',
      defaultLabel: '沪教版（上海教育出版社）数学 · 小学',
      defaultSubject: 'math',
      loader: async () => (await import('../data/cn-math-taxonomy/mappings/hujiao-math.json')).default as Record<string, unknown>,
    },
    {
      id: 'sujiao-math',
      defaultLabel: '苏教版（江苏凤凰教育出版社）数学',
      defaultSubject: 'math',
      loader: async () => (await import('../data/cn-math-taxonomy/mappings/sujiao_math.json')).default as Record<string, unknown>,
    },
    {
      id: 'sd54-math',
      defaultLabel: '山东五四制·数学（青岛出版社）',
      defaultSubject: 'math',
      loader: async () => (await import('../data/cn-math-taxonomy/mappings/sd54_math.json')).default as Record<string, unknown>,
    },
    {
      id: 'yilin-english',
      defaultLabel: '译林版（译林出版社）英语',
      defaultSubject: 'english',
      loader: async () => (await import('../data/cn-math-taxonomy/mappings/yilin_english.json')).default as Record<string, unknown>,
    },
  ];

  const summaries: TextbookMappingSummary[] = [];
  for (const spec of specs) {
    try {
      const data = await spec.loader();
      summaries.push(parseMappingJsonToSummary(spec.id, spec.defaultLabel, spec.defaultSubject, data, topicMap));
    } catch {}
  }
  return summaries;
}

const TAXONOMY_GITHUB_OWNER_REPO = 'xiaoyang111222/cn-math-taxonomy';

function selectActiveMappingFiles(rawFiles: string[]): string[] {
  const set = new Set(rawFiles);
  return rawFiles
    .filter((f) => {
      if (!f.endsWith('.json')) return false;
      if (f.includes('example')) return false;
      // Prefer active hujiao-math.json over early draft hujiao_math.json per repo docs
      if (f === 'hujiao_math.json' && set.has('hujiao-math.json')) return false;
      return true;
    })
    .sort();
}

export async function checkTaxonomyRemoteManifest(force = false): Promise<TaxonomyRemoteManifest> {
  const currentMeta = getActiveTaxonomySyncMeta();
  const cb = force ? `?force=1&_t=${Date.now()}` : '';

  // Primary path: local backend proxy (handles rate limits / headers cleanly)
  if (typeof window !== 'undefined' && window.location?.protocol?.startsWith('http')) {
    try {
      const resp = await fetchWithTimeout(`/api/offline-pack/taxonomy-manifest${cb}`, { cache: 'no-store' }, 9000);
      if (resp.ok) {
        const json = (await resp.json()) as Partial<TaxonomyRemoteManifest>;
        if (json.ok && (json.commitSha || json.questionsTotal)) {
          const sha = String(json.commitSha || '');
          const shortSha = sha ? sha.slice(0, 7) : String(json.shortSha || '');
          const mappingFiles = selectActiveMappingFiles(Array.isArray(json.mappingFiles) ? json.mappingFiles : []);
          return {
            ok: true,
            repo: String(json.repo || TAXONOMY_GITHUB_OWNER_REPO),
            branch: String(json.branch || 'main'),
            commitSha: sha,
            shortSha,
            commitDate: String(json.commitDate || ''),
            commitMessage: String(json.commitMessage || ''),
            latestReleaseTag: String(json.latestReleaseTag || ''),
            latestReleaseName: String(json.latestReleaseName || ''),
            questionsTotal: Number(json.questionsTotal || 0),
            questionsBySubject: json.questionsBySubject || {},
            mappingFiles,
            checkedAt: Number(json.checkedAt || Date.now()),
            hasUpdate: sha ? !isSameCommitSha(sha, currentMeta.commitSha) : false,
          };
        }
      }
    } catch {}
  }

  // Fallback path: direct CORS * GitHub REST + raw.githubusercontent.com
  const [commitRes, releasesRes, qIdxRes, mappingsRes] = await Promise.all([
    fetchWithTimeout(`https://api.github.com/repos/${TAXONOMY_GITHUB_OWNER_REPO}/commits/main`, { cache: 'no-store' }, 8000).catch(() => null),
    fetchWithTimeout(`https://api.github.com/repos/${TAXONOMY_GITHUB_OWNER_REPO}/releases?per_page=1`, { cache: 'no-store' }, 8000).catch(() => null),
    fetchWithTimeout(`https://raw.githubusercontent.com/${TAXONOMY_GITHUB_OWNER_REPO}/main/data/questions/index.json`, { cache: 'no-store' }, 8000).catch(() => null),
    fetchWithTimeout(`https://api.github.com/repos/${TAXONOMY_GITHUB_OWNER_REPO}/contents/data/mappings?ref=main`, { cache: 'no-store' }, 8000).catch(() => null),
  ]);

  let commitSha = '';
  let commitDate = '';
  let commitMessage = '';
  if (commitRes?.ok) {
    const c = (await commitRes.json()) as {
      sha?: string;
      commit?: { committer?: { date?: string }; author?: { date?: string }; message?: string };
    };
    commitSha = String(c.sha || '');
    commitDate = String(c.commit?.committer?.date || c.commit?.author?.date || '');
    commitMessage = String(c.commit?.message || '').split('\n')[0];
  }

  let latestReleaseTag = '';
  let latestReleaseName = '';
  if (releasesRes?.ok) {
    const arr = (await releasesRes.json()) as Array<{ tag_name?: string; name?: string }>;
    if (Array.isArray(arr) && arr[0]) {
      latestReleaseTag = String(arr[0].tag_name || '');
      latestReleaseName = String(arr[0].name || '');
    }
  }

  let questionsTotal = 0;
  let questionsBySubject: Record<string, { file: string; count: number }> = {};
  if (qIdxRes?.ok) {
    const idx = (await qIdxRes.json()) as {
      total?: number;
      subjects?: Record<string, { file: string; count: number }>;
    };
    questionsTotal = Number(idx.total || 0);
    if (idx.subjects && typeof idx.subjects === 'object') {
      questionsBySubject = idx.subjects;
    }
  }

  let mappingFiles: string[] = [];
  if (mappingsRes?.ok) {
    const arr = (await mappingsRes.json()) as Array<{ name?: string; type?: string }>;
    if (Array.isArray(arr)) {
      mappingFiles = selectActiveMappingFiles(
        arr.filter((x) => x.type === 'file' && typeof x.name === 'string').map((x) => String(x.name))
      );
    }
  }

  if (!commitSha && questionsTotal === 0) {
    throw new Error('当前处于离线或网络受限状态，无法连接数据源检查更新。');
  }

  const shortSha = commitSha ? commitSha.slice(0, 7) : '';
  return {
    ok: true,
    repo: TAXONOMY_GITHUB_OWNER_REPO,
    branch: 'main',
    commitSha,
    shortSha,
    commitDate,
    commitMessage,
    latestReleaseTag,
    latestReleaseName,
    questionsTotal,
    questionsBySubject,
    mappingFiles,
    checkedAt: Date.now(),
    hasUpdate: commitSha ? !isSameCommitSha(commitSha, currentMeta.commitSha) : false,
  };
}

async function fetchTaxonomyJsonFile<T>(relPath: string, ref: string): Promise<T> {
  if (typeof window !== 'undefined' && window.location?.protocol?.startsWith('http')) {
    try {
      const proxyUrl = `/api/offline-pack/taxonomy-file?path=${encodeURIComponent(relPath)}&ref=${encodeURIComponent(ref)}`;
      const resp = await fetchWithTimeout(proxyUrl, { cache: 'no-store' }, 24000);
      if (resp.ok) {
        return (await resp.json()) as T;
      }
    } catch {}
  }

  const rawUrl = `https://raw.githubusercontent.com/${TAXONOMY_GITHUB_OWNER_REPO}/${encodeURIComponent(ref)}/${relPath}`;
  const resp = await fetchWithTimeout(rawUrl, { cache: 'no-store' }, 24000);
  if (!resp.ok) {
    throw new Error(`同步文件失败 (${resp.status}): ${relPath}`);
  }
  return (await resp.json()) as T;
}

export async function syncLatestTaxonomyOffline(
  onProgress?: (p: TaxonomySyncProgress) => void,
  forceSync = false
): Promise<{
  updated: boolean;
  manifest: TaxonomyRemoteManifest;
  syncMeta: TaxonomySyncMeta;
  coreDataset: CoreTaxonomyDataset;
}> {
  onProgress?.({ phase: 'manifest', done: 0, total: 1, label: '正在检查最新数据版本...' });
  const manifest = await checkTaxonomyRemoteManifest(true);
  const currentMeta = getActiveTaxonomySyncMeta();

  if (!forceSync && !manifest.hasUpdate && inMemoryCoreCache) {
    return {
      updated: false,
      manifest,
      syncMeta: currentMeta,
      coreDataset: inMemoryCoreCache,
    };
  }

  const ref = manifest.commitSha || 'main';
  const mappingFileNames =
    manifest.mappingFiles.length > 0
      ? manifest.mappingFiles
      : ['hujiao-math.json', 'sujiao_math.json', 'sd54_math.json', 'yilin_english.json'];

  const totalSteps = 6 + SUBJECT_CATALOG.length + mappingFileNames.length + 1;
  let doneSteps = 0;
  const step = (phase: string, label: string) => {
    doneSteps += 1;
    onProgress?.({ phase, done: Math.min(doneSteps, totalSteps), total: totalSteps, label });
  };

  onProgress?.({ phase: 'core', done: 0, total: totalSteps, label: '同步知识点与先修图谱...' });

  const [topics, dependencies, rawStandards, englishDays, idAliasesRaw, questionsIndex] = await Promise.all([
    fetchTaxonomyJsonFile<TaxonomyTopic[]>('data/topics.json', ref).then((d) => {
      step('core', '知识点库');
      return d;
    }),
    fetchTaxonomyJsonFile<TaxonomyDependency[]>('data/dependencies.json', ref).then((d) => {
      step('core', '先修关系图谱');
      return d;
    }),
    fetchTaxonomyJsonFile<Record<string, unknown>>('data/cn-curriculum-standards.json', ref).then((d) => {
      step('core', '课程标准条文');
      return d;
    }),
    fetchTaxonomyJsonFile<EnglishDailyLesson[]>('data/english/days.json', ref).then((d) => {
      step('core', '每日英语精读');
      return d;
    }),
    fetchTaxonomyJsonFile<unknown>('data/id-aliases.json', ref).then((d) => {
      step('core', 'ID 别名映射');
      return d;
    }),
    fetchTaxonomyJsonFile<QuestionsIndexMeta>('data/questions/index.json', ref).then((d) => {
      step('core', '题库索引');
      return d;
    }),
  ]);

  if (!Array.isArray(topics) || topics.length < 4000 || !Array.isArray(dependencies)) {
    throw new Error('下载的核心知识图谱数据格式校验失败，已保留原有本地离线包。');
  }

  // Fetch all 11 subjects in small batches to avoid saturating connections
  const downloadedSubjects = new Map<TaxonomySubject, TaxonomyQuestion[]>();
  for (let i = 0; i < SUBJECT_CATALOG.length; i += 3) {
    const batch = SUBJECT_CATALOG.slice(i, i + 3);
    const results = await Promise.all(
      batch.map(async (subj) => {
        const qs = await fetchTaxonomyJsonFile<TaxonomyQuestion[]>(`data/questions/${subj.questionFile}`, ref);
        if (!Array.isArray(qs)) {
          throw new Error(`学科题库校验失败：${subj.name}`);
        }
        step('questions', `${subj.name}题库 (${qs.length} 题)`);
        return { subject: subj.id, questions: qs };
      })
    );
    results.forEach((r) => downloadedSubjects.set(r.subject, r.questions));
  }

  // Fetch all textbook mappings
  const downloadedMappings: RawSyncedMappingFile[] = [];
  for (let i = 0; i < mappingFileNames.length; i += 4) {
    const batch = mappingFileNames.slice(i, i + 4);
    const results = await Promise.all(
      batch.map(async (fileName) => {
        try {
          const data = await fetchTaxonomyJsonFile<Record<string, unknown>>(`data/mappings/${fileName}`, ref);
          step('mappings', `教材映射 (${fileName})`);
          return {
            id: fileName.replace(/\.json$/i, ''),
            fileName,
            data,
          };
        } catch {
          step('mappings', `跳过 ${fileName}`);
          return null;
        }
      })
    );
    results.forEach((r) => {
      if (r) downloadedMappings.push(r);
    });
  }

  const allStandards = flattenStandardsPayload(rawStandards);
  const commitDateShort = manifest.commitDate ? manifest.commitDate.slice(0, 10) : new Date().toISOString().slice(0, 10);
  const versionLabel = isSameCommitSha(ref, TAXONOMY_DATASET_COMMIT)
    ? TAXONOMY_DATASET_VERSION
    : `${commitDateShort}@${manifest.shortSha || ref.slice(0, 7)}`;

  const corePayload: CachedCorePayload = {
    topics,
    dependencies,
    allStandards,
    englishDays: Array.isArray(englishDays) ? englishDays : [],
    idAliasesRaw,
    questionsIndex,
  };

  const commitVersionKey = manifest.commitSha || ref;
  const writePromises: Array<Promise<void>> = [
    writePackToIdb(TAXONOMY_IDB_SYNCED_CORE_KEY, topics.length, corePayload, commitVersionKey),
    writePackToIdb(TAXONOMY_IDB_SYNCED_MAPPINGS_KEY, downloadedMappings.length, downloadedMappings, commitVersionKey),
  ];
  downloadedSubjects.forEach((qs, subjId) => {
    writePromises.push(
      writePackToIdb(`${TAXONOMY_IDB_SYNCED_SUBJECT_PREFIX}${subjId}`, qs.length, qs, commitVersionKey)
    );
  });
  await Promise.all(writePromises);

  const totalQs = Array.from(downloadedSubjects.values()).reduce((sum, arr) => sum + arr.length, 0);
  const syncMeta: TaxonomySyncMeta = {
    versionLabel,
    commitSha: commitVersionKey,
    shortSha: manifest.shortSha || commitVersionKey.slice(0, 7),
    commitDate: manifest.commitDate || new Date().toISOString(),
    commitMessage: manifest.commitMessage || undefined,
    syncedAt: Date.now(),
    source: 'synced',
    topicsCount: topics.length,
    depsCount: dependencies.length,
    questionsCount: totalQs || questionsIndex.total,
    standardsCount: allStandards.length,
    mappingsCount: downloadedMappings.length,
  };
  saveActiveTaxonomySyncMeta(syncMeta);

  // Swap hot in-memory caches cleanly
  inMemorySubjectQuestions.clear();
  downloadedSubjects.forEach((qs, subjId) => inMemorySubjectQuestions.set(subjId, qs));
  inMemoryCoreCache = hydrateCoreDataset(versionLabel, corePayload);
  step('done', '离线缓存更新完成');

  return {
    updated: true,
    manifest,
    syncMeta,
    coreDataset: inMemoryCoreCache,
  };
}

export async function resetTaxonomyToBuiltinOffline(): Promise<CoreTaxonomyDataset> {
  clearActiveTaxonomySyncMeta();
  await purgeSyncedTaxonomyIdbKeys();
  inMemoryCoreCache = null;
  inMemorySubjectQuestions.clear();
  return loadExploreCoreDataset();
}
