import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  Compass,
  BookOpen,
  GitBranch,
  Target,
  BookmarkX,
  GraduationCap,
  ChevronRight,
  ChevronDown,
  CheckCircle2,
  Circle,
  Sparkles,
  Flame,
  Trophy,
  DownloadCloud,
  RefreshCw,
  Volume2,
  Search,
  Lightbulb,
  ArrowRight,
  RotateCcw,
  Check,
  X,
  Layers,
  AlertTriangle,
} from 'lucide-react';
import { AppSettings } from '../types/calendar';
import {
  TaxonomySubject,
  EducationStage,
  MasteryLevel,
  TaxonomyTopic,
  TaxonomyDependency,
  TaxonomyQuestion,
  EnglishDailyLesson,
  CoreTaxonomyDataset,
  TextbookMappingSummary,
  ExploreLearningProgress,
  DiagnosticEvaluationResult,
  TaxonomySyncMeta,
  TaxonomyRemoteManifest,
  TaxonomySyncProgress,
  TAXONOMY_DATASET_VERSION,
  SUBJECT_CATALOG,
  SUBJECT_MAP,
  resolveTopicSubject,
  resolveAliasTopicIds,
  getTopicStage,
  getStageLabel,
  formatGradeLabel,
  loadExploreCoreDataset,
  loadSubjectQuestions,
  getCachedSubjectsSet,
  cacheAllSubjectsOffline,
  getActiveTaxonomySyncMeta,
  checkTaxonomyRemoteManifest,
  syncLatestTaxonomyOffline,
  resetTaxonomyToBuiltinOffline,
  loadTextbookMappingsSummary,
  loadLearningProgressSync,
  saveLearningProgressSync,
  computeUpdatedStreak,
  computeMasteryLevel,
  checkQuestionAnswer,
  buildLocalPrerequisiteGraph,
  evaluateDiagnosticResults,
} from '../utils/exploreLearningEngine';

interface ExploreLearningViewProps {
  settings: AppSettings;
}

type ExploreStudioTab = 'learn' | 'diagnose' | 'mistakes' | 'english_standards';
type TopicDetailTab = 'lesson' | 'graph' | 'practice';

const MASTERY_META: Record<
  MasteryLevel,
  { label: string; dotClass: string; textClass: string }
> = {
  unstarted: {
    label: '未开始',
    dotClass: 'bg-slate-300 dark:bg-neutral-700',
    textClass: 'text-slate-500 dark:text-neutral-400',
  },
  familiar: {
    label: '初识',
    dotClass: 'bg-amber-500',
    textClass: 'text-amber-700 dark:text-amber-400',
  },
  proficient: {
    label: '熟练',
    dotClass: 'bg-blue-600',
    textClass: 'text-blue-700 dark:text-blue-400',
  },
  mastered: {
    label: '精通',
    dotClass: 'bg-emerald-600',
    textClass: 'text-emerald-700 dark:text-emerald-400',
  },
};

const STAGE_STYLE: Record<EducationStage, { fill: string; stroke: string; badge: string }> = {
  primary: {
    fill: '#ECFDF5',
    stroke: '#10B981',
    badge: 'text-emerald-700 dark:text-emerald-400',
  },
  junior: {
    fill: '#EFF6FF',
    stroke: '#3B82F6',
    badge: 'text-blue-700 dark:text-blue-400',
  },
  senior: {
    fill: '#EEF2FF',
    stroke: '#6366F1',
    badge: 'text-indigo-700 dark:text-indigo-400',
  },
};

