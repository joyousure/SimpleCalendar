import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  Newspaper,
  RefreshCw,
  Search,
  Bookmark,
  Copy,
  Check,
  DownloadCloud,
  ExternalLink,
  ChevronLeft,
  ChevronRight,
  HardDrive,
  PanelLeftClose,
  PanelLeftOpen,
  Maximize2,
  Minimize2,
  SlidersHorizontal,
  Link2,
} from 'lucide-react';
import {
  OpinionArticle,
  OpinionSourceId,
  OPINION_SOURCES,
  OPINION_SOURCE_MAP,
  OFFLINE_ARCHIVED_OPINIONS,
  OpinionsLiveCachePack,
} from '../data/opinionsArchivePack';
import {
  syncAndLoadOpinionsArchiveIdb,
  loadOpinionsLiveCacheIdb,
  loadOpinionsFullTextsMapIdb,
  harvestLiveOpinionsIdb,
  fetchAndCacheOpinionFullTextIdb,
  extractCleanArticleByUrlIdb,
  loadOpinionsUserStateIdb,
  saveOpinionsUserStateIdb,
  getOfflineStorageReport,
  OfflineStorageReport,
} from '../utils/offlineDb';

interface OpinionsHubPanelProps {
  closeButton: React.ReactNode;
  onToast: (msg: string) => void;
}

type TierFilter = 'all' | 'offline_archive' | 'live_cache' | 'bookmarks';
type YearFilter = 'all' | '2026' | '2025';
type ReaderFontSize = 16 | 18 | 20 | 22;
type ReaderMeasure = 'standard' | 'wide';
type ReaderPaperTone = 'default' | 'sepia' | 'sage';

interface ReaderPrefs {
  fontSize: ReaderFontSize;
  measure: ReaderMeasure;
  paperTone: ReaderPaperTone;
  indentParagraphs: boolean;
}

const READER_PREFS_KEY = 'opinions_reader_prefs_v2';

function loadReaderPrefs(): ReaderPrefs {
  try {
    const raw = localStorage.getItem(READER_PREFS_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<ReaderPrefs>;
      return {
        fontSize: p.fontSize === 16 || p.fontSize === 18 || p.fontSize === 20 || p.fontSize === 22 ? p.fontSize : 18,
        measure: p.measure === 'wide' ? 'wide' : 'standard',
        paperTone: p.paperTone === 'sepia' || p.paperTone === 'sage' ? p.paperTone : 'default',
        indentParagraphs: Boolean(p.indentParagraphs),
      };
    }
  } catch {}
  return { fontSize: 18, measure: 'standard', paperTone: 'default', indentParagraphs: false };
}

function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function isSafeHttpsUrl(raw?: string): boolean {
  if (!raw) return false;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:';
  } catch {
    return false;
  }
}

