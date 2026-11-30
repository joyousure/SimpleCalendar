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
  HardDrive,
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

  const [bookmarkedIds, setBookmarkedIds] = useState<string[]>([]);
  const [readIds, setReadIds] = useState<string[]>([]);
  const [isSyncingLive, setIsSyncingLive] = useState(false);
  const [isFetchingArticle, setIsFetchingArticle] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showChannelBoard, setShowChannelBoard] = useState(false);

  const hydratedRef = useRef(false);

  // Hydrate archived corpus (2025-2026.10), live cache (2026.11+), fulltexts & user state from IndexedDB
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

  const activeArticle = useMemo(() => {
    return (
      filteredArticles.find((a) => a.id === selectedArticleId) ||
      allArticles.find((a) => a.id === selectedArticleId) ||
      filteredArticles[0] ||
      null
    );
  }, [filteredArticles, allArticles, selectedArticleId]);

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
        onToast(`已采集全文（${res.paragraphs.length} 段）并存入 IndexedDB 离线库`);
      } else {
        onToast('暂无法抓取远程正文（可能受目标站付费墙或离线限制），保留本地摘要供阅读');
      }
    } finally {
      setIsFetchingArticle(false);
    }
  };

  const handleCopyDigest = async (art: OpinionArticle) => {
    const content = [
      `【${art.sourceName} · ${art.column}】${art.title}`,
      `发布时间：${art.publishedAt}（${art.issueLabel}）`,
      art.summary,
      ...(art.paragraphs.length > 0 ? ['', ...art.paragraphs] : []),
    ].join('\n');
    try {
      await navigator.clipboard.writeText(content);
      setCopiedId(art.id);
      window.setTimeout(() => setCopiedId((prev) => (prev === art.id ? null : prev)), 2000);
      onToast('评论摘要与正文已复制');
    } catch {
      onToast('复制失败，请手动选中复制');
    }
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

  return (
    <div className="h-full flex flex-col overflow-hidden gap-3">
      {/* Top Header Bar */}
      <div className="flex items-center justify-between gap-2 border-b border-stone-200/80 dark:border-white/10 pb-2.5 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <h2 className="text-base sm:text-lg font-bold tracking-tight text-stone-900 dark:text-stone-50 flex items-center gap-2 whitespace-nowrap shrink-0">
            <Newspaper className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0" />
            <span>观点荟萃</span>
          </h2>
          <span className="hidden md:inline text-xs text-stone-500 dark:text-stone-400 truncate">
            2025–2026.10 应用内离线存档 · 2026.11+ 权威媒体实时缓存
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowChannelBoard((v) => !v)}
            className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-stone-200 dark:border-white/12 text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-white/10 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <HardDrive className="w-3.5 h-3.5" />
            <span className="tabular-nums">
              IndexedDB {formatBytesCompact(storageReport?.totalIdbBytes || 0)}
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

      {/* Expandable IndexedDB & 9-Source Telemetry Drawer (On-Demand Clean Table) */}
      {showChannelBoard && (
        <div className="shrink-0 rounded-xl border border-stone-200 dark:border-white/12 bg-stone-50/90 dark:bg-neutral-900/80 p-3 text-xs space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-stone-600 dark:text-stone-300">
            <div className="flex flex-wrap items-center gap-2 tabular-nums">
              <span>总收录 {counts.total} 篇</span>
              <span aria-hidden="true">·</span>
              <span>2025–2026.10 离线存档 {counts.archived} 篇</span>
              <span aria-hidden="true">·</span>
              <span>2026.11+ 实时缓存 {counts.live} 篇</span>
              <span aria-hidden="true">·</span>
              <span>原文离线缓存 {cachedArticleTextCount} 篇</span>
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

      {/* Operational Filter & 9-Source Navigation Toolbar */}
      <div className="flex flex-col gap-2 shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {/* Archive Tier Filter Segmented Control */}
          <div className="flex items-center gap-1 p-1 bg-stone-100/90 dark:bg-white/[0.06] rounded-lg overflow-x-auto max-w-full">
            {(
              [
                { id: 'all', label: `全部 (${counts.total})` },
                { id: 'offline_archive', label: `2025–2026.10 离线存档 (${counts.archived})` },
                { id: 'live_cache', label: `2026.11+ 实时缓存 (${counts.live})` },
                { id: 'bookmarks', label: `收藏 (${counts.bookmarks})` },
              ] as Array<{ id: TierFilter; label: string }>
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTierFilter(item.id)}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 tabular-nums cursor-pointer ${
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
                placeholder="检索标题、媒体、观点..."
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
                  {yr === 'all' ? '全部年份' : `${yr}年`}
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

      {/* Main Split Editorial Archive & Reader Grid */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-4 overflow-hidden">
        {/* Left List Pane (Archive Catalog + Lead Story) */}
        <div
          className={`lg:col-span-5 min-h-0 flex flex-col border border-stone-200/80 dark:border-white/10 rounded-xl bg-stone-50/70 dark:bg-neutral-900/40 overflow-hidden ${
            mobilePane === 'reader' ? 'hidden lg:flex' : 'flex'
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
                        ? 'bg-white dark:bg-white/[0.08]'
                        : 'hover:bg-white/80 dark:hover:bg-white/[0.04]'
                    }`}
                  >
                    {/* Quiet unboxed metadata line — zero pills */}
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
                          {art.tier === 'offline_archive' ? '离线存档' : '实时缓存'}
                        </span>
                      </div>
                    </div>

                    {/* Title (Lead Story stands out typographically) */}
                    <h3
                      className={`font-serif tracking-tight text-stone-900 dark:text-stone-50 leading-snug mb-1 ${
                        isLead ? 'text-[15px] font-bold' : 'text-[13.5px] font-semibold'
                      } ${isRead && !isSelected ? 'opacity-80' : ''}`}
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
        </div>

        {/* Right Reading Column (Broadsheet Reader View) */}
        <div
          className={`lg:col-span-7 min-h-0 flex flex-col border border-stone-200/80 dark:border-white/10 rounded-xl bg-[#FBF9F5] dark:bg-neutral-950/60 overflow-hidden ${
            mobilePane === 'list' ? 'hidden lg:flex' : 'flex'
          }`}
        >
          {!activeArticle ? (
            <div className="flex-1 flex items-center justify-center p-8 text-xs text-stone-500 dark:text-stone-400">
              从左侧目录选择一篇评论文章以展开阅读。
            </div>
          ) : (
            <>
              {/* Reader Action Toolbar */}
              <div className="px-4 py-2.5 border-b border-stone-200/80 dark:border-white/10 flex items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  <button
                    type="button"
                    onClick={() => setMobilePane('list')}
                    className="lg:hidden inline-flex items-center gap-1 text-xs font-medium text-stone-700 dark:text-stone-200 hover:underline shrink-0 cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" />
                    <span>目录</span>
                  </button>
                  <span className="text-xs text-stone-500 dark:text-stone-400 truncate tabular-nums">
                    {activeSourceMeta?.publisher || activeArticle.sourceName} · {activeArticle.issueLabel}
                  </span>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {isSafeHttpsUrl(activeArticle.sourceUrl) && (
                    <button
                      type="button"
                      onClick={() => handleFetchArticleFullText(activeArticle)}
                      disabled={isFetchingArticle}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-lg border border-stone-200 dark:border-white/15 text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-white/10 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
                    >
                      <DownloadCloud className="w-3.5 h-3.5" />
                      <span>{isFetchingArticle ? '抓取中...' : '抓取全文离线缓存'}</span>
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
                    <span>{bookmarkedIds.includes(activeArticle.id) ? '已藏' : '收藏'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleCopyDigest(activeArticle)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-lg border border-stone-200 dark:border-white/15 text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-white/10 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {copiedId === activeArticle.id ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>{copiedId === activeArticle.id ? '已复制' : '复制'}</span>
                  </button>
                </div>
              </div>

              {/* Broadsheet Editorial Prose Area */}
              <div className="flex-1 min-h-0 overflow-y-auto px-5 sm:px-8 py-6">
                <article className="max-w-prose mx-auto space-y-5">
                  {/* Quiet Editorial Header Kicker */}
                  <div className="flex flex-wrap items-center gap-2 text-xs text-stone-500 dark:text-stone-400 tabular-nums">
                    <span className="font-semibold text-stone-800 dark:text-stone-200">
                      {activeArticle.sourceName}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{activeArticle.column}</span>
                    <span aria-hidden="true">·</span>
                    <span>{activeArticle.author}</span>
                    <span aria-hidden="true">·</span>
                    <span>{activeArticle.publishedAt}</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {activeArticle.tier === 'offline_archive'
                        ? '2025–2026.10 应用内离线存档'
                        : '2026.11+ 实时更新缓存'}
                    </span>
                  </div>

                  <h1 className="text-xl sm:text-2xl font-serif font-bold text-stone-900 dark:text-stone-50 leading-snug text-balance">
                    {activeArticle.title}
                  </h1>

                  {/* Key Takeaways — clean top/bottom hairline rules (no border-l-4) */}
                  {activeArticle.keyTakeaways && activeArticle.keyTakeaways.length > 0 && (
                    <div className="py-3.5 border-y border-stone-200 dark:border-white/12 space-y-1.5">
                      <div className="text-xs font-semibold text-stone-700 dark:text-stone-300">
                        核心立论与评论要点
                      </div>
                      <ul className="space-y-1 text-xs sm:text-[13px] text-stone-700 dark:text-stone-300 leading-relaxed">
                        {activeArticle.keyTakeaways.map((pt, i) => (
                          <li key={i} className="flex items-start gap-2">
                            <span className="tabular-nums text-stone-400 shrink-0">0{i + 1}.</span>
                            <span>{pt}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Body Paragraphs */}
                  <div className="space-y-4 text-[14.5px] sm:text-[15px] text-stone-800 dark:text-stone-200 leading-[1.82] font-normal">
                    {activeArticle.paragraphs.length > 0 ? (
                      activeArticle.paragraphs.map((para, idx) => (
                        <p key={idx}>{para}</p>
                      ))
                    ) : (
                      <div className="space-y-3">
                        <p>{activeArticle.summary}</p>
                        {isSafeHttpsUrl(activeArticle.sourceUrl) && (
                          <p className="text-xs text-stone-500 dark:text-stone-400">
                            提示：本条实时采编当前仅缓存标题与导语摘要，可点击右上角“抓取全文离线缓存”将完整正文持久化至本地 IndexedDB。
                          </p>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Provenance Footer */}
                  <div className="pt-4 border-t border-stone-200/80 dark:border-white/10 flex flex-wrap items-center justify-between gap-2 text-xs text-stone-500 dark:text-stone-400">
                    <span>
                      信源归属：{activeSourceMeta?.publisher || activeArticle.sourceName} ·{' '}
                      {activeSourceMeta?.cadence || activeArticle.issueLabel}
                    </span>
                    {isSafeHttpsUrl(activeArticle.sourceUrl) && (
                      <a
                        href={activeArticle.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-stone-700 dark:text-stone-200 hover:underline font-medium"
                      >
                        <span>查看原始发布页</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                </article>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