export const ExploreLearningView: React.FC<ExploreLearningViewProps> = ({ settings }) => {
  const isZh = settings.language === 'zh-CN' || settings.language === 'zh-TW';

  // Core offline dataset
  const [coreData, setCoreData] = useState<CoreTaxonomyDataset | null>(null);
  const [coreError, setCoreError] = useState<string | null>(null);
  const [subjectQuestions, setSubjectQuestions] = useState<TaxonomyQuestion[]>([]);
  const [isLoadingQuestions, setIsLoadingQuestions] = useState(false);

  // Offline caching & remote sync indicator
  const [cachedSubjects, setCachedSubjects] = useState<Set<TaxonomySubject>>(new Set());
  const [offlineSyncState, setOfflineSyncState] = useState<{
    running: boolean;
    done: number;
    total: number;
    label: string;
  } | null>(null);
  const [syncMeta, setSyncMeta] = useState<TaxonomySyncMeta>(() => getActiveTaxonomySyncMeta());
  const [remoteManifest, setRemoteManifest] = useState<TaxonomyRemoteManifest | null>(null);
  const [syncProgress, setSyncProgress] = useState<TaxonomySyncProgress | null>(null);
  const [syncNotice, setSyncNotice] = useState<{
    type: 'success' | 'info' | 'error';
    text: string;
  } | null>(null);
  const hasCheckedRemoteRef = useRef(false);

  // Learning progress (persisted)
  const [progress, setProgress] = useState<ExploreLearningProgress>(() =>
    loadLearningProgressSync()
  );

  // Studio navigation
  const [studioTab, setStudioTab] = useState<ExploreStudioTab>('learn');
  const [selectedSubject, setSelectedSubject] = useState<TaxonomySubject>(
    progress.selectedSubject || 'math'
  );
  const [stageFilter, setStageFilter] = useState<'all' | EducationStage>('all');
  const [gradeFilter, setGradeFilter] = useState<number | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedChapters, setExpandedChapters] = useState<Record<string, boolean>>({});
  const [selectedTopicId, setSelectedTopicId] = useState<string>('');
  const [topicDetailTab, setTopicDetailTab] = useState<TopicDetailTab>('lesson');
  const [mobilePane, setMobilePane] = useState<'outline' | 'stage'>('outline');
  const [graphUpDepth, setGraphUpDepth] = useState<1 | 2 | 3>(2);

  // Built-in topic quick-check answer reveal
  const [showTopicDiagAnswer, setShowTopicDiagAnswer] = useState(false);

  // Inline Practice Runner State
  const [practiceIndex, setPracticeIndex] = useState(0);
  const [practiceInput, setPracticeInput] = useState('');
  const [practiceFeedback, setPracticeFeedback] = useState<{
    submitted: boolean;
    isCorrect: boolean;
    xpGained: number;
  } | null>(null);
  const [showPracticeHint, setShowPracticeHint] = useState(false);

  // Diagnostic Mode State
  const [diagSubject, setDiagSubject] = useState<TaxonomySubject>('math');
  const [diagStage, setDiagStage] = useState<'all' | EducationStage>('all');
  const [diagGrade, setDiagGrade] = useState<number | 'all'>('all');
  const [diagCount, setDiagCount] = useState<5 | 10 | 15>(10);
  const [diagPhase, setDiagPhase] = useState<'setup' | 'running' | 'report'>('setup');
  const [diagQueue, setDiagQueue] = useState<TaxonomyQuestion[]>([]);
  const [diagStep, setDiagStep] = useState(0);
  const [diagInput, setDiagInput] = useState('');
  const [diagRecords, setDiagRecords] = useState<
    Array<{ question: TaxonomyQuestion; isCorrect: boolean; userAnswer: string }>
  >([]);
  const [diagReport, setDiagReport] = useState<DiagnosticEvaluationResult | null>(null);

  // Mistake Notebook Filter
  const [mistakeSubjectFilter, setMistakeSubjectFilter] = useState<'all' | TaxonomySubject>('all');

  // English 30-day & Curriculum Standards
  const [activeEnglishDay, setActiveEnglishDay] = useState<number>(1);
  const [stdSearch, setStdSearch] = useState('');
  const [textbookMappings, setTextbookMappings] = useState<TextbookMappingSummary[]>([]);
  const [showTextbookMappings, setShowTextbookMappings] = useState(false);

  // Load core taxonomy dataset on mount
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [data, cached] = await Promise.all([
          loadExploreCoreDataset(),
          getCachedSubjectsSet(),
        ]);
        if (!active) return;
        setCoreData(data);
        setCachedSubjects(cached);
        setSyncMeta(getActiveTaxonomySyncMeta());
      } catch (err) {
        if (!active) return;
        setCoreError(
          err instanceof Error ? err.message : '无法加载离线知识图谱数据包，请检查网络或刷新重试。'
        );
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  // Quiet non-blocking check for newer upstream dataset when online
  useEffect(() => {
    if (!coreData || hasCheckedRemoteRef.current) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    hasCheckedRemoteRef.current = true;
    let active = true;
    checkTaxonomyRemoteManifest(false)
      .then((manifest) => {
        if (active) setRemoteManifest(manifest);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [coreData]);

  // Load subject questions whenever selectedSubject changes
  useEffect(() => {
    let active = true;
    setIsLoadingQuestions(true);
    loadSubjectQuestions(selectedSubject)
      .then((qs) => {
        if (!active) return;
        setSubjectQuestions(qs);
        setCachedSubjects((prev) => new Set(prev).add(selectedSubject));
      })
      .catch(() => {
        if (!active) return;
        setSubjectQuestions([]);
      })
      .finally(() => {
        if (active) setIsLoadingQuestions(false);
      });
    return () => {
      active = false;
    };
  }, [selectedSubject]);

  // Persist progress updates
  const updateProgress = useCallback(
    (updater: (prev: ExploreLearningProgress) => ExploreLearningProgress) => {
      setProgress((prev) => {
        const next = updater(prev);
        saveLearningProgressSync(next);
        return next;
      });
    },
    []
  );

  // Build indexed maps from coreData
  const {
    topicMap,
    topicsBySubject,
    prereqsByTopic,
    dependentsByTopic,
  } = useMemo(() => {
    const tMap = new Map<string, TaxonomyTopic>();
    const bySubj = new Map<TaxonomySubject, TaxonomyTopic[]>();
    SUBJECT_CATALOG.forEach((s) => bySubj.set(s.id, []));

    const pByTopic = new Map<string, TaxonomyDependency[]>();
    const dByTopic = new Map<string, TaxonomyDependency[]>();

    if (coreData) {
      for (const topic of coreData.topics) {
        const subj = resolveTopicSubject(topic);
        const enriched = topic.subject ? topic : { ...topic, subject: subj };
        tMap.set(enriched.id, enriched);
        bySubj.get(subj)?.push(enriched);
      }
      for (const dep of coreData.dependencies) {
        const pList = pByTopic.get(dep.topicId) || [];
        pList.push(dep);
        pByTopic.set(dep.topicId, pList);

        const dList = dByTopic.get(dep.prerequisiteId) || [];
        dList.push(dep);
        dByTopic.set(dep.prerequisiteId, dList);
      }
    }

    return {
      topicMap: tMap,
      topicsBySubject: bySubj,
      prereqsByTopic: pByTopic,
      dependentsByTopic: dByTopic,
    };
  }, [coreData]);

  // Questions indexed by topicId for the active subject
  const questionsByTopic = useMemo(() => {
    const map = new Map<string, TaxonomyQuestion[]>();
    for (const q of subjectQuestions) {
      const arr = map.get(q.topicId) || [];
      arr.push(q);
      map.set(q.topicId, arr);
    }
    return map;
  }, [subjectQuestions]);

  // Subject topics and grades
  const currentSubjectTopics = useMemo(
    () => topicsBySubject.get(selectedSubject) || [],
    [topicsBySubject, selectedSubject]
  );

  const availableGrades = useMemo(() => {
    const set = new Set<number>();
    currentSubjectTopics.forEach((t) => {
      if (stageFilter === 'all' || getTopicStage(t.grade) === stageFilter) {
        set.add(t.grade);
      }
    });
    return Array.from(set).sort((a, b) => a - b);
  }, [currentSubjectTopics, stageFilter]);

  // Filtered topics & chapter grouping (supports id-aliases lookup too)
  const filteredTopics = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) {
      return currentSubjectTopics.filter((t) => {
        if (stageFilter !== 'all' && getTopicStage(t.grade) !== stageFilter) return false;
        if (gradeFilter !== 'all' && t.grade !== gradeFilter) return false;
        return true;
      });
    }

    const aliasTargetIds = new Set<string>();
    if (coreData?.idAliasesMap) {
      coreData.idAliasesMap.forEach((entry, aliasId) => {
        if (aliasId.toLowerCase().includes(q) || entry.name.toLowerCase().includes(q)) {
          entry.targets.forEach((tid) => aliasTargetIds.add(tid));
        }
      });
    }

    return currentSubjectTopics.filter((t) => {
      if (stageFilter !== 'all' && getTopicStage(t.grade) !== stageFilter) return false;
      if (gradeFilter !== 'all' && t.grade !== gradeFilter) return false;
      if (aliasTargetIds.has(t.id)) return true;
      const hay = `${t.id} ${t.name} ${t.chapter} ${t.domain} ${t.description}`.toLowerCase();
      return hay.includes(q);
    });
  }, [currentSubjectTopics, stageFilter, gradeFilter, searchQuery, coreData]);

  const chapterGroups = useMemo(() => {
    const groups: Array<{
      key: string;
      grade: number;
      gradeLabel: string;
      chapter: string;
      topics: TaxonomyTopic[];
    }> = [];
    const groupMap = new Map<string, number>();

    for (const topic of filteredTopics) {
      const gradeLabel = formatGradeLabel(selectedSubject, topic.grade);
      const chapterTitle = topic.chapter || topic.domain || '核心专题';
      const key = `${topic.grade}::${chapterTitle}`;
      const existingIdx = groupMap.get(key);
      if (existingIdx === undefined) {
        groupMap.set(key, groups.length);
        groups.push({
          key,
          grade: topic.grade,
          gradeLabel,
          chapter: chapterTitle,
          topics: [topic],
        });
      } else {
        groups[existingIdx].topics.push(topic);
      }
    }
    return groups;
  }, [filteredTopics, selectedSubject]);

  // Ensure a valid selectedTopicId whenever subject/filter changes
  useEffect(() => {
    if (filteredTopics.length === 0) return;
    const stillValid = filteredTopics.some((t) => t.id === selectedTopicId);
    if (!stillValid) {
      const first = filteredTopics[0];
      setSelectedTopicId(first.id);
      const firstChapterKey = `${first.grade}::${first.chapter || first.domain || '核心专题'}`;
      setExpandedChapters((prev) => ({ ...prev, [firstChapterKey]: true }));
    }
  }, [filteredTopics, selectedTopicId]);

  const activeTopic = useMemo(
    () => topicMap.get(selectedTopicId) || filteredTopics[0] || null,
    [topicMap, selectedTopicId, filteredTopics]
  );

  // Subject mastery stats
  const subjectMasteryStats = useMemo(() => {
    const stats = { total: currentSubjectTopics.length, unstarted: 0, familiar: 0, proficient: 0, mastered: 0 };
    for (const t of currentSubjectTopics) {
      const lvl = progress.masteryMap[t.id]?.level || 'unstarted';
      stats[lvl] += 1;
    }
    const masteredPct = stats.total > 0 ? Math.round(((stats.mastered + stats.proficient * 0.6) / stats.total) * 100) : 0;
    return { ...stats, masteredPct };
  }, [currentSubjectTopics, progress.masteryMap]);

  // Active topic questions & prerequisite graph
  const activeTopicQuestions = useMemo(
    () => (activeTopic ? questionsByTopic.get(activeTopic.id) || [] : []),
    [activeTopic, questionsByTopic]
  );

  const localGraph = useMemo(() => {
    if (!activeTopic) return { centerId: '', nodes: [], edges: [] };
    return buildLocalPrerequisiteGraph(
      activeTopic.id,
      topicMap,
      prereqsByTopic,
      dependentsByTopic,
      graphUpDepth,
      1
    );
  }, [activeTopic, topicMap, prereqsByTopic, dependentsByTopic, graphUpDepth]);

  // Select a topic (also resolves id-aliases & switches subject/filters if jumping across graph/diagnosis)
  const jumpToTopic = useCallback(
    (topicIdOrAlias: string, initialTab: TopicDetailTab = 'lesson') => {
      const resolvedIds = coreData
        ? resolveAliasTopicIds(topicIdOrAlias, coreData.idAliasesMap, topicMap)
        : [topicIdOrAlias];
      const resolvedId = resolvedIds[0] || topicIdOrAlias;
      const target = topicMap.get(resolvedId);
      if (!target) return;
      const subj = resolveTopicSubject(target);
      setSelectedSubject(subj);
      setStageFilter('all');
      setGradeFilter('all');
      setSearchQuery('');
      setSelectedTopicId(resolvedId);
      setTopicDetailTab(initialTab);
      setStudioTab('learn');
      setMobilePane('stage');
      setShowTopicDiagAnswer(false);
      setPracticeIndex(0);
      setPracticeInput('');
      setPracticeFeedback(null);
      setShowPracticeHint(false);

      const cKey = `${target.grade}::${target.chapter || target.domain || '核心专题'}`;
      setExpandedChapters((prev) => ({ ...prev, [cKey]: true }));

      updateProgress((prev) => ({
        ...prev,
        selectedSubject: subj,
        recentTopicIds: [resolvedId, ...prev.recentTopicIds.filter((id) => id !== resolvedId)].slice(0, 12),
      }));
    },
    [coreData, topicMap, updateProgress]
  );

  const handleSelectSubject = (subj: TaxonomySubject) => {
    setSelectedSubject(subj);
    setStageFilter('all');
    setGradeFilter('all');
    setSearchQuery('');
    setPracticeIndex(0);
    setPracticeInput('');
    setPracticeFeedback(null);
    updateProgress((prev) => ({ ...prev, selectedSubject: subj }));
  };

  // Record answer attempt for a question (updates mastery, XP, streak, and mistakes)
  const recordQuestionAttempt = useCallback(
    (q: TaxonomyQuestion, userAnswer: string, isCorrect: boolean) => {
      const todayIso = new Date().toISOString().slice(0, 10);
      const topic = topicMap.get(q.topicId);
      const subj = topic ? resolveTopicSubject(topic) : selectedSubject;
      const xpEarned = isCorrect ? (q.difficulty === 'hard' ? 25 : q.difficulty === 'medium' ? 18 : 12) : 3;

      updateProgress((prev) => {
        const prevEntry = prev.masteryMap[q.topicId] || {
          level: 'unstarted' as MasteryLevel,
          attempts: 0,
          correct: 0,
          lastPracticedAt: 0,
        };
        const nextAttempts = prevEntry.attempts + 1;
        const nextCorrect = prevEntry.correct + (isCorrect ? 1 : 0);
        const nextLevel = computeMasteryLevel(nextAttempts, nextCorrect, prevEntry.level);
        const streakUpdate = computeUpdatedStreak(prev, todayIso);

        let nextMistakes = [...prev.mistakes];
        if (!isCorrect) {
          const existingIdx = nextMistakes.findIndex((m) => m.questionId === q.id);
          if (existingIdx >= 0) {
            nextMistakes[existingIdx] = {
              ...nextMistakes[existingIdx],
              userAnswer,
              wrongCount: nextMistakes[existingIdx].wrongCount + 1,
              lastWrongAt: Date.now(),
            };
          } else {
            nextMistakes.unshift({
              questionId: q.id,
              topicId: q.topicId,
              subject: subj,
              prompt: q.prompt,
              userAnswer,
              correctAnswer: q.answer,
              explanation: q.explanation,
              wrongCount: 1,
              lastWrongAt: Date.now(),
            });
          }
          nextMistakes = nextMistakes.slice(0, 200);
        }

        return {
          ...prev,
          xp: prev.xp + xpEarned,
          streakDays: streakUpdate.streakDays,
          lastStudyDate: streakUpdate.lastStudyDate,
          masteryMap: {
            ...prev.masteryMap,
            [q.topicId]: {
              level: nextLevel,
              attempts: nextAttempts,
              correct: nextCorrect,
              lastPracticedAt: Date.now(),
            },
          },
          mistakes: nextMistakes,
        };
      });

      return xpEarned;
    },
    [topicMap, selectedSubject, updateProgress]
  );

  // Submit current inline practice question
  const currentPracticeQuestion = activeTopicQuestions[practiceIndex] || null;
  const handleSubmitPractice = (overrideAnswer?: string) => {
    if (!currentPracticeQuestion || practiceFeedback?.submitted) return;
    const ans = overrideAnswer ?? practiceInput;
    if (!ans.trim()) return;
    const isCorrect =
      currentPracticeQuestion.type === 'self'
        ? ans === '__self_correct__'
        : checkQuestionAnswer(currentPracticeQuestion, ans);
    const displayAns =
      ans === '__self_correct__' ? '已对照自评掌握' : ans === '__self_wrong__' ? '需继续巩固' : ans;
    const xpGained = recordQuestionAttempt(currentPracticeQuestion, displayAns, isCorrect);
    setPracticeInput(displayAns);
    setPracticeFeedback({ submitted: true, isCorrect, xpGained });
    setShowPracticeHint(true);
  };

  const handleNextPracticeQuestion = () => {
    if (activeTopicQuestions.length === 0) return;
    setPracticeIndex((prev) => (prev + 1) % activeTopicQuestions.length);
    setPracticeInput('');
    setPracticeFeedback(null);
    setShowPracticeHint(false);
  };

  // Start Diagnostic Assessment
  const startDiagnostic = async (
    targetSubject: TaxonomySubject = diagSubject,
    targetStage: 'all' | EducationStage = diagStage,
    targetGrade: number | 'all' = diagGrade,
    count: 5 | 10 | 15 = diagCount
  ) => {
    setStudioTab('diagnose');
    setDiagSubject(targetSubject);
    setDiagStage(targetStage);
    setDiagGrade(targetGrade);
    setDiagCount(count);

    const qs = await loadSubjectQuestions(targetSubject);
    const candidates = qs.filter((q) => {
      if (q.type === 'self') return false;
      const t = topicMap.get(q.topicId);
      if (!t) return false;
      if (targetStage !== 'all' && getTopicStage(t.grade) !== targetStage) return false;
      if (targetGrade !== 'all' && t.grade !== targetGrade) return false;
      return true;
    });

    // Sample stratified across topics so prerequisite coverage is broad
    const byTopic = new Map<string, TaxonomyQuestion[]>();
    candidates.forEach((q) => {
      const list = byTopic.get(q.topicId) || [];
      list.push(q);
      byTopic.set(q.topicId, list);
    });
    const sampled: TaxonomyQuestion[] = [];
    const topicBuckets = Array.from(byTopic.values()).sort(() => Math.random() - 0.5);
    let round = 0;
    while (sampled.length < count && round < 4) {
      let pushed = false;
      for (const bucket of topicBuckets) {
        if (bucket[round]) {
          sampled.push(bucket[round]);
          pushed = true;
          if (sampled.length >= count) break;
        }
      }
      if (!pushed) break;
      round += 1;
    }

    if (sampled.length === 0) {
      setDiagPhase('setup');
      return;
    }

    setDiagQueue(sampled);
    setDiagStep(0);
    setDiagInput('');
    setDiagRecords([]);
    setDiagReport(null);
    setDiagPhase('running');
  };

  const handleSubmitDiagAnswer = (override?: string) => {
    const q = diagQueue[diagStep];
    if (!q) return;
    const ans = override ?? diagInput;
    if (!ans.trim()) return;
    const isCorrect = checkQuestionAnswer(q, ans);
    recordQuestionAttempt(q, ans, isCorrect);
    const nextRecords = [...diagRecords, { question: q, isCorrect, userAnswer: ans }];
    setDiagRecords(nextRecords);
    setDiagInput('');

    if (diagStep + 1 < diagQueue.length) {
      setDiagStep(diagStep + 1);
    } else {
      const report = evaluateDiagnosticResults(nextRecords, topicMap, prereqsByTopic);
      setDiagReport(report);
      setDiagPhase('report');
    }
  };

  // Cache all 11 subjects offline into IndexedDB
  const handleCacheAllOffline = async () => {
    if (offlineSyncState?.running || syncProgress) return;
    setOfflineSyncState({ running: true, done: 0, total: SUBJECT_CATALOG.length, label: '准备中' });
    try {
      await cacheAllSubjectsOffline((done, total, currentName) => {
        setOfflineSyncState({ running: true, done, total, label: currentName });
      });
      const updated = await getCachedSubjectsSet();
      setCachedSubjects(updated);
    } finally {
      setOfflineSyncState(null);
    }
  };

  // Sync latest dataset from GitHub (xiaoyang111222/cn-math-taxonomy) into IndexedDB offline cache
  const handleSyncLatestOffline = async () => {
    if (syncProgress || offlineSyncState?.running) return;
    setSyncNotice(null);
    setSyncProgress({ phase: 'manifest', done: 0, total: 1, label: '正在检查最新版本...' });
    try {
      const res = await syncLatestTaxonomyOffline((p) => {
        setSyncProgress(p);
      });
      setRemoteManifest({ ...res.manifest, hasUpdate: false });
      setSyncMeta(res.syncMeta);

      if (res.updated) {
        setCoreData(res.coreDataset);
        const [updatedCached, latestQs] = await Promise.all([
          getCachedSubjectsSet(),
          loadSubjectQuestions(selectedSubject),
        ]);
        setCachedSubjects(updatedCached);
        setSubjectQuestions(latestQs);
        if (showTextbookMappings) {
          const updatedMap = new Map<string, TaxonomyTopic>();
          res.coreDataset.topics.forEach((t) => updatedMap.set(t.id, t));
          loadTextbookMappingsSummary(updatedMap).then(setTextbookMappings);
        } else {
          setTextbookMappings([]);
        }
        setSyncNotice({
          type: 'success',
          text: `已同步最新离线数据包（${res.syncMeta.versionLabel}）：${res.syncMeta.topicsCount.toLocaleString()} 知识点、${res.syncMeta.questionsCount.toLocaleString()} 题、${res.syncMeta.mappingsCount} 份教材映射已缓存到本地。`,
        });
      } else {
        setSyncNotice({
          type: 'info',
          text: `当前本地离线数据已是最新版本（${res.syncMeta.versionLabel}）。`,
        });
      }
    } catch (err) {
      setSyncNotice({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : '同步更新失败，已继续保留当前本地离线数据包，请检查网络后重试。',
      });
    } finally {
      setSyncProgress(null);
    }
  };

  // Restore back to bundled v2026.11.27 baseline if user wishes
  const handleResetBuiltinOffline = async () => {
    if (syncProgress || offlineSyncState?.running) return;
    setSyncNotice(null);
    try {
      const builtinData = await resetTaxonomyToBuiltinOffline();
      setCoreData(builtinData);
      setSyncMeta(getActiveTaxonomySyncMeta());
      const [updatedCached, latestQs] = await Promise.all([
        getCachedSubjectsSet(),
        loadSubjectQuestions(selectedSubject),
      ]);
      setCachedSubjects(updatedCached);
      setSubjectQuestions(latestQs);
      if (showTextbookMappings) {
        const updatedMap = new Map<string, TaxonomyTopic>();
        builtinData.topics.forEach((t) => updatedMap.set(t.id, t));
        loadTextbookMappingsSummary(updatedMap).then(setTextbookMappings);
      } else {
        setTextbookMappings([]);
      }
      checkTaxonomyRemoteManifest(false)
        .then((manifest) => setRemoteManifest(manifest))
        .catch(() => {});
      setSyncNotice({
        type: 'info',
        text: `已恢复为软件内置基线数据包（${TAXONOMY_DATASET_VERSION}）。`,
      });
    } catch {
      setSyncNotice({
        type: 'error',
        text: '恢复内置离线数据失败，请重试。',
      });
    }
  };

  // Pronounce English daily lesson via Web Speech API
  const speakEnglishText = (text: string, rate = 0.92) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = 'en-US';
      utter.rate = rate;
      window.speechSynthesis.speak(utter);
    } catch {}
  };

  // Load textbook mappings on demand from built-in bundle
  useEffect(() => {
    if (studioTab === 'english_standards' && showTextbookMappings && textbookMappings.length === 0) {
      loadTextbookMappingsSummary(topicMap).then(setTextbookMappings);
    }
  }, [studioTab, showTextbookMappings, textbookMappings.length, topicMap]);

  // SVG Layout calculation for Prerequisite Graph
  const svgGraphLayout = useMemo(() => {
    if (localGraph.nodes.length === 0) return null;
    const layers = Array.from(new Set(localGraph.nodes.map((n) => n.layer))).sort((a, b) => a - b);
    const width = 760;
    const colGap = layers.length > 1 ? (width - 180) / (layers.length - 1) : 0;
    const maxPerCol = Math.max(
      1,
      ...layers.map((l) => localGraph.nodes.filter((n) => n.layer === l).length)
    );
    const height = Math.max(260, maxPerCol * 68 + 60);

    const posMap = new Map<string, { x: number; y: number }>();
    layers.forEach((layerVal, colIdx) => {
      const colNodes = localGraph.nodes.filter((n) => n.layer === layerVal);
      const x = layers.length === 1 ? width / 2 : 90 + colIdx * colGap;
      const stepY = height / (colNodes.length + 1);
      colNodes.forEach((n, rowIdx) => {
        posMap.set(n.id, { x, y: stepY * (rowIdx + 1) });
      });
    });

    return { width, height, posMap, layers };
  }, [localGraph]);

  const totalMasteredCount = useMemo(
    () =>
      Object.values(progress.masteryMap).filter(
        (m) => m.level === 'mastered' || m.level === 'proficient'
      ).length,
    [progress.masteryMap]
  );

  const filteredMistakes = useMemo(() => {
    if (mistakeSubjectFilter === 'all') return progress.mistakes;
    return progress.mistakes.filter((m) => m.subject === mistakeSubjectFilter);
  }, [progress.mistakes, mistakeSubjectFilter]);

  const filteredStandards = useMemo(() => {
    if (!coreData) return [];
    const q = stdSearch.trim().toLowerCase();
    const list = coreData.allStandards;
    if (!q) return list.slice(0, 60);
    return list
      .filter((s) =>
        `${s.id} ${s.subject || ''} ${s.domain || ''} ${s.section || ''} ${s.text}`
          .toLowerCase()
          .includes(q)
      )
      .slice(0, 80);
  }, [coreData, stdSearch]);

  const currentEnglishLesson: EnglishDailyLesson | null = useMemo(() => {
    if (!coreData?.englishDays?.length) return null;
    return (
      coreData.englishDays.find((d) => d.day === activeEnglishDay) || coreData.englishDays[0]
    );
  }, [coreData, activeEnglishDay]);

  // Loading / Error States
  if (coreError) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-6 text-center bg-slate-50 dark:bg-neutral-950">
        <AlertTriangle className="w-8 h-8 text-amber-500 mb-3" />
        <h2 className="text-base font-bold text-slate-900 dark:text-white mb-1">
          离线学习数据包加载异常
        </h2>
        <p className="text-xs text-slate-500 dark:text-neutral-400 max-w-md">{coreError}</p>
      </div>
    );
  }

  if (!coreData) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-6 bg-slate-50 dark:bg-neutral-950">
        <div className="w-10 h-10 rounded-2xl bg-blue-600/10 text-blue-600 dark:text-blue-400 flex items-center justify-center mb-3 animate-pulse">
          <Compass className="w-5 h-5" />
        </div>
        <p className="text-sm font-semibold text-slate-800 dark:text-neutral-200">
          正在载入内置 K12 全学科离线知识图谱（{TAXONOMY_DATASET_VERSION}）...
        </p>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden bg-slate-50/90 dark:bg-neutral-950 text-slate-900 dark:text-neutral-100 pb-[78px] sm:pb-[88px]">
      {/* Top Studio Header Bar */}
      <header className="shrink-0 bg-white/95 dark:bg-neutral-900/95 border-b border-slate-200/80 dark:border-white/10 px-3 sm:px-6 pt-[max(0.65rem,env(safe-area-inset-top))] pb-2.5">
        <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-2.5">
          {/* Brand Title & Study Stats */}
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0">
              <Compass className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-base sm:text-lg font-extrabold tracking-tight text-slate-900 dark:text-white whitespace-nowrap">
                  {isZh ? '学习中心' : 'Learning Center'}
                </h1>
                <span className="hidden md:inline text-xs text-slate-500 dark:text-neutral-400 tabular-nums whitespace-nowrap">
                  · {SUBJECT_CATALOG.length} 学科 · {coreData.topics.length.toLocaleString()} 知识点 ·{' '}
                  {coreData.questionsIndex.total.toLocaleString()} 题（{syncMeta.versionLabel}
                  {syncMeta.source === 'synced' ? ' 已同步离线' : ' 全离线内置'}）
                </span>
              </div>
              <div className="flex items-center gap-2.5 text-[11px] text-slate-500 dark:text-neutral-400 tabular-nums mt-0.5">
                <span className="inline-flex items-center gap-1 font-semibold text-blue-700 dark:text-blue-400">
                  <Sparkles className="w-3 h-3" />
                  {progress.xp} XP
                </span>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1 font-semibold text-amber-700 dark:text-amber-400">
                  <Flame className="w-3 h-3" />
                  连续 {progress.streakDays} 天
                </span>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400">
                  <Trophy className="w-3 h-3" />
                  已熟练/精通 {totalMasteredCount} 节
                </span>
              </div>
            </div>
          </div>

          {/* Primary Studio Mode Switcher + Offline Cache & Sync Buttons */}
          <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
            <div className="inline-flex items-center p-1 rounded-xl bg-slate-100 dark:bg-white/[0.06] border border-slate-200/70 dark:border-white/10">
              {(
                [
                  { id: 'learn', label: '课程学习', icon: BookOpen },
                  { id: 'diagnose', label: '先修诊断', icon: Target },
                  {
                    id: 'mistakes',
                    label: progress.mistakes.length > 0 ? `错题本 (${progress.mistakes.length})` : '错题本',
                    icon: BookmarkX,
                  },
                  { id: 'english_standards', label: '每日英语与课标', icon: GraduationCap },
                ] as const
              ).map((item) => {
                const Icon = item.icon;
                const active = studioTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setStudioTab(item.id)}
                    className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'bg-white dark:bg-neutral-800 text-blue-700 dark:text-blue-400 shadow-xs'
                        : 'text-slate-600 dark:text-neutral-400 hover:text-slate-900 dark:hover:text-neutral-100'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="inline-flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={handleCacheAllOffline}
                disabled={Boolean(offlineSyncState?.running || syncProgress)}
                title={`当前本地数据包 ${syncMeta.versionLabel}（点击可将全 11 科题库预热写入本地 IndexedDB 加速）`}
                className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl border border-slate-200 dark:border-white/15 bg-white dark:bg-neutral-800 hover:bg-slate-50 dark:hover:bg-neutral-700 text-xs font-semibold text-slate-700 dark:text-neutral-200 whitespace-nowrap shrink-0 cursor-pointer tabular-nums disabled:opacity-60"
              >
                <DownloadCloud className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                <span>
                  {offlineSyncState?.running
                    ? `预热中 ${offlineSyncState.done}/${offlineSyncState.total}`
                    : cachedSubjects.size >= SUBJECT_CATALOG.length
                    ? `离线就绪 (${syncMeta.versionLabel})`
                    : `离线预热 (${cachedSubjects.size}/${SUBJECT_CATALOG.length})`}
                </span>
              </button>

              <button
                type="button"
                onClick={handleSyncLatestOffline}
                disabled={Boolean(syncProgress || offlineSyncState?.running)}
                title={
                  remoteManifest?.hasUpdate
                    ? `发现新版本 (${remoteManifest.shortSha}${remoteManifest.commitDate ? ` · ${remoteManifest.commitDate.slice(0, 10)}` : ''})，点击同步更新到本地离线缓存`
                    : '从项目仓库检查并同步最新知识图谱、题库与教材映射到本地离线缓存'
                }
                className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl border text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer tabular-nums transition-colors disabled:opacity-60 ${
                  remoteManifest?.hasUpdate
                    ? 'border-blue-500/50 bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-500/25'
                    : 'border-slate-200 dark:border-white/15 bg-white dark:bg-neutral-800 hover:bg-slate-50 dark:hover:bg-neutral-700 text-slate-700 dark:text-neutral-200'
                }`}
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 shrink-0 ${
                    syncProgress ? 'animate-spin text-blue-600 dark:text-blue-400' : 'text-blue-600 dark:text-blue-400'
                  }`}
                />
                <span>
                  {syncProgress
                    ? `同步中 ${syncProgress.done}/${syncProgress.total}`
                    : remoteManifest?.hasUpdate
                    ? `同步更新 · 有新版`
                    : '同步更新'}
                </span>
                {!syncProgress && remoteManifest?.hasUpdate && (
                  <span className="w-1.5 h-1.5 rounded-full bg-blue-600 dark:bg-blue-400 shrink-0" />
                )}
              </button>

              {syncMeta.source === 'synced' && !syncProgress && (
                <button
                  type="button"
                  onClick={handleResetBuiltinOffline}
                  title={`恢复为随软件内置的 ${TAXONOMY_DATASET_VERSION} 离线数据包`}
                  className="inline-flex items-center gap-1 px-2 py-1.5 rounded-xl border border-slate-200 dark:border-white/15 bg-white dark:bg-neutral-800 hover:bg-slate-50 dark:hover:bg-neutral-700 text-[11px] font-semibold text-slate-500 dark:text-neutral-400 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3 shrink-0" />
                  <span className="hidden sm:inline">恢复内置</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Main Workspace Area */}
      <div className="flex-1 min-h-0 flex flex-col max-w-[1440px] w-full mx-auto px-3 sm:px-6 pt-3 overflow-hidden">
        {syncProgress && (
          <div className="shrink-0 mb-2.5 px-3.5 py-2 rounded-xl bg-blue-50 dark:bg-blue-500/10 border border-blue-200/80 dark:border-blue-500/25 flex items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <RefreshCw className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 animate-spin shrink-0" />
              <span className="font-semibold text-blue-800 dark:text-blue-200 truncate">
                正在同步最新离线数据包：{syncProgress.label}
              </span>
            </div>
            <span className="text-[11px] font-bold text-blue-700 dark:text-blue-300 tabular-nums shrink-0">
              {syncProgress.done} / {syncProgress.total}
            </span>
          </div>
        )}

        {syncNotice && !syncProgress && (
          <div
            className={`shrink-0 mb-2.5 px-3.5 py-2 rounded-xl border flex items-center justify-between gap-3 text-xs ${
              syncNotice.type === 'success'
                ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200/80 dark:border-emerald-500/25 text-emerald-800 dark:text-emerald-200'
                : syncNotice.type === 'error'
                ? 'bg-rose-50 dark:bg-rose-500/10 border-rose-200/80 dark:border-rose-500/25 text-rose-800 dark:text-rose-200'
                : 'bg-slate-100 dark:bg-white/[0.06] border-slate-200/80 dark:border-white/10 text-slate-700 dark:text-neutral-200'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              {syncNotice.type === 'success' ? (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              ) : syncNotice.type === 'error' ? (
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5 shrink-0" />
              )}
              <span className="font-medium truncate">{syncNotice.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setSyncNotice(null)}
              aria-label="关闭提示"
              className="p-0.5 rounded-md hover:bg-black/5 dark:hover:bg-white/10 shrink-0 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* ======================== TAB 1: COURSE LEARNING ======================== */}
        {studioTab === 'learn' && (
          <div className="flex-1 min-h-0 flex flex-col gap-3 overflow-hidden">
            {/* Subject Horizontal Strip + Mastery Progress Bar */}
            <div className="shrink-0 bg-white dark:bg-neutral-900 border border-slate-200/80 dark:border-white/10 rounded-2xl p-2.5 sm:px-4 space-y-2.5">
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                {SUBJECT_CATALOG.map((subj) => {
                  const active = selectedSubject === subj.id;
                  const count = topicsBySubject.get(subj.id)?.length || 0;
                  return (
                    <button
                      key={subj.id}
                      type="button"
                      onClick={() => handleSelectSubject(subj.id)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer border ${
                        active
                          ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 border-slate-900 dark:border-white'
                          : 'bg-slate-50 dark:bg-white/[0.04] text-slate-700 dark:text-neutral-300 border-slate-200/80 dark:border-white/10 hover:bg-slate-100 dark:hover:bg-white/10'
                      }`}
                    >
                      <span>{subj.name}</span>
                      <span
                        className={`ml-1.5 text-[11px] font-normal tabular-nums ${
                          active ? 'opacity-80' : 'text-slate-400 dark:text-neutral-500'
                        }`}
                      >
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Filter Row + Mastery Overview Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1 border-t border-slate-100 dark:border-white/[0.06]">
                <div className="flex flex-wrap items-center gap-2">
                  {/* Stage Filter */}
                  <div className="inline-flex p-0.5 rounded-lg bg-slate-100 dark:bg-white/[0.06]">
                    {(
                      [
                        { id: 'all', label: '全学段' },
                        { id: 'primary', label: '小学' },
                        { id: 'junior', label: '初中' },
                        { id: 'senior', label: '高中' },
                      ] as const
                    ).map((st) => (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => {
                          setStageFilter(st.id);
                          setGradeFilter('all');
                        }}
                        className={`px-2.5 py-1 text-xs font-semibold rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
                          stageFilter === st.id
                            ? 'bg-white dark:bg-neutral-800 text-slate-900 dark:text-white shadow-xs'
                            : 'text-slate-600 dark:text-neutral-400'
                        }`}
                      >
                        {st.label}
                      </button>
                    ))}
                  </div>

                  {/* Grade/Book Selector */}
                  <select
                    aria-label="选择年级或课本分册"
                    value={gradeFilter}
                    onChange={(e) =>
                      setGradeFilter(e.target.value === 'all' ? 'all' : Number(e.target.value))
                    }
                    className="px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-slate-100 dark:bg-white/[0.06] border border-slate-200/70 dark:border-white/10 text-slate-800 dark:text-neutral-100 cursor-pointer"
                  >
                    <option value="all">全部年级/分册 ({currentSubjectTopics.length} 节)</option>
                    {availableGrades.map((g) => (
                      <option key={g} value={g}>
                        {formatGradeLabel(selectedSubject, g)}
                      </option>
                    ))}
                  </select>

                  {/* Search Input */}
                  <div className="relative w-44 sm:w-56">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="检索知识点、章节..."
                      className="w-full pl-8 pr-2.5 py-1 text-xs rounded-lg bg-slate-100 dark:bg-white/[0.06] border border-slate-200/70 dark:border-white/10 text-slate-900 dark:text-neutral-100 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
                    />
                  </div>
                </div>

                {/* Mastery Progress Summary + Quick Diagnostic Launch */}
                <div className="flex items-center gap-3 ml-auto">
                  <div className="hidden sm:flex items-center gap-2 text-xs text-slate-600 dark:text-neutral-300 tabular-nums">
                    <span className="font-semibold text-slate-800 dark:text-neutral-100">
                      {SUBJECT_MAP[selectedSubject].name}掌握度 {subjectMasteryStats.masteredPct}%
                    </span>
                    <div className="w-24 h-2 rounded-full bg-slate-200 dark:bg-white/10 overflow-hidden flex">
                      <div
                        className="bg-emerald-500 h-full"
                        style={{
                          width: `${
                            subjectMasteryStats.total
                              ? (subjectMasteryStats.mastered / subjectMasteryStats.total) * 100
                              : 0
                          }%`,
                        }}
                      />
                      <div
                        className="bg-blue-500 h-full"
                        style={{
                          width: `${
                            subjectMasteryStats.total
                              ? (subjectMasteryStats.proficient / subjectMasteryStats.total) * 100
                              : 0
                          }%`,
                        }}
                      />
                      <div
                        className="bg-amber-400 h-full"
                        style={{
                          width: `${
                            subjectMasteryStats.total
                              ? (subjectMasteryStats.familiar / subjectMasteryStats.total) * 100
                              : 0
                          }%`,
                        }}
                      />
                    </div>
                    <span className="text-[11px] text-slate-400">
                      精通 {subjectMasteryStats.mastered} · 熟练 {subjectMasteryStats.proficient} · 初识{' '}
                      {subjectMasteryStats.familiar}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => startDiagnostic(selectedSubject, stageFilter, gradeFilter, 10)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Target className="w-3.5 h-3.5" />
                    <span>{gradeFilter === 'all' ? '学科摸底诊断' : '本册摸底诊断'}</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Two-Column Khan Course Split View */}
            <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-3 overflow-hidden">
              {/* Left Outline Column: Chapter Accordion + Topics */}
              <aside
                className={`lg:col-span-4 xl:col-span-3 min-h-0 flex flex-col bg-white dark:bg-neutral-900 border border-slate-200/80 dark:border-white/10 rounded-2xl overflow-hidden ${
                  mobilePane === 'stage' ? 'hidden lg:flex' : 'flex'
                }`}
              >
                <div className="px-3.5 py-2.5 border-b border-slate-100 dark:border-white/[0.08] flex items-center justify-between text-xs text-slate-500 dark:text-neutral-400 shrink-0 tabular-nums">
                  <span className="font-semibold text-slate-800 dark:text-neutral-200">
                    课程大纲 · {chapterGroups.length} 章
                  </span>
                  <span>共 {filteredTopics.length} 知识点</span>
                </div>

                <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-slate-100 dark:divide-white/[0.06]">
                  {chapterGroups.length === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-500 dark:text-neutral-400">
                      暂无匹配知识点，请调整学段、年级或检索词。
                    </div>
                  ) : (
                    chapterGroups.map((grp) => {
                      const isOpen = expandedChapters[grp.key] ?? chapterGroups.length <= 4;
                      const masteredInGrp = grp.topics.filter(
                        (t) =>
                          progress.masteryMap[t.id]?.level === 'mastered' ||
                          progress.masteryMap[t.id]?.level === 'proficient'
                      ).length;

                      return (
                        <div key={grp.key}>
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedChapters((prev) => ({ ...prev, [grp.key]: !isOpen }))
                            }
                            className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-slate-50 dark:hover:bg-white/[0.03] transition-colors cursor-pointer"
                          >
                            <div className="min-w-0">
                              <div className="text-[11px] font-semibold text-slate-400 dark:text-neutral-500 tabular-nums">
                                {grp.gradeLabel}
                              </div>
                              <div className="text-xs font-bold text-slate-900 dark:text-neutral-100 truncate">
                                {grp.chapter}
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0 text-[11px] text-slate-400 tabular-nums">
                              <span>
                                {masteredInGrp}/{grp.topics.length}
                              </span>
                              {isOpen ? (
                                <ChevronDown className="w-3.5 h-3.5" />
                              ) : (
                                <ChevronRight className="w-3.5 h-3.5" />
                              )}
                            </div>
                          </button>

                          {isOpen && (
                            <div className="bg-slate-50/70 dark:bg-black/20 py-1">
                              {grp.topics.map((topic) => {
                                const mLevel = progress.masteryMap[topic.id]?.level || 'unstarted';
                                const mMeta = MASTERY_META[mLevel];
                                const isSel = activeTopic?.id === topic.id;
                                const qCnt = questionsByTopic.get(topic.id)?.length || 0;
                                return (
                                  <button
                                    key={topic.id}
                                    type="button"
                                    onClick={() => jumpToTopic(topic.id, topicDetailTab)}
                                    className={`w-full px-3.5 py-2 text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                                      isSel
                                        ? 'bg-blue-50 dark:bg-blue-950/40 text-blue-800 dark:text-blue-200 font-semibold'
                                        : 'text-slate-700 dark:text-neutral-300 hover:bg-slate-100/80 dark:hover:bg-white/[0.04]'
                                    }`}
                                  >
                                    <div className="flex items-center gap-2 min-w-0">
                                      <span
                                        className={`w-2 h-2 rounded-full shrink-0 ${mMeta.dotClass}`}
                                        title={mMeta.label}
                                      />
                                      <span className="text-xs truncate">{topic.name}</span>
                                    </div>
                                    <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                                      {qCnt > 0 ? `${qCnt}题` : ''}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </aside>

              {/* Right Learning Stage: Lesson + Prerequisite Graph + Khan Practice Arena */}
              <section
                className={`lg:col-span-8 xl:col-span-9 min-h-0 flex flex-col bg-white dark:bg-neutral-900 border border-slate-200/80 dark:border-white/10 rounded-2xl overflow-hidden ${
                  mobilePane === 'outline' ? 'hidden lg:flex' : 'flex'
                }`}
              >
                {!activeTopic ? (
                  <div className="flex-1 flex items-center justify-center p-8 text-xs text-slate-500">
                    从左侧课程大纲选择一个知识点开始学习。
                  </div>
                ) : (
                  <>
                    {/* Topic Header */}
                    <div className="shrink-0 px-4 sm:px-6 py-3.5 border-b border-slate-200/80 dark:border-white/10 flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-neutral-400 tabular-nums">
                          <button
                            type="button"
                            onClick={() => setMobilePane('outline')}
                            className="lg:hidden font-semibold text-blue-600 dark:text-blue-400 hover:underline mr-1 cursor-pointer"
                          >
                            ← 目录
                          </button>
                          <span className="font-semibold text-slate-800 dark:text-neutral-200">
                            {SUBJECT_MAP[resolveTopicSubject(activeTopic)].name}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{getStageLabel(getTopicStage(activeTopic.grade))}</span>
                          <span aria-hidden="true">·</span>
                          <span>{formatGradeLabel(resolveTopicSubject(activeTopic), activeTopic.grade)}</span>
                          <span aria-hidden="true">·</span>
                          <span>{activeTopic.chapter}</span>
                          <span aria-hidden="true">·</span>
                          <span
                            className={`font-semibold ${
                              MASTERY_META[progress.masteryMap[activeTopic.id]?.level || 'unstarted']
                                .textClass
                            }`}
                          >
                            掌握状态：
                            {MASTERY_META[progress.masteryMap[activeTopic.id]?.level || 'unstarted'].label}
                          </span>
                        </div>
                        <h2 className="text-lg sm:text-xl font-extrabold tracking-tight text-slate-900 dark:text-white text-balance">
                          {activeTopic.name}
                        </h2>
                      </div>

                      {/* Sub-view Switcher */}
                      <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-white/[0.06] border border-slate-200/70 dark:border-white/10 shrink-0">
                        <button
                          type="button"
                          onClick={() => setTopicDetailTab('lesson')}
                          className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer ${
                            topicDetailTab === 'lesson'
                              ? 'bg-white dark:bg-neutral-800 text-slate-900 dark:text-white shadow-xs'
                              : 'text-slate-600 dark:text-neutral-400'
                          }`}
                        >
                          概念精讲
                        </button>
                        <button
                          type="button"
                          onClick={() => setTopicDetailTab('graph')}
                          className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer ${
                            topicDetailTab === 'graph'
                              ? 'bg-white dark:bg-neutral-800 text-slate-900 dark:text-white shadow-xs'
                              : 'text-slate-600 dark:text-neutral-400'
                          }`}
                        >
                          <GitBranch className="w-3.5 h-3.5" />
                          <span>先修图谱 ({localGraph.nodes.length})</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setTopicDetailTab('practice');
                            setPracticeIndex(0);
                            setPracticeInput('');
                            setPracticeFeedback(null);
                          }}
                          className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                            topicDetailTab === 'practice'
                              ? 'bg-blue-600 text-white shadow-xs'
                              : 'text-blue-700 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/30'
                          }`}
                        >
                          刷题过关 ({activeTopicQuestions.length})
                        </button>
                      </div>
                    </div>

                    {/* Topic Body */}
                    <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6">
                      {/* SUB-VIEW 1: LESSON & STANDARDS */}
                      {topicDetailTab === 'lesson' && (
                        <div className="max-w-3xl space-y-6">
                          {/* Description */}
                          <section className="space-y-2">
                            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400 dark:text-neutral-500">
                              核心知识阐述
                            </h3>
                            <p className="text-sm sm:text-[15px] leading-relaxed text-slate-800 dark:text-neutral-200 select-text">
                              {activeTopic.description}
                            </p>
                          </section>

                          {/* Mastery Criteria */}
                          {activeTopic.mastery_criteria && activeTopic.mastery_criteria.length > 0 && (
                            <section className="p-4 rounded-xl bg-slate-50 dark:bg-white/[0.04] border border-slate-200/80 dark:border-white/10 space-y-2.5">
                              <h3 className="text-xs font-bold text-slate-800 dark:text-neutral-100 flex items-center gap-1.5">
                                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                                <span>达标掌握标准</span>
                              </h3>
                              <ul className="space-y-2 text-xs sm:text-[13px] text-slate-700 dark:text-neutral-300">
                                {activeTopic.mastery_criteria.map((crit, idx) => (
                                  <li key={idx} className="flex items-start gap-2">
                                    <span className="tabular-nums text-slate-400 font-semibold shrink-0">
                                      0{idx + 1}.
                                    </span>
                                    <span>{crit}</span>
                                  </li>
                                ))}
                              </ul>
                            </section>
                          )}

                          {/* Built-in Diagnostic Quick Check */}
                          {activeTopic.diagnostic_question?.question && (
                            <section className="p-4 rounded-xl bg-blue-50/70 dark:bg-blue-950/25 border border-blue-200/70 dark:border-blue-500/20 space-y-3">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-bold text-blue-800 dark:text-blue-300">
                                  概念速测题（例题自检）
                                </span>
                                <button
                                  type="button"
                                  onClick={() => setShowTopicDiagAnswer((v) => !v)}
                                  className="text-xs font-semibold text-blue-700 dark:text-blue-400 hover:underline cursor-pointer"
                                >
                                  {showTopicDiagAnswer ? '隐藏参考答案' : '查看参考答案'}
                                </button>
                              </div>
                              <p className="text-sm font-medium text-slate-900 dark:text-neutral-100 leading-relaxed select-text">
                                {activeTopic.diagnostic_question.question}
                              </p>
                              {showTopicDiagAnswer && (
                                <div className="pt-2.5 border-t border-blue-200/70 dark:border-blue-500/20 text-xs sm:text-[13px] text-slate-800 dark:text-neutral-200">
                                  <span className="font-bold text-emerald-700 dark:text-emerald-400 mr-1.5">
                                    参考答案：
                                  </span>
                                  <span>{activeTopic.diagnostic_question.answer}</span>
                                </div>
                              )}
                            </section>
                          )}

                          {/* Quick Prerequisites & Unlocks Summary */}
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <div className="p-4 rounded-xl border border-slate-200/80 dark:border-white/10 space-y-2.5">
                              <div className="flex items-center justify-between">
                                <h3 className="text-xs font-bold text-slate-800 dark:text-neutral-100">
                                  前置先修基础 ({(prereqsByTopic.get(activeTopic.id) || []).length})
                                </h3>
                                <button
                                  type="button"
                                  onClick={() => setTopicDetailTab('graph')}
                                  className="text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                                >
                                  查看图谱 →
                                </button>
                              </div>
                              {(prereqsByTopic.get(activeTopic.id) || []).length === 0 ? (
                                <p className="text-xs text-slate-400">
                                  本节为学科起点概念，无需前置依赖。
                                </p>
                              ) : (
                                <div className="space-y-2">
                                  {(prereqsByTopic.get(activeTopic.id) || []).map((dep) => {
                                    const pre = topicMap.get(dep.prerequisiteId);
                                    if (!pre) return null;
                                    return (
                                      <button
                                        key={dep.prerequisiteId}
                                        type="button"
                                        onClick={() => jumpToTopic(pre.id, 'lesson')}
                                        className="w-full text-left p-2.5 rounded-lg bg-slate-50 dark:bg-white/[0.04] hover:bg-blue-50 dark:hover:bg-blue-950/30 transition-colors cursor-pointer space-y-1"
                                      >
                                        <div className="flex items-center justify-between gap-2 text-xs font-bold text-slate-900 dark:text-neutral-100">
                                          <span className="truncate">{pre.name}</span>
                                          <span className="text-[11px] font-medium text-slate-500 shrink-0">
                                            {formatGradeLabel(resolveTopicSubject(pre), pre.grade)} ·{' '}
                                            {dep.strength === 'hard' ? '强依赖' : '弱关联'}
                                          </span>
                                        </div>
                                        {dep.reason && (
                                          <p className="text-[11px] text-slate-500 dark:text-neutral-400 line-clamp-2">
                                            {dep.reason}
                                          </p>
                                        )}
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                            </div>

                            <div className="p-4 rounded-xl border border-slate-200/80 dark:border-white/10 space-y-2.5">
                              <h3 className="text-xs font-bold text-slate-800 dark:text-neutral-100">
                                掌握后可解锁 ({(dependentsByTopic.get(activeTopic.id) || []).length})
                              </h3>
                              {(dependentsByTopic.get(activeTopic.id) || []).length === 0 ? (
                                <p className="text-xs text-slate-400">
                                  该知识点已是高阶综合节点，可继续挑战本册练习题。
                                </p>
                              ) : (
                                <div className="space-y-2">
                                  {(dependentsByTopic.get(activeTopic.id) || []).slice(0, 6).map((dep) => {
                                    const nxt = topicMap.get(dep.topicId);
                                    if (!nxt) return null;
                                    return (
                                      <button
                                        key={dep.topicId}
                                        type="button"
                                        onClick={() => jumpToTopic(nxt.id, 'lesson')}
                                        className="w-full text-left p-2.5 rounded-lg bg-slate-50 dark:bg-white/[0.04] hover:bg-emerald-50 dark:hover:bg-emerald-950/30 transition-colors cursor-pointer flex items-center justify-between gap-2"
                                      >
                                        <span className="text-xs font-bold text-slate-900 dark:text-neutral-100 truncate">
                                          {nxt.name}
                                        </span>
                                        <span className="text-[11px] text-slate-500 shrink-0">
                                          {formatGradeLabel(resolveTopicSubject(nxt), nxt.grade)} →
                                        </span>
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          </div>

                          {/* MOE Curriculum Standard Clauses */}
                          {activeTopic.standards && activeTopic.standards.length > 0 && (
                            <section className="pt-3 border-t border-slate-200/80 dark:border-white/10 space-y-2">
                              <h3 className="text-xs font-bold text-slate-600 dark:text-neutral-300">
                                对齐教育部国家课程标准条文
                              </h3>
                              <div className="space-y-2">
                                {activeTopic.standards.map((ref) => {
                                  const std = coreData.standardsMap.get(ref.id);
                                  if (!std) return null;
                                  return (
                                    <div
                                      key={ref.id}
                                      className="p-3 rounded-lg bg-slate-50/80 dark:bg-white/[0.03] border border-slate-200/70 dark:border-white/10 text-xs space-y-1"
                                    >
                                      <div className="text-[11px] font-semibold text-slate-500 dark:text-neutral-400 tabular-nums">
                                        {std.id} · {std.domain || std.section || '课标要求'}
                                        {std.page_or_ref ? ` · ${std.page_or_ref}` : ''}
                                      </div>
                                      <p className="text-slate-700 dark:text-neutral-200 leading-relaxed">
                                        {std.text}
                                      </p>
                                    </div>
                                  );
                                })}
                              </div>
                            </section>
                          )}

                          {/* Bottom CTA to Practice */}
                          {activeTopicQuestions.length > 0 && (
                            <div className="pt-2">
                              <button
                                type="button"
                                onClick={() => {
                                  setTopicDetailTab('practice');
                                  setPracticeIndex(0);
                                  setPracticeInput('');
                                  setPracticeFeedback(null);
                                }}
                                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs sm:text-sm font-bold cursor-pointer"
                              >
                                <span>开始本节过关练习（{activeTopicQuestions.length} 题）</span>
                                <ArrowRight className="w-4 h-4" />
                              </button>
                            </div>
                          )}
                        </div>
                      )}

                      {/* SUB-VIEW 2: INTERACTIVE PREREQUISITE DAG VISUALIZER */}
                      {topicDetailTab === 'graph' && (
                        <div className="space-y-4">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-3 text-xs text-slate-600 dark:text-neutral-300">
                              <span className="font-semibold text-slate-900 dark:text-white">
                                知识先修依赖图谱（点击任意节点可直接跳转学习）
                              </span>
                              <span className="hidden sm:inline text-slate-400">
                                实线=强依赖 · 虚线=拓展关联
                              </span>
                            </div>
                            <div className="inline-flex items-center gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-white/[0.06] text-xs">
                              {([1, 2, 3] as const).map((d) => (
                                <button
                                  key={d}
                                  type="button"
                                  onClick={() => setGraphUpDepth(d)}
                                  className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                                    graphUpDepth === d
                                      ? 'bg-white dark:bg-neutral-800 text-slate-900 dark:text-white shadow-xs'
                                      : 'text-slate-500'
                                  }`}
                                >
                                  回溯 {d} 层
                                </button>
                              ))}
                            </div>
                          </div>

                          {svgGraphLayout && localGraph.nodes.length > 0 ? (
                            <div className="rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-black/30 overflow-x-auto p-3">
                              <svg
                                viewBox={`0 0 ${svgGraphLayout.width} ${svgGraphLayout.height}`}
                                className="w-full min-w-[620px] h-auto select-none"
                              >
                                <defs>
                                  <marker
                                    id="arrow-hard"
                                    markerWidth="8"
                                    markerHeight="8"
                                    refX="7"
                                    refY="3"
                                    orient="auto"
                                  >
                                    <path d="M0,0 L0,6 L7,3 z" fill="#475569" />
                                  </marker>
                                  <marker
                                    id="arrow-soft"
                                    markerWidth="8"
                                    markerHeight="8"
                                    refX="7"
                                    refY="3"
                                    orient="auto"
                                  >
                                    <path d="M0,0 L0,6 L7,3 z" fill="#94A3B8" />
                                  </marker>
                                </defs>

                                {/* Edges */}
                                {localGraph.edges.map((edge, idx) => {
                                  const fromPos = svgGraphLayout.posMap.get(edge.from);
                                  const toPos = svgGraphLayout.posMap.get(edge.to);
                                  if (!fromPos || !toPos) return null;
                                  const x1 = fromPos.x + 68;
                                  const y1 = fromPos.y;
                                  const x2 = toPos.x - 68;
                                  const y2 = toPos.y;
                                  const mx = (x1 + x2) / 2;
                                  return (
                                    <path
                                      key={idx}
                                      d={`M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`}
                                      fill="none"
                                      stroke={edge.strength === 'hard' ? '#475569' : '#94A3B8'}
                                      strokeWidth={edge.strength === 'hard' ? 1.8 : 1.3}
                                      strokeDasharray={edge.strength === 'soft' ? '4 4' : undefined}
                                      markerEnd={
                                        edge.strength === 'hard'
                                          ? 'url(#arrow-hard)'
                                          : 'url(#arrow-soft)'
                                      }
                                    />
                                  );
                                })}

                                {/* Nodes */}
                                {localGraph.nodes.map((node) => {
                                  const pos = svgGraphLayout.posMap.get(node.id);
                                  if (!pos) return null;
                                  const st = STAGE_STYLE[node.stage];
                                  const mLevel = progress.masteryMap[node.id]?.level || 'unstarted';
                                  const shortName =
                                    node.topic.name.length > 11
                                      ? `${node.topic.name.slice(0, 10)}…`
                                      : node.topic.name;

                                  return (
                                    <g
                                      key={node.id}
                                      transform={`translate(${pos.x}, ${pos.y})`}
                                      onClick={() => jumpToTopic(node.id, 'graph')}
                                      className="cursor-pointer"
                                    >
                                      <rect
                                        x={-68}
                                        y={-22}
                                        width={136}
                                        height={44}
                                        rx={10}
                                        fill={node.isCenter ? '#1D4ED8' : st.fill}
                                        stroke={node.isCenter ? '#1E3A8A' : st.stroke}
                                        strokeWidth={node.isCenter ? 2.4 : 1.4}
                                      />
                                      <text
                                        x={0}
                                        y={-3}
                                        textAnchor="middle"
                                        fontSize={11}
                                        fontWeight={700}
                                        fill={node.isCenter ? '#FFFFFF' : '#0F172A'}
                                      >
                                        {shortName}
                                      </text>
                                      <text
                                        x={0}
                                        y={13}
                                        textAnchor="middle"
                                        fontSize={9.5}
                                        fill={node.isCenter ? '#DBEAFE' : '#475569'}
                                      >
                                        {formatGradeLabel(
                                          resolveTopicSubject(node.topic),
                                          node.topic.grade
                                        )}{' '}
                                        · {MASTERY_META[mLevel].label}
                                      </text>
                                    </g>
                                  );
                                })}
                              </svg>
                            </div>
                          ) : (
                            <p className="text-xs text-slate-500">当前知识点暂无关联依赖。</p>
                          )}

                          {/* Stage Color Legend */}
                          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-500 dark:text-neutral-400">
                            <span className="inline-flex items-center gap-1.5">
                              <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500" /> 小学阶段
                            </span>
                            <span className="inline-flex items-center gap-1.5">
                              <span className="w-2.5 h-2.5 rounded-xs bg-blue-500" /> 初中阶段
                            </span>
                            <span className="inline-flex items-center gap-1.5">
                              <span className="w-2.5 h-2.5 rounded-xs bg-indigo-500" /> 高中阶段
                            </span>
                            <span className="inline-flex items-center gap-1.5">
                              <span className="w-2.5 h-2.5 rounded-xs bg-blue-700" /> 当前聚焦节点
                            </span>
                          </div>
                        </div>
                      )}

                      {/* SUB-VIEW 3: KHAN-STYLE INLINE PRACTICE ARENA */}
                      {topicDetailTab === 'practice' && (
                        <div className="max-w-2xl mx-auto space-y-5">
                          {isLoadingQuestions ? (
                            <div className="py-10 text-center text-xs text-slate-500">
                              正在载入题库...
                            </div>
                          ) : !currentPracticeQuestion ? (
                            <div className="p-8 rounded-2xl border border-slate-200 dark:border-white/10 text-center space-y-3">
                              <p className="text-sm font-semibold text-slate-700 dark:text-neutral-200">
                                本知识点暂未配置独立练习题
                              </p>
                              <p className="text-xs text-slate-500">
                                您可以在“概念精讲”查看自带的概念速测例题，或通过“先修诊断”进行整章评估。
                              </p>
                            </div>
                          ) : (
                            <>
                              {/* Question Progress Header */}
                              <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-neutral-400 tabular-nums">
                                <span className="font-semibold text-slate-800 dark:text-neutral-200">
                                  第 {practiceIndex + 1} / {activeTopicQuestions.length} 题
                                  {currentPracticeQuestion.difficulty
                                    ? ` · 难度：${
                                        currentPracticeQuestion.difficulty === 'basic'
                                          ? '基础'
                                          : currentPracticeQuestion.difficulty === 'hard'
                                          ? '进阶挑战'
                                          : '中等'
                                      }`
                                    : ''}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => setShowPracticeHint((v) => !v)}
                                  className="inline-flex items-center gap-1 font-semibold text-amber-700 dark:text-amber-400 hover:underline cursor-pointer"
                                >
                                  <Lightbulb className="w-3.5 h-3.5" />
                                  <span>{showPracticeHint ? '收起提示' : '需要思路提示'}</span>
                                </button>
                              </div>

                              {/* Question Prompt */}
                              <div className="p-5 rounded-2xl border border-slate-200/90 dark:border-white/10 bg-slate-50/70 dark:bg-white/[0.03] space-y-4">
                                <p className="text-base font-semibold text-slate-900 dark:text-white leading-relaxed select-text">
                                  {currentPracticeQuestion.prompt}
                                </p>

                                {/* Choice Cards */}
                                {currentPracticeQuestion.type === 'choice' &&
                                currentPracticeQuestion.choices ? (
                                  <div className="space-y-2.5">
                                    {currentPracticeQuestion.choices.map((ch) => {
                                      const isSelected = practiceInput === ch.key;
                                      const isAns =
                                        practiceFeedback?.submitted &&
                                        ch.key.toUpperCase() ===
                                          currentPracticeQuestion.answer.trim().toUpperCase();
                                      const isWrongSel =
                                        practiceFeedback?.submitted && isSelected && !isAns;

                                      return (
                                        <button
                                          key={ch.key}
                                          type="button"
                                          disabled={Boolean(practiceFeedback?.submitted)}
                                          onClick={() => {
                                            setPracticeInput(ch.key);
                                            handleSubmitPractice(ch.key);
                                          }}
                                          className={`w-full min-h-[46px] px-4 py-2.5 rounded-xl border text-left flex items-center gap-3 transition-colors cursor-pointer ${
                                            isAns
                                              ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/35 text-emerald-900 dark:text-emerald-200'
                                              : isWrongSel
                                              ? 'border-rose-500 bg-rose-50 dark:bg-rose-950/35 text-rose-900 dark:text-rose-200'
                                              : isSelected
                                              ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40'
                                              : 'border-slate-200 dark:border-white/12 bg-white dark:bg-neutral-900 hover:border-blue-400'
                                          }`}
                                        >
                                          <span className="w-7 h-7 rounded-lg bg-slate-100 dark:bg-white/10 flex items-center justify-center text-xs font-bold shrink-0">
                                            {ch.key}
                                          </span>
                                          <span className="text-sm leading-snug">{ch.text}</span>
                                        </button>
                                      );
                                    })}
                                  </div>
                                ) : currentPracticeQuestion.type === 'self' ? (
                                  <div className="flex flex-wrap items-center gap-2.5">
                                    <button
                                      type="button"
                                      onClick={() => handleSubmitPractice('__self_correct__')}
                                      disabled={Boolean(practiceFeedback?.submitted)}
                                      className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                                    >
                                      我已独立作答正确
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleSubmitPractice('__self_wrong__')}
                                      disabled={Boolean(practiceFeedback?.submitted)}
                                      className="px-4 py-2.5 rounded-xl border border-slate-300 dark:border-white/15 text-slate-700 dark:text-neutral-200 text-xs font-bold cursor-pointer"
                                    >
                                      思路卡住 · 加入错题本
                                    </button>
                                  </div>
                                ) : (
                                  <div className="flex flex-col sm:flex-row gap-2.5">
                                    <input
                                      type="text"
                                      value={practiceInput}
                                      disabled={Boolean(practiceFeedback?.submitted)}
                                      onChange={(e) => setPracticeInput(e.target.value)}
                                      onKeyDown={(e) => {
                                        if (e.key === 'Enter') handleSubmitPractice();
                                      }}
                                      placeholder="输入答案（支持分数如 3/4 或小数）"
                                      className="flex-1 px-4 py-2.5 rounded-xl bg-white dark:bg-neutral-900 border border-slate-300 dark:border-white/15 text-sm focus:outline-none focus:border-blue-500"
                                    />
                                    <button
                                      type="button"
                                      disabled={
                                        Boolean(practiceFeedback?.submitted) || !practiceInput.trim()
                                      }
                                      onClick={() => handleSubmitPractice()}
                                      className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                                    >
                                      提交验证
                                    </button>
                                  </div>
                                )}

                                {/* Hint / Explanation */}
                                {(showPracticeHint || practiceFeedback?.submitted) &&
                                  currentPracticeQuestion.explanation && (
                                    <div className="p-3.5 rounded-xl bg-amber-50/80 dark:bg-amber-950/25 border border-amber-200/70 dark:border-amber-500/20 text-xs sm:text-[13px] text-slate-800 dark:text-neutral-200 leading-relaxed space-y-1">
                                      <div className="font-bold text-amber-800 dark:text-amber-300">
                                        步骤提示与解析
                                      </div>
                                      <p>{currentPracticeQuestion.explanation}</p>
                                      {practiceFeedback?.submitted && (
                                        <p className="font-semibold text-emerald-700 dark:text-emerald-400">
                                          标准答案：{currentPracticeQuestion.answer}
                                        </p>
                                      )}
                                    </div>
                                  )}

                                {/* Submission Feedback Bar */}
                                {practiceFeedback?.submitted && (
                                  <div className="pt-2 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200/80 dark:border-white/10">
                                    <div
                                      className={`flex items-center gap-2 text-xs sm:text-sm font-bold ${
                                        practiceFeedback.isCorrect
                                          ? 'text-emerald-700 dark:text-emerald-400'
                                          : 'text-rose-700 dark:text-rose-400'
                                      }`}
                                    >
                                      {practiceFeedback.isCorrect ? (
                                        <Check className="w-4 h-4" />
                                      ) : (
                                        <X className="w-4 h-4" />
                                      )}
                                      <span>
                                        {practiceFeedback.isCorrect
                                          ? `回答正确！+${practiceFeedback.xpGained} XP`
                                          : `回答有误，已自动记入错题本（+${practiceFeedback.xpGained} XP 鼓励）`}
                                      </span>
                                    </div>

                                    <button
                                      type="button"
                                      onClick={handleNextPracticeQuestion}
                                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-bold cursor-pointer"
                                    >
                                      <span>下一题</span>
                                      <ArrowRight className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                )}
                              </div>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  </>
                )}
              </section>
            </div>
          </div>
        )}

        {/* ======================== TAB 2: PREREQUISITE DIAGNOSTIC ======================== */}
        {studioTab === 'diagnose' && (
          <div className="flex-1 min-h-0 overflow-y-auto pb-6">
            {diagPhase === 'setup' && (
              <div className="max-w-2xl mx-auto mt-4 bg-white dark:bg-neutral-900 border border-slate-200/80 dark:border-white/10 rounded-2xl p-6 space-y-5">
                <div className="space-y-1">
                  <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">
                    先修知识诊断与薄弱溯源
                  </h2>
                  <p className="text-xs sm:text-sm text-slate-500 dark:text-neutral-400 leading-relaxed">
                    借鉴可汗学院 Mastery Diagnostic 模式，抽样作答后系统会自动沿知识先修图谱向上追踪根因漏洞，并生成按年级前置顺序排列的专属修复路线。
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <label className="space-y-1.5 text-xs font-bold text-slate-700 dark:text-neutral-300">
                    <span>诊断学科</span>
                    <select
                      value={diagSubject}
                      onChange={(e) => {
                        setDiagSubject(e.target.value as TaxonomySubject);
                        setDiagGrade('all');
                      }}
                      className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-white/[0.06] border border-slate-200 dark:border-white/10 text-sm font-medium"
                    >
                      {SUBJECT_CATALOG.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="space-y-1.5 text-xs font-bold text-slate-700 dark:text-neutral-300">
                    <span>学段范围</span>
                    <select
                      value={diagStage}
                      onChange={(e) => {
                        setDiagStage(e.target.value as 'all' | EducationStage);
                        setDiagGrade('all');
                      }}
                      className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-white/[0.06] border border-slate-200 dark:border-white/10 text-sm font-medium"
                    >
                      <option value="all">全部学段（跨学段综合）</option>
                      <option value="primary">小学（一至六年级）</option>
                      <option value="junior">初中（七至九年级）</option>
                      <option value="senior">高中（必修/选择性必修）</option>
                    </select>
                  </label>
                </div>

                <div className="space-y-1.5 text-xs font-bold text-slate-700 dark:text-neutral-300">
                  <span>题目数量</span>
                  <div className="grid grid-cols-3 gap-2">
                    {([5, 10, 15] as const).map((cnt) => (
                      <button
                        key={cnt}
                        type="button"
                        onClick={() => setDiagCount(cnt)}
                        className={`py-2.5 rounded-xl border text-xs font-bold cursor-pointer tabular-nums ${
                          diagCount === cnt
                            ? 'bg-blue-600 text-white border-blue-600'
                            : 'bg-slate-50 dark:bg-white/[0.04] border-slate-200 dark:border-white/10 text-slate-700 dark:text-neutral-200'
                        }`}
                      >
                        {cnt} 题快速摸底
                      </button>
                    ))}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => startDiagnostic(diagSubject, diagStage, diagGrade, diagCount)}
                  className="w-full py-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold cursor-pointer"
                >
                  开始自适应诊断测评
                </button>
              </div>
            )}

            {diagPhase === 'running' && diagQueue[diagStep] && (
              <div className="max-w-2xl mx-auto mt-4 bg-white dark:bg-neutral-900 border border-slate-200/80 dark:border-white/10 rounded-2xl p-6 space-y-5">
                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-neutral-400 tabular-nums">
                  <span className="font-bold text-slate-900 dark:text-white">
                    {SUBJECT_MAP[diagSubject].name} · 诊断进行中（第 {diagStep + 1} / {diagQueue.length} 题）
                  </span>
                  <button
                    type="button"
                    onClick={() => setDiagPhase('setup')}
                    className="hover:underline cursor-pointer"
                  >
                    退出诊断
                  </button>
                </div>

                <div className="w-full h-2 rounded-full bg-slate-100 dark:bg-white/10 overflow-hidden">
                  <div
                    className="h-full bg-blue-600 transition-all"
                    style={{ width: `${((diagStep + 1) / diagQueue.length) * 100}%` }}
                  />
                </div>

                <p className="text-base font-semibold text-slate-900 dark:text-white leading-relaxed select-text">
                  {diagQueue[diagStep].prompt}
                </p>

                {diagQueue[diagStep].type === 'choice' && diagQueue[diagStep].choices ? (
                  <div className="space-y-2.5">
                    {diagQueue[diagStep].choices!.map((ch) => (
                      <button
                        key={ch.key}
                        type="button"
                        onClick={() => handleSubmitDiagAnswer(ch.key)}
                        className="w-full min-h-[46px] px-4 py-2.5 rounded-xl border border-slate-200 dark:border-white/12 bg-slate-50/70 dark:bg-white/[0.04] hover:border-blue-500 hover:bg-blue-50 dark:hover:bg-blue-950/30 text-left flex items-center gap-3 cursor-pointer"
                      >
                        <span className="w-7 h-7 rounded-lg bg-white dark:bg-white/10 border border-slate-200 dark:border-white/10 flex items-center justify-center text-xs font-bold shrink-0">
                          {ch.key}
                        </span>
                        <span className="text-sm">{ch.text}</span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="flex gap-2.5">
                    <input
                      type="text"
                      value={diagInput}
                      onChange={(e) => setDiagInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleSubmitDiagAnswer();
                      }}
                      placeholder="输入答案..."
                      className="flex-1 px-4 py-2.5 rounded-xl bg-slate-50 dark:bg-white/[0.04] border border-slate-200 dark:border-white/10 text-sm focus:outline-none focus:border-blue-500"
                    />
                    <button
                      type="button"
                      onClick={() => handleSubmitDiagAnswer()}
                      disabled={!diagInput.trim()}
                      className="px-5 py-2.5 rounded-xl bg-blue-600 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                    >
                      下一题
                    </button>
                  </div>
                )}
              </div>
            )}

            {diagPhase === 'report' && diagReport && (
              <div className="max-w-3xl mx-auto mt-4 space-y-4">
                <div className="bg-white dark:bg-neutral-900 border border-slate-200/80 dark:border-white/10 rounded-2xl p-6 flex flex-wrap items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="text-xs font-semibold text-blue-600 dark:text-blue-400">
                      诊断评估完成 · {SUBJECT_MAP[diagSubject].name}
                    </div>
                    <h2 className="text-2xl font-extrabold text-slate-900 dark:text-white tabular-nums">
                      正确率 {diagReport.accuracyPct}%（{diagReport.correctCount}/
                      {diagReport.totalQuestions}）
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-neutral-400 tabular-nums">
                      已掌握 {diagReport.masteredTopics.length} 个节点 · 待巩固{' '}
                      {diagReport.unstableTopics.length} 个节点 · 溯源根因{' '}
                      {diagReport.rootCauseTopics.length} 处
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDiagPhase('setup')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-slate-200 dark:border-white/15 text-xs font-bold cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>重新配置诊断</span>
                  </button>
                </div>

                {/* Root Causes */}
                {diagReport.rootCauseTopics.length > 0 && (
                  <div className="bg-white dark:bg-neutral-900 border border-slate-200/80 dark:border-white/10 rounded-2xl p-5 space-y-3">
                    <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                      先修溯源根因定位（建议优先修补）
                    </h3>
                    <div className="space-y-2.5">
                      {diagReport.rootCauseTopics.map((rc) => (
                        <div
                          key={rc.topic.id}
                          className="p-3.5 rounded-xl bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200/70 dark:border-amber-500/20 flex flex-wrap items-center justify-between gap-3"
                        >
                          <div className="space-y-1 min-w-0">
                            <div className="text-xs font-bold text-slate-900 dark:text-white">
                              {rc.topic.name} ·{' '}
                              <span className="text-slate-500 font-medium">
                                {formatGradeLabel(resolveTopicSubject(rc.topic), rc.topic.grade)}
                              </span>
                            </div>
                            <p className="text-xs text-slate-600 dark:text-neutral-300">{rc.reason}</p>
                            <div className="text-[11px] text-amber-800 dark:text-amber-300">
                              影响的后续考点：{rc.blockedTargetNames.join('、')}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => jumpToTopic(rc.topic.id, 'lesson')}
                            className="px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-bold shrink-0 cursor-pointer"
                          >
                            立即学习 →
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Personalized Topological Recovery Path */}
                {diagReport.learningPath.length > 0 && (
                  <div className="bg-white dark:bg-neutral-900 border border-slate-200/80 dark:border-white/10 rounded-2xl p-5 space-y-3">
                    <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                      专属拓扑修复学习路径（按年级前置顺序）
                    </h3>
                    <div className="space-y-2">
                      {diagReport.learningPath.map((topic, idx) => (
                        <button
                          key={topic.id}
                          type="button"
                          onClick={() => jumpToTopic(topic.id, 'lesson')}
                          className="w-full p-3 rounded-xl border border-slate-200/70 dark:border-white/10 hover:border-blue-500 flex items-center justify-between gap-3 text-left cursor-pointer"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <span className="w-6 h-6 rounded-full bg-blue-600 text-white text-xs font-bold flex items-center justify-center shrink-0 tabular-nums">
                              {idx + 1}
                            </span>
                            <div className="min-w-0">
                              <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                                {topic.name}
                              </div>
                              <div className="text-[11px] text-slate-500 truncate">
                                {formatGradeLabel(resolveTopicSubject(topic), topic.grade)} ·{' '}
                                {topic.chapter}
                              </div>
                            </div>
                          </div>
                          <span className="text-xs font-semibold text-blue-600 dark:text-blue-400 shrink-0">
                            精讲与刷题 →
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* ======================== TAB 3: MISTAKE NOTEBOOK ======================== */}
        {studioTab === 'mistakes' && (
          <div className="flex-1 min-h-0 flex flex-col gap-3 overflow-hidden">
            <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 bg-white dark:bg-neutral-900 border border-slate-200/80 dark:border-white/10 rounded-2xl p-3">
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                <button
                  type="button"
                  onClick={() => setMistakeSubjectFilter('all')}
                  className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer whitespace-nowrap shrink-0 ${
                    mistakeSubjectFilter === 'all'
                      ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                      : 'text-slate-600 dark:text-neutral-400'
                  }`}
                >
                  全部错题 ({progress.mistakes.length})
                </button>
                {SUBJECT_CATALOG.map((s) => {
                  const cnt = progress.mistakes.filter((m) => m.subject === s.id).length;
                  if (cnt === 0) return null;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setMistakeSubjectFilter(s.id)}
                      className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                        mistakeSubjectFilter === s.id
                          ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                          : 'text-slate-600 dark:text-neutral-400'
                      }`}
                    >
                      {s.name} ({cnt})
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto space-y-3 pb-4">
              {filteredMistakes.length === 0 ? (
                <div className="bg-white dark:bg-neutral-900 border border-slate-200/80 dark:border-white/10 rounded-2xl p-10 text-center space-y-2">
                  <Circle className="w-8 h-8 text-emerald-500 mx-auto" />
                  <p className="text-sm font-bold text-slate-800 dark:text-neutral-100">
                    暂无错题记录
                  </p>
                  <p className="text-xs text-slate-500">
                    在“课程学习 → 刷题过关”或“先修诊断”中答错的题目会自动沉淀到这里以便复盘。
                  </p>
                </div>
              ) : (
                filteredMistakes.map((m) => {
                  const topic = topicMap.get(m.topicId);
                  return (
                    <div
                      key={m.questionId}
                      className="bg-white dark:bg-neutral-900 border border-slate-200/80 dark:border-white/10 rounded-2xl p-4 sm:p-5 space-y-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-neutral-400 tabular-nums">
                        <span>
                          {SUBJECT_MAP[m.subject].name} · {topic?.name || m.topicId} · 累计错{' '}
                          {m.wrongCount} 次
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => jumpToTopic(m.topicId, 'practice')}
                            className="text-xs font-bold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                          >
                            重练该知识点 →
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              updateProgress((prev) => ({
                                ...prev,
                                mistakes: prev.mistakes.filter((x) => x.questionId !== m.questionId),
                              }))
                            }
                            className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer"
                          >
                            移出错题本
                          </button>
                        </div>
                      </div>
                      <p className="text-sm font-semibold text-slate-900 dark:text-white leading-relaxed">
                        {m.prompt}
                      </p>
                      <div className="flex flex-wrap gap-4 text-xs">
                        <span className="text-rose-600 dark:text-rose-400 font-semibold">
                          你的作答：{m.userAnswer}
                        </span>
                        <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                          正确答案：{m.correctAnswer}
                        </span>
                      </div>
                      {m.explanation && (
                        <p className="text-xs text-slate-600 dark:text-neutral-300 leading-relaxed pt-1 border-t border-slate-100 dark:border-white/[0.06]">
                          解析：{m.explanation}
                        </p>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* ======================== TAB 4: ENGLISH 30-DAY & STANDARDS ======================== */}
        {studioTab === 'english_standards' && (
          <div className="flex-1 min-h-0 overflow-y-auto space-y-4 pb-6">
            {/* 30-Day English Daily Sentence Studio */}
            <section className="bg-white dark:bg-neutral-900 border border-slate-200/80 dark:border-white/10 rounded-2xl p-4 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
                    每日英语一句 · 30 天结构化精读（全离线）
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-neutral-400">
                    内置 cn-math-taxonomy 官方 30 天地道句型训练，点击喇叭可离线朗读。
                  </p>
                </div>
                {currentEnglishLesson && (
                  <button
                    type="button"
                    onClick={() => speakEnglishText(currentEnglishLesson.sentence)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-600 text-white text-xs font-bold cursor-pointer"
                  >
                    <Volume2 className="w-3.5 h-3.5" />
                    <span>朗读例句</span>
                  </button>
                )}
              </div>

              {/* Day 1-30 Selector */}
              <div className="flex flex-wrap gap-1.5">
                {coreData.englishDays.map((d) => (
                  <button
                    key={d.day}
                    type="button"
                    onClick={() => setActiveEnglishDay(d.day)}
                    className={`w-8 h-8 rounded-lg text-xs font-bold tabular-nums cursor-pointer transition-colors ${
                      activeEnglishDay === d.day
                        ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                        : 'bg-slate-100 dark:bg-white/[0.06] text-slate-600 dark:text-neutral-300 hover:bg-slate-200 dark:hover:bg-white/10'
                    }`}
                  >
                    {d.day}
                  </button>
                ))}
              </div>

              {currentEnglishLesson && (
                <div className="p-4 sm:p-5 rounded-xl bg-slate-50 dark:bg-white/[0.04] border border-slate-200/80 dark:border-white/10 space-y-4">
                  <div className="space-y-1">
                    <div className="text-[11px] font-bold text-blue-600 dark:text-blue-400 tabular-nums">
                      DAY {currentEnglishLesson.day}
                    </div>
                    <p className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white leading-snug select-text">
                      {currentEnglishLesson.sentence}
                    </p>
                    <p className="text-sm text-slate-600 dark:text-neutral-300">
                      {currentEnglishLesson.translation}
                    </p>
                  </div>

                  {currentEnglishLesson.words?.length > 0 && (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {currentEnglishLesson.words.map((w, i) => (
                        <button
                          key={i}
                          type="button"
                          onClick={() => speakEnglishText(w.en, 0.85)}
                          className="p-2.5 rounded-lg bg-white dark:bg-neutral-900 border border-slate-200/80 dark:border-white/10 text-left hover:border-blue-400 cursor-pointer"
                        >
                          <div className="text-xs font-bold text-slate-900 dark:text-white">
                            {w.en}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-neutral-400">
                            {w.zh}
                          </div>
                        </button>
                      ))}
                    </div>
                  )}

                  {currentEnglishLesson.tip && (
                    <div className="text-xs text-slate-700 dark:text-neutral-300 leading-relaxed">
                      <span className="font-bold text-amber-700 dark:text-amber-400">用法点拨：</span>
                      {currentEnglishLesson.tip}
                    </div>
                  )}

                  {currentEnglishLesson.variants && currentEnglishLesson.variants.length > 0 && (
                    <div className="pt-2 border-t border-slate-200/70 dark:border-white/10 space-y-1.5">
                      <div className="text-xs font-bold text-slate-600 dark:text-neutral-300">
                        句型替换拓展
                      </div>
                      {currentEnglishLesson.variants.map((v, i) => (
                        <div key={i} className="text-xs text-slate-700 dark:text-neutral-200">
                          <span className="font-semibold">{v.en}</span>
                          <span className="text-slate-400 mx-1.5">·</span>
                          <span className="text-slate-500 dark:text-neutral-400">{v.zh}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* Curriculum Standards + Regional Textbook Edition Mappings */}
            <section className="bg-white dark:bg-neutral-900 border border-slate-200/80 dark:border-white/10 rounded-2xl p-4 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
                    国家课程标准原文库（{coreData.allStandards.length} 条）与地方教材映射
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-neutral-400">
                    检索义务教育（2022年版）与普通高中课程标准条款，并支持查阅沪教（195落点）/苏教/鲁教五四制/译林等地方教材目录。
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowTextbookMappings((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-white/15 text-xs font-bold cursor-pointer"
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span>{showTextbookMappings ? '收起地方教材映射' : '查看地方教材映射'}</span>
                </button>
              </div>

              {showTextbookMappings && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {textbookMappings.map((tm) => (
                    <div
                      key={tm.id}
                      className="p-3.5 rounded-xl bg-slate-50 dark:bg-white/[0.04] border border-slate-200/70 dark:border-white/10 space-y-2"
                    >
                      <div>
                        <div className="text-xs font-bold text-slate-900 dark:text-white">
                          {tm.label}
                        </div>
                        <div className="text-[11px] text-slate-500 tabular-nums mt-0.5">
                          状态：{tm.status} · 已内置落点条目 {tm.entriesCount}
                        </div>
                      </div>
                      {tm.previewEntries.length > 0 && (
                        <div className="space-y-1 pt-1.5 border-t border-slate-200/60 dark:border-white/[0.06]">
                          {tm.previewEntries.slice(0, 3).map((pe, idx) => (
                            <div key={idx} className="text-[11px] text-slate-600 dark:text-neutral-300 truncate">
                              <span className="font-semibold text-slate-800 dark:text-neutral-100">
                                {pe.grade ? `${pe.grade}年级` : ''}
                                {pe.term ? `(${pe.term}) ` : ' '}
                                {pe.unit}：
                              </span>
                              <span>{pe.topicNames.join('、')}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={stdSearch}
                  onChange={(e) => setStdSearch(e.target.value)}
                  placeholder="检索课标编码、学科、学段或关键词（如 函数、古诗词、牛顿定律）..."
                  className="w-full pl-9 pr-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-white/[0.04] border border-slate-200 dark:border-white/10 focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="divide-y divide-slate-100 dark:divide-white/[0.06] max-h-[380px] overflow-y-auto">
                {filteredStandards.map((s) => (
                  <div key={s.id} className="py-3 space-y-1">
                    <div className="text-[11px] font-semibold text-slate-500 dark:text-neutral-400 tabular-nums">
                      {s.id} · {s.subject || '课标'} · {s.domain || s.section || ''}
                      {s.page_or_ref ? ` · ${s.page_or_ref}` : ''}
                    </div>
                    <p className="text-xs sm:text-[13px] text-slate-800 dark:text-neutral-200 leading-relaxed select-text">
                      {s.text}
                    </p>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}
      </div>
    </div>
  );
};