export const OpinionsHubPanel: React.FC<OpinionsHubPanelProps> = ({
  closeButton,
  onToast,
}) => {
  const [archivedArticles, setArchivedArticles] = useState<OpinionArticle[]>(OFFLINE_ARCHIVED_OPINIONS);
  const [livePack, setLivePack] = useState<OpinionsLiveCachePack | null>(null);
  const [fullTextsMap, setFullTextsMap] = useState<
    Record<string, { paragraphs: string[]; cachedAt: number }>
  >({});
  const [storageReport, setStorageReport] = useState<OfflineStorageReport | null>(null);

  const [selectedSource, setSelectedSource] = useState<'all' | OpinionSourceId>('all');
  const [tierFilter, setTierFilter] = useState<TierFilter>('all');
  const [yearFilter, setYearFilter] = useState<YearFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedArticleId, setSelectedArticleId] = useState<string>(
    OFFLINE_ARCHIVED_OPINIONS[0]?.id || ''
  );
  const [mobilePane, setMobilePane] = useState<'list' | 'reader'>('list');

  // Tablet & Desktop Dedicated Reading Layout Controls
  const [isCatalogCollapsed, setIsCatalogCollapsed] = useState(false);
  const [isZenReading, setIsZenReading] = useState(false);
  const [showTypographyPopover, setShowTypographyPopover] = useState(false);
  const [readerPrefs, setReaderPrefs] = useState<ReaderPrefs>(() => loadReaderPrefs());
  const [readProgressPct, setReadProgressPct] = useState(0);

  const [bookmarkedIds, setBookmarkedIds] = useState<string[]>([]);
  const [readIds, setReadIds] = useState<string[]>([]);
  const [isSyncingLive, setIsSyncingLive] = useState(false);
  const [isFetchingArticle, setIsFetchingArticle] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showChannelBoard, setShowChannelBoard] = useState(false);
  const [showUrlExtractor, setShowUrlExtractor] = useState(false);
  const [extractUrlInput, setExtractUrlInput] = useState('');
  const [isExtractingCustomUrl, setIsExtractingCustomUrl] = useState(false);

  const hydratedRef = useRef(false);
  const readerScrollRef = useRef<HTMLDivElement | null>(null);
  const autoFetchedIdsRef = useRef<Set<string>>(new Set());

  // Persist reading typography preferences
  useEffect(() => {
    try {
      localStorage.setItem(READER_PREFS_KEY, JSON.stringify(readerPrefs));
    } catch {}
  }, [readerPrefs]);

  // Hydrate archived corpus, live cache, fulltexts & user state from IndexedDB
  useEffect(() => {
    let active = true;
    (async () => {
      const [arch, live, ftMap, userState, report] = await Promise.all([
        syncAndLoadOpinionsArchiveIdb(),
        loadOpinionsLiveCacheIdb(),
        loadOpinionsFullTextsMapIdb(),
        loadOpinionsUserStateIdb(),
        getOfflineStorageReport(),
      ]);
      if (!active) return;
      if (arch?.articles?.length) setArchivedArticles(arch.articles);
      if (live) setLivePack(live);
      if (ftMap) setFullTextsMap(ftMap);
      if (report) setStorageReport(report);
      if (userState) {
        setBookmarkedIds(userState.bookmarkedIds || []);
        setReadIds(userState.readIds || []);
        setSelectedSource(userState.selectedSource || 'all');
        setTierFilter(userState.tierFilter || 'all');
        setYearFilter(userState.yearFilter || 'all');
        if (userState.selectedArticleId) {
          setSelectedArticleId(userState.selectedArticleId);
        }
      }
      hydratedRef.current = true;

      // Silent background refresh of live feed (2026.11+) when network is reachable
      const res = await harvestLiveOpinionsIdb(false);
      if (!active) return;
      if (res.archivePack?.articles?.length) setArchivedArticles(res.archivePack.articles);
      if (res.livePack) setLivePack(res.livePack);
      const updatedReport = await getOfflineStorageReport();
      if (active && updatedReport) setStorageReport(updatedReport);
    })();
    return () => {
      active = false;
    };
  }, []);

  // Persist user reading state & bookmarks cleanly in IndexedDB
  useEffect(() => {
    if (!hydratedRef.current) return;
    const timer = window.setTimeout(() => {
      void saveOpinionsUserStateIdb({
        bookmarkedIds,
        readIds,
        selectedSource,
        tierFilter,
        yearFilter,
        selectedArticleId: selectedArticleId || null,
      });
    }, 240);
    return () => window.clearTimeout(timer);
  }, [bookmarkedIds, readIds, selectedSource, tierFilter, yearFilter, selectedArticleId]);

  const allArticles = useMemo(() => {
    const map = new Map<string, OpinionArticle>();
    archivedArticles.forEach((a) => map.set(a.id, { ...a, tier: 'offline_archive' }));
    (livePack?.articles || []).forEach((a) => {
      const prev = map.get(a.id);
      map.set(a.id, {
        ...prev,
        ...a,
        paragraphs:
          a.paragraphs && a.paragraphs.length > 0
            ? a.paragraphs
            : prev?.paragraphs || [],
      });
    });
    // Merge any cached full-texts from IndexedDB
    Array.from(map.values()).forEach((art) => {
      const cachedFt = fullTextsMap[art.id];
      if (cachedFt && cachedFt.paragraphs.length > art.paragraphs.length) {
        map.set(art.id, { ...art, paragraphs: cachedFt.paragraphs });
      }
    });
    return Array.from(map.values()).sort((a, b) =>
      b.publishedAt.localeCompare(a.publishedAt)
    );
  }, [archivedArticles, livePack, fullTextsMap]);

  const counts = useMemo(() => {
    let archived = 0;
    let live = 0;
    allArticles.forEach((a) => {
      if (a.tier === 'offline_archive') archived += 1;
      else live += 1;
    });
    return {
      total: allArticles.length,
      archived,
      live,
      bookmarks: bookmarkedIds.length,
    };
  }, [allArticles, bookmarkedIds.length]);

  const filteredArticles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allArticles.filter((art) => {
      if (selectedSource !== 'all' && art.sourceId !== selectedSource) return false;
      if (tierFilter === 'offline_archive' && art.tier !== 'offline_archive') return false;
      if (tierFilter === 'live_cache' && art.tier !== 'live_cache') return false;
      if (tierFilter === 'bookmarks' && !bookmarkedIds.includes(art.id)) return false;
      if (yearFilter !== 'all' && !art.publishedAt.startsWith(yearFilter)) return false;
      if (q) {
        const hay = `${art.title} ${art.sourceName} ${art.column} ${art.summary} ${art.paragraphs.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allArticles, selectedSource, tierFilter, yearFilter, searchQuery, bookmarkedIds]);

  const activeArticleIndex = useMemo(
    () => filteredArticles.findIndex((a) => a.id === selectedArticleId),
    [filteredArticles, selectedArticleId]
  );

  const activeArticle = useMemo(() => {
    return (
      (activeArticleIndex >= 0 ? filteredArticles[activeArticleIndex] : null) ||
      allArticles.find((a) => a.id === selectedArticleId) ||
      filteredArticles[0] ||
      null
    );
  }, [filteredArticles, activeArticleIndex, allArticles, selectedArticleId]);

  // Reset scroll & automatically fetch full original article text when opening a live article without full body
  useEffect(() => {
    if (readerScrollRef.current) {
      readerScrollRef.current.scrollTop = 0;
    }
    setReadProgressPct(0);

    if (!activeArticle) return;
    const hasShortOrEmptyBody = activeArticle.paragraphs.length < 4;
    const alreadyTried = autoFetchedIdsRef.current.has(activeArticle.id);
    if (
      hasShortOrEmptyBody &&
      !alreadyTried &&
      isSafeHttpsUrl(activeArticle.sourceUrl) &&
      activeArticle.tier === 'live_cache'
    ) {
      autoFetchedIdsRef.current.add(activeArticle.id);
      let cancelled = false;
      setIsFetchingArticle(true);
      fetchAndCacheOpinionFullTextIdb(activeArticle)
        .then(async (res) => {
          if (cancelled) return;
          setFullTextsMap(res.fullTextMap);
          const report = await getOfflineStorageReport();
          if (!cancelled && report) setStorageReport(report);
        })
        .finally(() => {
          if (!cancelled) setIsFetchingArticle(false);
        });
      return () => {
        cancelled = true;
      };
    }
  }, [activeArticle?.id]);

  const handleSelectArticle = useCallback((art: OpinionArticle) => {
    setSelectedArticleId(art.id);
    setMobilePane('reader');
    setReadIds((prev) => (prev.includes(art.id) ? prev : [...prev, art.id]));
  }, []);

  const handleToggleBookmark = useCallback((id: string) => {
    setBookmarkedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }, []);

  const handleManualSyncLive = async () => {
    setIsSyncingLive(true);
    try {
      const res = await harvestLiveOpinionsIdb(true);
      if (res.archivePack?.articles?.length) setArchivedArticles(res.archivePack.articles);
      if (res.livePack) setLivePack(res.livePack);
      const report = await getOfflineStorageReport();
      if (report) setStorageReport(report);
      if (res.ok) {
        onToast(
          `已从 9 大权威信源同步最新评论（新增/更新实时缓存 ${res.livePack?.articles?.length || 0} 篇）`
        );
      } else {
        onToast('当前处于离线或网络受限状态，已自动加载本地 IndexedDB 存档与缓存');
      }
    } finally {
      setIsSyncingLive(false);
    }
  };

  const handleFetchArticleFullText = async (art: OpinionArticle) => {
    setIsFetchingArticle(true);
    try {
      const res = await fetchAndCacheOpinionFullTextIdb(art);
      setFullTextsMap(res.fullTextMap);
      const report = await getOfflineStorageReport();
      if (report) setStorageReport(report);
      if (res.ok) {
        onToast(`已采集完整原文（${res.paragraphs.length} 段）并存入 IndexedDB 离线库`);
      } else {
        onToast('暂无法抓取远程正文（可能受目标站付费墙或离线限制），可点击底部原文链接前往阅读');
      }
    } finally {
      setIsFetchingArticle(false);
    }
  };

  const handleExtractCustomUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    const target = extractUrlInput.trim();
    if (!target) return;
    setIsExtractingCustomUrl(true);
    try {
      const res = await extractCleanArticleByUrlIdb(target);
      if (res.ok && res.article) {
        const [updatedLive, updatedFt, report] = await Promise.all([
          loadOpinionsLiveCacheIdb(),
          loadOpinionsFullTextsMapIdb(),
          getOfflineStorageReport(),
        ]);
        if (updatedLive) setLivePack(updatedLive);
        setFullTextsMap(updatedFt);
        if (report) setStorageReport(report);
        setSelectedArticleId(res.article.id);
        setMobilePane('reader');
        setShowUrlExtractor(false);
        setExtractUrlInput('');
        onToast(`已净化并归档《${res.article.title}》`);
      } else {
        onToast(res.error || '正文提取失败，请检查网址');
      }
    } finally {
      setIsExtractingCustomUrl(false);
    }
  };

  const handleCopyArticle = async (art: OpinionArticle) => {
    const cleanBody = art.paragraphs.map((p) => p.replace(/^##\s*/, '')).join('\n\n');
    const content = [
      art.title,
      `${art.sourceName} · ${art.column} · ${art.author} · ${art.publishedAt}（${art.issueLabel}）`,
      '',
      cleanBody || art.summary,
      '',
      '— 导读摘要与核心评论要点 —',
      art.summary,
      ...(art.keyTakeaways?.map((k, i) => `${i + 1}. ${k}`) || []),
    ].join('\n');
    try {
      await navigator.clipboard.writeText(content);
      setCopiedId(art.id);
      window.setTimeout(() => setCopiedId((prev) => (prev === art.id ? null : prev)), 2000);
      onToast('完整原文与评论要点已复制');
    } catch {
      onToast('复制失败，请直接在正文区长按拖选文本复制');
    }
  };

  const handleReaderScroll = () => {
    const el = readerScrollRef.current;
    if (!el) return;
    const maxScroll = el.scrollHeight - el.clientHeight;
    if (maxScroll <= 10) {
      setReadProgressPct(0);
      return;
    }
    setReadProgressPct(Math.min(100, Math.max(0, Math.round((el.scrollTop / maxScroll) * 100))));
  };

  const toggleZenReading = () => {
    const next = !isZenReading;
    setIsZenReading(next);
    setIsCatalogCollapsed(next);
  };

  const activeSourceMeta = activeArticle ? OPINION_SOURCE_MAP[activeArticle.sourceId] : null;
  const cachedArticleTextCount = Object.keys(fullTextsMap).length;
  const liveSyncedAtLabel = livePack?.syncedAt
    ? new Date(livePack.syncedAt).toLocaleString('zh-CN', {
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      })
    : '离线待机';

  // Compute word count & reading time for the active article
  const activeArticleMetrics = useMemo(() => {
    if (!activeArticle) return { charCount: 0, readMinutes: 1 };
    const text =
      activeArticle.paragraphs.length > 0
        ? activeArticle.paragraphs.join('')
        : activeArticle.summary;
    const charCount = text.replace(/\s+/g, '').length;
    const readMinutes = Math.max(1, Math.round(charCount / 420));
    return { charCount, readMinutes };
  }, [activeArticle]);

  const prevArticle =
    activeArticleIndex > 0 ? filteredArticles[activeArticleIndex - 1] : null;
  const nextArticle =
    activeArticleIndex >= 0 && activeArticleIndex + 1 < filteredArticles.length
      ? filteredArticles[activeArticleIndex + 1]
      : null;

  const paperThemeClass =
    readerPrefs.paperTone === 'sepia'
      ? 'bg-[#F5EFE2] dark:bg-[#191612]'
      : readerPrefs.paperTone === 'sage'
      ? 'bg-[#EEF3EC] dark:bg-[#111713]'
      : 'bg-[#FBF9F5] dark:bg-neutral-950/80';

  const measureClass =
    readerPrefs.measure === 'wide' ? 'max-w-[78ch]' : 'max-w-[66ch]';

  const hideSidebarDesktop = isCatalogCollapsed || isZenReading;

  return (
    <div className="h-full flex flex-col overflow-hidden gap-2.5 select-text">
      {/* Top Header Bar */}
      {!isZenReading && (
        <div className="flex items-center justify-between gap-2 border-b border-stone-200/80 dark:border-white/10 pb-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <h2 className="text-base sm:text-lg font-bold tracking-tight text-stone-900 dark:text-stone-50 flex items-center gap-2 whitespace-nowrap shrink-0">
              <Newspaper className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0" />
              <span>观点荟萃</span>
            </h2>
            <span className="hidden lg:inline text-xs text-stone-500 dark:text-stone-400 truncate">
              9 大权威思想评论 · 原文沉浸阅读 · IndexedDB 全文离线
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowUrlExtractor((v) => !v)}
              className={`hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                showUrlExtractor
                  ? 'border-stone-900 dark:border-stone-100 bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900'
                  : 'border-stone-200 dark:border-white/12 text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-white/10'
              }`}
            >
              <Link2 className="w-3.5 h-3.5" />
              <span>链接采编</span>
            </button>

            <button
              type="button"
              onClick={() => setShowChannelBoard((v) => !v)}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-stone-200 dark:border-white/12 text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-white/10 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <HardDrive className="w-3.5 h-3.5" />
              <span className="tabular-nums">
                离线库 {formatBytesCompact(storageReport?.totalIdbBytes || 0)}
              </span>
            </button>

            <button
              type="button"
              onClick={handleManualSyncLive}
              disabled={isSyncingLive}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 hover:bg-stone-800 dark:hover:bg-white transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncingLive ? 'animate-spin' : ''}`} />
              <span>{isSyncingLive ? '采集中...' : '更新最新评论'}</span>
            </button>

            {closeButton}
          </div>
        </div>
      )}

      {showUrlExtractor && !isZenReading && (
        <form
          onSubmit={handleExtractCustomUrl}
          className="shrink-0 flex flex-wrap items-center gap-2 rounded-xl border border-stone-200 dark:border-white/12 bg-stone-50/90 dark:bg-neutral-900/80 p-2.5 text-xs"
        >
          <input
            type="url"
            required
            value={extractUrlInput}
            onChange={(e) => setExtractUrlInput(e.target.value)}
            placeholder="粘贴新闻或评论文章网址 (https://...)，自动剔除导航/广告/脚本噪音并存入本地库"
            className="flex-1 min-w-[220px] px-3 py-1.5 rounded-lg bg-white dark:bg-neutral-800 border border-stone-200 dark:border-white/12 text-stone-900 dark:text-stone-100 focus:outline-none focus:border-stone-500"
          />
          <button
            type="submit"
            disabled={isExtractingCustomUrl}
            className="px-3.5 py-1.5 rounded-lg bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 font-semibold hover:bg-stone-800 dark:hover:bg-white transition-colors cursor-pointer disabled:opacity-60"
          >
            {isExtractingCustomUrl ? '净化提取中...' : '提取纯净正文'}
          </button>
        </form>
      )}

      {/* Expandable IndexedDB & 9-Source Telemetry Drawer */}
      {showChannelBoard && !isZenReading && (
        <div className="shrink-0 rounded-xl border border-stone-200 dark:border-white/12 bg-stone-50/90 dark:bg-neutral-900/80 p-3 text-xs space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-stone-600 dark:text-stone-300">
            <div className="flex flex-wrap items-center gap-2 tabular-nums">
              <span>总收录 {counts.total} 篇</span>
              <span aria-hidden="true">·</span>
              <span>2025–2026.10 离线存档 {counts.archived} 篇</span>
              <span aria-hidden="true">·</span>
              <span>2026.11+ 实时缓存 {counts.live} 篇</span>
              <span aria-hidden="true">·</span>
              <span>已缓全文 {cachedArticleTextCount} 篇</span>
              <span aria-hidden="true">·</span>
              <span>
                持久化配额：{storageReport?.persisted ? '已受保护' : '标准配额'}
              </span>
            </div>
            <span className="text-stone-500 dark:text-stone-400 tabular-nums">
              最近更新：{liveSyncedAtLabel}
            </span>
          </div>
          {livePack?.channelStatuses && livePack.channelStatuses.length > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-x-4 gap-y-1 pt-1.5 border-t border-stone-200/80 dark:border-white/10">
              {livePack.channelStatuses.map((ch) => (
                <div
                  key={ch.sourceId}
                  className="flex items-center justify-between gap-2 text-[11px] text-stone-600 dark:text-stone-300 truncate"
                >
                  <span className="truncate">{ch.sourceName}</span>
                  <span className="tabular-nums text-stone-500 dark:text-stone-400 shrink-0">
                    {ch.ok ? `已通 · ${ch.fetchedCount}条` : '离线存档中'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Compact Filter & 9-Source Navigation Toolbar (Hidden in Zen Reading Mode) */}
      {!isZenReading && (
        <div className="flex flex-col gap-1.5 shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {/* Archive Tier Filter Segmented Control */}
            <div className="flex items-center gap-1 p-1 bg-stone-100/90 dark:bg-white/[0.06] rounded-lg overflow-x-auto max-w-full">
              {(
                [
                  { id: 'all', label: `全部 (${counts.total})` },
                  { id: 'offline_archive', label: `离线存档 (${counts.archived})` },
                  { id: 'live_cache', label: `实时缓存 (${counts.live})` },
                  { id: 'bookmarks', label: `收藏 (${counts.bookmarks})` },
                ] as Array<{ id: TierFilter; label: string }>
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTierFilter(item.id)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 tabular-nums cursor-pointer ${
                    tierFilter === item.id
                      ? 'bg-white dark:bg-neutral-800 text-stone-900 dark:text-stone-50 shadow-xs'
                      : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            {/* Search & Year Selector */}
            <div className="flex items-center gap-2 flex-1 sm:flex-initial min-w-[210px]">
              <div className="relative flex-1 sm:w-52">
                <Search className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="检索标题、媒体、正文..."
                  className="w-full pl-8 pr-2.5 py-1.5 text-xs rounded-lg bg-stone-100/90 dark:bg-white/[0.06] border border-stone-200/80 dark:border-white/10 text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none focus:border-stone-400 dark:focus:border-white/30"
                />
              </div>

              <div className="flex items-center gap-1 p-0.5 bg-stone-100/90 dark:bg-white/[0.06] rounded-lg shrink-0">
                {(['all', '2026', '2025'] as YearFilter[]).map((yr) => (
                  <button
                    key={yr}
                    type="button"
                    onClick={() => setYearFilter(yr)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap shrink-0 tabular-nums cursor-pointer ${
                      yearFilter === yr
                        ? 'bg-white dark:bg-neutral-800 text-stone-900 dark:text-stone-50 shadow-xs'
                        : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100'
                    }`}
                  >
                    {yr === 'all' ? '全年份' : `${yr}年`}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* 9 Authoritative Sources Horizontal Selector */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
            <button
              type="button"
              onClick={() => setSelectedSource('all')}
              className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                selectedSource === 'all'
                  ? 'bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 border-stone-900 dark:border-stone-100'
                  : 'bg-transparent border-stone-200 dark:border-white/12 text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-white/10'
              }`}
            >
              全部 9 大信源
            </button>
            {OPINION_SOURCES.map((src) => (
              <button
                key={src.id}
                type="button"
                onClick={() => setSelectedSource(src.id)}
                title={`${src.publisher} · ${src.columnLabel}`}
                className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  selectedSource === src.id
                    ? 'bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 border-stone-900 dark:border-stone-100'
                    : 'bg-transparent border-stone-200 dark:border-white/12 text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-white/10'
                }`}
              >
                {src.name}·{src.columnLabel.split('·')[0].trim()}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Main Split Editorial Archive & Reader Workspace (Tablet md: & Desktop Split) */}
      <div className="flex-1 min-h-0 flex gap-3 overflow-hidden">
        {/* Left Catalog Sidebar (Fixed responsive width on tablets md: and large screens, collapsible) */}
        <aside
          className={`min-h-0 flex flex-col border border-stone-200/80 dark:border-white/10 rounded-xl bg-stone-50/80 dark:bg-neutral-900/50 overflow-hidden transition-all ${
            mobilePane === 'reader'
              ? 'hidden'
              : 'flex w-full'
          } ${
            hideSidebarDesktop
              ? 'md:hidden'
              : 'md:flex md:w-[290px] lg:w-[320px] xl:w-[360px] shrink-0'
          }`}
        >
          <div className="px-3.5 py-2 border-b border-stone-200/70 dark:border-white/10 flex items-center justify-between text-xs text-stone-500 dark:text-stone-400 shrink-0 tabular-nums">
            <span>评论目录 · 共 {filteredArticles.length} 篇</span>
            <span>同步：{liveSyncedAtLabel}</span>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-stone-200/70 dark:divide-white/10">
            {filteredArticles.length === 0 ? (
              <div className="p-8 text-center text-xs text-stone-500 dark:text-stone-400">
                当前筛选条件下暂无匹配文章，请切换信源、年份或点击右上角“更新最新评论”。
              </div>
            ) : (
              filteredArticles.map((art, idx) => {
                const isSelected = activeArticle?.id === art.id;
                const isLead = idx === 0 && !searchQuery;
                const isBookmarked = bookmarkedIds.includes(art.id);
                const isRead = readIds.includes(art.id);
                return (
                  <button
                    key={art.id}
                    type="button"
                    onClick={() => handleSelectArticle(art)}
                    className={`w-full text-left px-3.5 py-3 transition-colors cursor-pointer block ${
                      isSelected
                        ? 'bg-white dark:bg-white/[0.10]'
                        : 'hover:bg-white/80 dark:hover:bg-white/[0.04]'
                    }`}
                  >
                    {/* Quiet unboxed metadata line */}
                    <div className="flex items-center justify-between gap-2 text-[11px] text-stone-500 dark:text-stone-400 mb-1 tabular-nums">
                      <div className="flex items-center gap-1.5 min-w-0 truncate">
                        <span className="font-semibold text-stone-700 dark:text-stone-200 shrink-0">
                          {art.sourceName}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="truncate">{art.column}</span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span>{art.publishedAt}</span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={
                            art.tier === 'offline_archive'
                              ? 'text-stone-600 dark:text-stone-300'
                              : 'text-amber-700 dark:text-amber-400'
                          }
                        >
                          {art.tier === 'offline_archive' ? '存档' : '实时'}
                        </span>
                      </div>
                    </div>

                    <h3
                      className={`font-serif tracking-tight text-stone-900 dark:text-stone-50 leading-snug mb-1 ${
                        isLead ? 'text-[15px] font-bold' : 'text-[13.5px] font-semibold'
                      } ${isRead && !isSelected ? 'opacity-75' : ''}`}
                    >
                      {art.title}
                    </h3>

                    <p className="text-xs text-stone-600 dark:text-stone-400 line-clamp-2 leading-relaxed">
                      {art.summary}
                    </p>

                    {isBookmarked && (
                      <div className="mt-1.5 text-[11px] text-amber-700 dark:text-amber-400 flex items-center gap-1">
                        <Bookmark className="w-3 h-3 fill-current" />
                        <span>已收藏</span>
                      </div>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* Right Dedicated Reading Canvas (Full-height spacious reader for Tablets & Large Screens) */}
        <section
          className={`flex-1 min-w-0 min-h-0 flex flex-col border border-stone-200/80 dark:border-white/10 rounded-xl overflow-hidden relative transition-colors ${paperThemeClass} ${
            mobilePane === 'list' ? 'hidden md:flex' : 'flex'
          }`}
        >
          {!activeArticle ? (
            <div className="flex-1 flex items-center justify-center p-8 text-xs text-stone-500 dark:text-stone-400">
              从左侧目录选择一篇评论文章以展开全文阅读。
            </div>
          ) : (
            <>
              {/* Reader Action & Typography Toolbar */}
              <div className="px-3 sm:px-5 py-2 border-b border-stone-200/80 dark:border-white/10 flex items-center justify-between gap-2 shrink-0 bg-white/55 dark:bg-black/25 backdrop-blur-md">
                <div className="flex items-center gap-2 min-w-0">
                  {/* Mobile Back to Catalog */}
                  <button
                    type="button"
                    onClick={() => setMobilePane('list')}
                    className="md:hidden inline-flex items-center gap-1 text-xs font-semibold text-stone-800 dark:text-stone-200 hover:underline shrink-0 cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" />
                    <span>目录</span>
                  </button>

                  {/* Tablet / Desktop Catalog Collapse Toggle */}
                  {!isZenReading && (
                    <button
                      type="button"
                      onClick={() => setIsCatalogCollapsed((v) => !v)}
                      title={isCatalogCollapsed ? '展开文章目录' : '收起目录以获得更宽阅读视野'}
                      className="hidden md:inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-lg border border-stone-200/90 dark:border-white/12 text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-white/10 shrink-0 cursor-pointer"
                    >
                      {isCatalogCollapsed ? (
                        <PanelLeftOpen className="w-3.5 h-3.5" />
                      ) : (
                        <PanelLeftClose className="w-3.5 h-3.5" />
                      )}
                      <span className="hidden xl:inline">
                        {isCatalogCollapsed ? '展开目录' : '收起目录'}
                      </span>
                    </button>
                  )}

                  <span className="text-xs text-stone-500 dark:text-stone-400 truncate tabular-nums">
                    {activeSourceMeta?.publisher || activeArticle.sourceName} · {activeArticle.issueLabel}
                  </span>
                </div>

                <div className="flex items-center gap-1.5 shrink-0 relative">
                  {/* Reader Typography Settings Popover Toggle */}
                  <button
                    type="button"
                    onClick={() => setShowTypographyPopover((v) => !v)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      showTypographyPopover
                        ? 'border-stone-900 dark:border-stone-200 bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900'
                        : 'border-stone-200 dark:border-white/15 text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-white/10'
                    }`}
                    title="排版与阅读设置"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">阅读排版</span>
                  </button>

                  {/* Tablet & Desktop Zen Reading Mode Toggle */}
                  <button
                    type="button"
                    onClick={toggleZenReading}
                    title={isZenReading ? '退出专注阅读' : '全屏专注阅读'}
                    className={`hidden md:inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      isZenReading
                        ? 'border-amber-700 bg-amber-700 text-white'
                        : 'border-stone-200 dark:border-white/15 text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-white/10'
                    }`}
                  >
                    {isZenReading ? (
                      <Minimize2 className="w-3.5 h-3.5" />
                    ) : (
                      <Maximize2 className="w-3.5 h-3.5" />
                    )}
                    <span>{isZenReading ? '退出全屏' : '沉浸阅读'}</span>
                  </button>

                  {isSafeHttpsUrl(activeArticle.sourceUrl) && (
                    <button
                      type="button"
                      onClick={() => handleFetchArticleFullText(activeArticle)}
                      disabled={isFetchingArticle}
                      title="在线同步完整正文并存入本地离线库"
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-lg border border-stone-200 dark:border-white/15 text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-white/10 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
                    >
                      <DownloadCloud className="w-3.5 h-3.5" />
                      <span className="hidden lg:inline">
                        {isFetchingArticle ? '加载原文中...' : '刷新原文缓存'}
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => handleToggleBookmark(activeArticle.id)}
                    aria-label="收藏文章"
                    className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      bookmarkedIds.includes(activeArticle.id)
                        ? 'border-amber-600/40 bg-amber-500/10 text-amber-800 dark:text-amber-300'
                        : 'border-stone-200 dark:border-white/15 text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-white/10'
                    }`}
                  >
                    <Bookmark
                      className={`w-3.5 h-3.5 ${
                        bookmarkedIds.includes(activeArticle.id) ? 'fill-current' : ''
                      }`}
                    />
                    <span className="hidden sm:inline">
                      {bookmarkedIds.includes(activeArticle.id) ? '已藏' : '收藏'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleCopyArticle(activeArticle)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-lg border border-stone-200 dark:border-white/15 text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-white/10 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {copiedId === activeArticle.id ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span className="hidden sm:inline">
                      {copiedId === activeArticle.id ? '已复制' : '复制'}
                    </span>
                  </button>

                  {isZenReading && closeButton}

                  {/* Typography Popover */}
                  {showTypographyPopover && (
                    <div className="absolute right-0 top-full mt-2 z-30 w-72 rounded-2xl bg-white dark:bg-neutral-900 border border-stone-200 dark:border-white/15 shadow-xl p-4 space-y-3.5 text-xs">
                      <div className="space-y-1.5">
                        <div className="font-bold text-stone-600 dark:text-stone-300">字号大小</div>
                        <div className="grid grid-cols-4 gap-1.5">
                          {([16, 18, 20, 22] as ReaderFontSize[]).map((sz) => (
                            <button
                              key={sz}
                              type="button"
                              onClick={() => setReaderPrefs((p) => ({ ...p, fontSize: sz }))}
                              className={`py-1.5 rounded-lg border font-semibold tabular-nums cursor-pointer ${
                                readerPrefs.fontSize === sz
                                  ? 'bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 border-stone-900'
                                  : 'border-stone-200 dark:border-white/12 text-stone-700 dark:text-stone-300'
                              }`}
                            >
                              {sz}px
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <div className="font-bold text-stone-600 dark:text-stone-300">版心栏宽</div>
                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            onClick={() => setReaderPrefs((p) => ({ ...p, measure: 'standard' }))}
                            className={`py-1.5 rounded-lg border font-semibold cursor-pointer ${
                              readerPrefs.measure === 'standard'
                                ? 'bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 border-stone-900'
                                : 'border-stone-200 dark:border-white/12 text-stone-700 dark:text-stone-300'
                            }`}
                          >
                            经典窄栏 (66字)
                          </button>
                          <button
                            type="button"
                            onClick={() => setReaderPrefs((p) => ({ ...p, measure: 'wide' }))}
                            className={`py-1.5 rounded-lg border font-semibold cursor-pointer ${
                              readerPrefs.measure === 'wide'
                                ? 'bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 border-stone-900'
                                : 'border-stone-200 dark:border-white/12 text-stone-700 dark:text-stone-300'
                            }`}
                          >
                            宽屏舒展 (78字)
                          </button>
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <div className="font-bold text-stone-600 dark:text-stone-300">纸张底色</div>
                        <div className="grid grid-cols-3 gap-1.5">
                          {(
                            [
                              { id: 'default', label: '象牙纸' },
                              { id: 'sepia', label: '暖宣纸' },
                              { id: 'sage', label: '护眼绿' },
                            ] as const
                          ).map((tone) => (
                            <button
                              key={tone.id}
                              type="button"
                              onClick={() => setReaderPrefs((p) => ({ ...p, paperTone: tone.id }))}
                              className={`py-1.5 rounded-lg border font-semibold cursor-pointer ${
                                readerPrefs.paperTone === tone.id
                                  ? 'bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 border-stone-900'
                                  : 'border-stone-200 dark:border-white/12 text-stone-700 dark:text-stone-300'
                              }`}
                            >
                              {tone.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <label className="flex items-center justify-between pt-1 border-t border-stone-200/70 dark:border-white/10 cursor-pointer">
                        <span className="font-semibold text-stone-700 dark:text-stone-300">
                          正文段落首行缩进两字
                        </span>
                        <input
                          type="checkbox"
                          checked={readerPrefs.indentParagraphs}
                          onChange={(e) =>
                            setReaderPrefs((p) => ({ ...p, indentParagraphs: e.target.checked }))
                          }
                          className="accent-stone-900 dark:accent-stone-100 w-4 h-4 cursor-pointer"
                        />
                      </label>
                    </div>
                  )}
                </div>
              </div>

              {/* Thin Scroll Reading Progress Indicator */}
              <div className="h-[2px] w-full bg-stone-200/50 dark:bg-white/[0.06] shrink-0">
                <div
                  className="h-full bg-amber-700 dark:bg-amber-400 transition-[width] duration-150"
                  style={{ width: `${readProgressPct}%` }}
                />
              </div>

              {/* Spacious Broadsheet Full-Text Reading Viewport */}
              <div
                ref={readerScrollRef}
                onScroll={handleReaderScroll}
                onClick={() => {
                  if (showTypographyPopover) setShowTypographyPopover(false);
                }}
                className="flex-1 min-h-0 overflow-y-auto px-5 sm:px-8 md:px-12 lg:px-16 py-6 sm:py-8 md:py-10 select-text"
              >
                <article className={`${measureClass} mx-auto space-y-6`}>
                  {/* 1. Quiet Editorial Header Kicker + Reading Metrics */}
                  <header className="space-y-3 pb-5 border-b border-stone-300/60 dark:border-white/12">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-stone-500 dark:text-stone-400 tabular-nums">
                      <span className="font-bold text-stone-800 dark:text-stone-200">
                        {activeArticle.sourceName}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{activeArticle.column}</span>
                      <span aria-hidden="true">·</span>
                      <span>{activeArticle.author}</span>
                      <span aria-hidden="true">·</span>
                      <span>{activeArticle.publishedAt}</span>
                      <span aria-hidden="true">·</span>
                      <span>约 {activeArticleMetrics.charCount} 字</span>
                      <span aria-hidden="true">·</span>
                      <span>预计阅读 {activeArticleMetrics.readMinutes} 分钟</span>
                    </div>

                    <h1 className="text-2xl sm:text-[26px] md:text-[30px] font-serif font-bold text-stone-950 dark:text-stone-50 leading-[1.32] tracking-tight text-balance">
                      {activeArticle.title}
                    </h1>
                  </header>

                  {/* 2. ORIGINAL FULL-TEXT ARTICLE BODY (ALWAYS FIRST, IMMEDIATELY UNDER TITLE) */}
                  <div
                    style={{ fontSize: `${readerPrefs.fontSize}px` }}
                    className="space-y-5 text-stone-800 dark:text-stone-200 leading-[1.9] tracking-[0.01em] font-normal select-text"
                  >
                    {isFetchingArticle && activeArticle.paragraphs.length < 4 && (
                      <div className="text-xs text-amber-800 dark:text-amber-300 py-2">
                        正在从官方源自动抓取完整原文并缓存至本地离线库...
                      </div>
                    )}

                    {activeArticle.paragraphs.length > 0 ? (
                      activeArticle.paragraphs.map((para, idx) => {
                        if (para.startsWith('## ')) {
                          return (
                            <h2
                              key={idx}
                              className="text-[1.08em] sm:text-[1.14em] font-serif font-bold text-stone-950 dark:text-stone-50 pt-4 pb-0.5 leading-snug"
                            >
                              {para.replace(/^##\s*/, '')}
                            </h2>
                          );
                        }
                        if (para.startsWith('> ')) {
                          return (
                            <blockquote
                              key={idx}
                              className="border-l-2 border-amber-700/60 dark:border-amber-400/60 pl-4 py-1 text-stone-700 dark:text-stone-300 italic bg-black/[0.02] dark:bg-white/[0.03] rounded-r-lg"
                            >
                              {para.replace(/^>\s*/, '')}
                            </blockquote>
                          );
                        }
                        return (
                          <p
                            key={idx}
                            className={readerPrefs.indentParagraphs ? 'indent-[2em]' : undefined}
                          >
                            {para}
                          </p>
                        );
                      })
                    ) : (
                      <div className="space-y-4">
                        <p>{activeArticle.summary}</p>
                        {isSafeHttpsUrl(activeArticle.sourceUrl) && (
                          <p className="text-xs text-stone-500 dark:text-stone-400">
                            提示：当前处于离线状态或目标网页启用了访问限制，暂未拉取到完整远程正文；您可点击上方“刷新原文缓存”或文末“查看原始发布页”阅读完整原文。
                          </p>
                        )}
                      </div>
                    )}
                  </div>

                  {/* 3. POST-ARTICLE EDITORIAL SUMMARY & KEY TAKEAWAYS (STRICTLY BELOW FULL TEXT) */}
                  <aside
                    aria-label="原文末编者导读与核心评论要点"
                    className="mt-10 pt-6 border-t border-stone-300/75 dark:border-white/15 space-y-4"
                  >
                    <div className="flex items-center justify-between text-xs text-stone-500 dark:text-stone-400">
                      <span className="font-bold tracking-wide text-stone-700 dark:text-stone-200">
                        原文阅读完 · 编者总结与评论要点
                      </span>
                      <span className="tabular-nums">
                        {activeArticle.tier === 'offline_archive'
                          ? '2025–2026.10 离线典藏全文'
                          : '2026.11+ 实时抓取归档'}
                      </span>
                    </div>

                    {activeArticle.summary && (
                      <div className="p-4 rounded-xl bg-black/[0.03] dark:bg-white/[0.04] space-y-1.5">
                        <div className="text-xs font-bold text-stone-700 dark:text-stone-300">
                          文章内容导读与评述
                        </div>
                        <p className="text-xs sm:text-[13.5px] text-stone-700 dark:text-stone-300 leading-relaxed">
                          {activeArticle.summary}
                        </p>
                      </div>
                    )}

                    {activeArticle.keyTakeaways && activeArticle.keyTakeaways.length > 0 && (
                      <div className="py-3 border-y border-stone-200/90 dark:border-white/10 space-y-2">
                        <div className="text-xs font-bold text-stone-700 dark:text-stone-300">
                          核心立论与要点梳理
                        </div>
                        <ul className="space-y-1.5 text-xs sm:text-[13.5px] text-stone-700 dark:text-stone-300 leading-relaxed">
                          {activeArticle.keyTakeaways.map((pt, i) => (
                            <li key={i} className="flex items-start gap-2">
                              <span className="tabular-nums text-stone-400 font-semibold shrink-0">
                                0{i + 1}.
                              </span>
                              <span>{pt}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </aside>

                  {/* 4. Provenance & Continuous Prev/Next Article Navigation */}
                  <footer className="pt-4 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-stone-500 dark:text-stone-400">
                      <span>
                        信源归属：{activeSourceMeta?.publisher || activeArticle.sourceName} ·{' '}
                        {activeSourceMeta?.cadence || activeArticle.issueLabel}
                      </span>
                      {isSafeHttpsUrl(activeArticle.sourceUrl) && (
                        <a
                          href={activeArticle.sourceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-stone-800 dark:text-stone-200 hover:underline font-medium"
                        >
                          <span>查看原始发布页</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-stone-200/80 dark:border-white/10">
                      {prevArticle ? (
                        <button
                          type="button"
                          onClick={() => handleSelectArticle(prevArticle)}
                          className="p-3 rounded-xl border border-stone-200/90 dark:border-white/12 hover:bg-black/[0.03] dark:hover:bg-white/[0.05] text-left transition-colors cursor-pointer"
                        >
                          <div className="flex items-center gap-1 text-[11px] text-stone-400 mb-0.5">
                            <ChevronLeft className="w-3.5 h-3.5" />
                            <span>上一篇</span>
                          </div>
                          <div className="text-xs font-serif font-semibold text-stone-800 dark:text-stone-200 truncate">
                            {prevArticle.title}
                          </div>
                        </button>
                      ) : (
                        <div />
                      )}

                      {nextArticle && (
                        <button
                          type="button"
                          onClick={() => handleSelectArticle(nextArticle)}
                          className="p-3 rounded-xl border border-stone-200/90 dark:border-white/12 hover:bg-black/[0.03] dark:hover:bg-white/[0.05] text-right transition-colors cursor-pointer"
                        >
                          <div className="flex items-center justify-end gap-1 text-[11px] text-stone-400 mb-0.5">
                            <span>下一篇</span>
                            <ChevronRight className="w-3.5 h-3.5" />
                          </div>
                          <div className="text-xs font-serif font-semibold text-stone-800 dark:text-stone-200 truncate">
                            {nextArticle.title}
                          </div>
                        </button>
                      )}
                    </div>
                  </footer>
                </article>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
};
