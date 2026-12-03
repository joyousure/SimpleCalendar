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
  Download,
  Upload,
  Trash2,
  ArrowUp,
  X,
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
  clearOpinionsCacheIdb,
  exportOpinionsBackupBlob,
  importOpinionsBackup,
  getOfflineStorageReport,
  OfflineStorageReport,
  OpinionFullTextEntry,
} from '../utils/offlineDb';
import { saveFileToDevice, pickFileFromDevice } from '../utils/fileTransfer';

interface OpinionsHubPanelProps {
  closeButton: React.ReactNode;
  onToast: (msg: string) => void;
}

type TierFilter = 'all' | 'offline_archive' | 'live_cache' | 'bookmarks';
type YearFilter = 'all' | '2026' | '2025';
type ReaderFontSize = 16 | 18 | 20 | 22;
type ReaderMeasure = 'standard' | 'wide';
type ReaderPaperTone = 'default' | 'sepia' | 'sage';
type ReaderFontStyle = 'sans' | 'serif';

interface ReaderPrefs {
  fontSize: ReaderFontSize;
  measure: ReaderMeasure;
  paperTone: ReaderPaperTone;
  fontStyle: ReaderFontStyle;
  indentParagraphs: boolean;
}

const READER_PREFS_KEY = 'opinions_reader_prefs_v2';

const SOURCE_ACCENT_CLASS: Record<OpinionSourceId, string> = {
  qiushi: 'text-[#991B1B] dark:text-[#FCA5A5]',
  zjxc: 'text-[#1E40AF] dark:text-[#93C5FD]',
  lifeweek: 'text-[#9A3412] dark:text-[#FDBA74]',
  liaowang: 'text-[#0F766E] dark:text-[#5EEAD4]',
  yicai: 'text-[#1D4ED8] dark:text-[#93C5FD]',
};

const SOURCE_SHORT_LABEL: Record<OpinionSourceId, string> = {
  qiushi: '求是',
  zjxc: '浙江宣传',
  lifeweek: '三联生活周刊',
  liaowang: '瞭望',
  yicai: '第一财经',
};

function loadReaderPrefs(): ReaderPrefs {
  try {
    const raw = localStorage.getItem(READER_PREFS_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<ReaderPrefs>;
      return {
        fontSize:
          p.fontSize === 16 || p.fontSize === 18 || p.fontSize === 20 || p.fontSize === 22
            ? p.fontSize
            : 18,
        measure: p.measure === 'wide' ? 'wide' : 'standard',
        paperTone: p.paperTone === 'sepia' || p.paperTone === 'sage' ? p.paperTone : 'default',
        fontStyle: p.fontStyle === 'serif' ? 'serif' : 'sans',
        indentParagraphs: Boolean(p.indentParagraphs),
      };
    }
  } catch {}
  return {
    fontSize: 18,
    measure: 'standard',
    paperTone: 'default',
    fontStyle: 'sans',
    indentParagraphs: false,
  };
}

function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function isSafeArticleUrl(raw?: string): boolean {
  if (!raw) return false;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

function renderCleanHtmlNodes(
  cleanHtml: string,
  indentParagraphs: boolean,
  onRegisterHeadingId?: (headingText: string) => string
): React.ReactNode[] | null {
  if (!cleanHtml || typeof DOMParser === 'undefined') return null;
  try {
    const doc = new DOMParser().parseFromString(cleanHtml, 'text/html');
    const convertChildren = (parent: ParentNode, keyPrefix: string): React.ReactNode[] => {
      const out: React.ReactNode[] = [];
      Array.from(parent.childNodes).forEach((node, idx) => {
        const key = `${keyPrefix}-${idx}`;
        if (node.nodeType === Node.TEXT_NODE) {
          const txt = node.textContent;
          if (txt) out.push(txt);
          return;
        }
        if (node.nodeType !== Node.ELEMENT_NODE) return;
        const el = node as Element;
        const tag = el.tagName.toLowerCase();
        const children = convertChildren(el, key);

        if (tag === 'p') {
          if (children.length === 0 && !(el.textContent || '').trim()) return;
          out.push(
            <p key={key} className={indentParagraphs ? 'indent-[2em]' : undefined}>
              {children}
            </p>
          );
        } else if (tag === 'h2') {
          const text = (el.textContent || '').trim();
          const anchorId = text && onRegisterHeadingId ? onRegisterHeadingId(text) : undefined;
          out.push(
            <h2
              key={key}
              id={anchorId}
              className="text-[1.12em] sm:text-[1.18em] font-serif font-bold text-stone-950 dark:text-stone-50 pt-5 pb-1 leading-snug scroll-mt-4"
            >
              {children}
            </h2>
          );
        } else if (tag === 'h3') {
          out.push(
            <h3
              key={key}
              className="text-[1.03em] font-serif font-bold text-stone-900 dark:text-stone-100 pt-3.5 pb-0.5 leading-snug"
            >
              {children}
            </h3>
          );
        } else if (tag === 'blockquote') {
          out.push(
            <blockquote
              key={key}
              className="my-4 py-3 px-4 border-y border-stone-300/65 dark:border-white/12 text-stone-700 dark:text-stone-300 italic bg-black/[0.02] dark:bg-white/[0.03] space-y-2"
            >
              {children}
            </blockquote>
          );
        } else if (tag === 'ul') {
          out.push(
            <ul key={key} className="list-disc pl-6 space-y-1.5">
              {children}
            </ul>
          );
        } else if (tag === 'ol') {
          out.push(
            <ol key={key} className="list-decimal pl-6 space-y-1.5">
              {children}
            </ol>
          );
        } else if (tag === 'li') {
          out.push(<li key={key}>{children}</li>);
        } else if (tag === 'strong' || tag === 'b') {
          out.push(
            <strong key={key} className="font-semibold text-stone-950 dark:text-stone-50">
              {children}
            </strong>
          );
        } else if (tag === 'em' || tag === 'i') {
          out.push(
            <em key={key} className="italic">
              {children}
            </em>
          );
        } else if (tag === 'br') {
          out.push(<br key={key} />);
        } else if (tag === 'img') {
          const src = el.getAttribute('src') || '';
          if (isSafeArticleUrl(src)) {
            const alt = el.getAttribute('alt') || '';
            out.push(
              <figure key={key} className="my-5 space-y-1.5">
                <img
                  src={src}
                  alt={alt}
                  loading="lazy"
                  referrerPolicy="no-referrer"
                  className="max-w-full h-auto rounded-lg border border-stone-200/70 dark:border-white/10"
                />
                {alt && (
                  <figcaption className="text-xs font-serif text-stone-500 dark:text-stone-400 italic">
                    {alt}
                  </figcaption>
                )}
              </figure>
            );
          }
        } else if (children.length > 0) {
          out.push(<React.Fragment key={key}>{children}</React.Fragment>);
        }
      });
      return out;
    };
    const nodes = convertChildren(doc.body, 'ch');
    return nodes.length > 0 ? nodes : null;
  } catch {
    return null;
  }
}

export const OpinionsHubPanel: React.FC<OpinionsHubPanelProps> = ({
  closeButton,
  onToast,
}) => {
  const [archivedArticles, setArchivedArticles] = useState<OpinionArticle[]>(OFFLINE_ARCHIVED_OPINIONS);
  const [livePack, setLivePack] = useState<OpinionsLiveCachePack | null>(null);
  const [fullTextsMap, setFullTextsMap] = useState<Record<string, OpinionFullTextEntry>>({});
  const [storageReport, setStorageReport] = useState<OfflineStorageReport | null>(null);

  const [selectedSource, setSelectedSource] = useState<'all' | OpinionSourceId>('all');
  const [tierFilter, setTierFilter] = useState<TierFilter>('all');
  const [yearFilter, setYearFilter] = useState<YearFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedArticleId, setSelectedArticleId] = useState<string>(
    OFFLINE_ARCHIVED_OPINIONS[0]?.id || ''
  );
  const [mobilePane, setMobilePane] = useState<'list' | 'reader'>('list');

  // Editorial workspace & reader controls
  const [isCatalogCollapsed, setIsCatalogCollapsed] = useState(false);
  const [isZenReading, setIsZenReading] = useState(false);
  const [showTypographyPopover, setShowTypographyPopover] = useState(false);
  const [readerPrefs, setReaderPrefs] = useState<ReaderPrefs>(() => loadReaderPrefs());
  const [readProgressPct, setReadProgressPct] = useState(0);
  const [showBackToTop, setShowBackToTop] = useState(false);

  const [bookmarkedIds, setBookmarkedIds] = useState<string[]>([]);
  const [readIds, setReadIds] = useState<string[]>([]);
  const [isSyncingLive, setIsSyncingLive] = useState(false);
  const [isFetchingArticle, setIsFetchingArticle] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showChannelBoard, setShowChannelBoard] = useState(false);
  const [confirmClearCache, setConfirmClearCache] = useState(false);
  const [isBackupBusy, setIsBackupBusy] = useState(false);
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
      if (arch?.articles) setArchivedArticles(arch.articles);
      if (live) setLivePack(live);
      if (ftMap) setFullTextsMap(ftMap);
      if (report) setStorageReport(report);
      if (userState) {
        setBookmarkedIds(userState.bookmarkedIds || []);
        setReadIds(userState.readIds || []);
        setSelectedSource(
          userState.selectedSource &&
            (userState.selectedSource === 'all' || OPINION_SOURCE_MAP[userState.selectedSource])
            ? userState.selectedSource
            : 'all'
        );
        setTierFilter(userState.tierFilter || 'all');
        setYearFilter(userState.yearFilter || 'all');
        if (userState.selectedArticleId) {
          setSelectedArticleId(userState.selectedArticleId);
        }
      }
      hydratedRef.current = true;

      // Silent background refresh of live feed across the 5 sources when network is reachable
      const res = await harvestLiveOpinionsIdb(false);
      if (!active) return;
      if (res.archivePack?.articles) setArchivedArticles(res.archivePack.articles);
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
    // Merge any cached full-texts (and cleanHtml) from IndexedDB
    Array.from(map.values()).forEach((art) => {
      const cachedFt = fullTextsMap[art.id];
      if (cachedFt) {
        const nextParagraphs =
          cachedFt.paragraphs.length > art.paragraphs.length
            ? cachedFt.paragraphs
            : art.paragraphs;
        const nextCleanHtml = cachedFt.cleanHtml || art.cleanHtml;
        if (nextParagraphs !== art.paragraphs || nextCleanHtml !== art.cleanHtml) {
          map.set(art.id, {
            ...art,
            paragraphs: nextParagraphs,
            ...(nextCleanHtml ? { cleanHtml: nextCleanHtml } : {}),
          });
        }
      }
    });
    return Array.from(map.values()).sort((a, b) =>
      b.publishedAt.localeCompare(a.publishedAt)
    );
  }, [archivedArticles, livePack, fullTextsMap]);

  const counts = useMemo(() => {
    let archived = 0;
    let live = 0;
    const bySource: Record<OpinionSourceId, number> = {
      qiushi: 0,
      zjxc: 0,
      lifeweek: 0,
      liaowang: 0,
      yicai: 0,
    };
    allArticles.forEach((a) => {
      if (a.tier === 'offline_archive') archived += 1;
      else live += 1;
      if (bySource[a.sourceId] !== undefined) bySource[a.sourceId] += 1;
    });
    return {
      total: allArticles.length,
      archived,
      live,
      bookmarks: bookmarkedIds.length,
      bySource,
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

  const handleSelectArticle = useCallback((art: OpinionArticle) => {
    setSelectedArticleId(art.id);
    setMobilePane('reader');
    setShowTypographyPopover(false);
    setReadIds((prev) => (prev.includes(art.id) ? prev : [...prev, art.id]));
  }, []);

  // Reset scroll & automatically fetch full original article text when opening a live article without full body
  useEffect(() => {
    if (readerScrollRef.current) {
      readerScrollRef.current.scrollTop = 0;
    }
    setReadProgressPct(0);
    setShowBackToTop(false);

    if (!activeArticle) return;
    const hasShortOrEmptyBody = activeArticle.paragraphs.length < 4 && !activeArticle.cleanHtml;
    const alreadyTried = autoFetchedIdsRef.current.has(activeArticle.id);
    if (
      hasShortOrEmptyBody &&
      !alreadyTried &&
      isSafeArticleUrl(activeArticle.sourceUrl)
    ) {
      autoFetchedIdsRef.current.add(activeArticle.id);
      let cancelled = false;
      setIsFetchingArticle(true);
      fetchAndCacheOpinionFullTextIdb(activeArticle)
        .then(async (res) => {
          if (cancelled) return;
          setFullTextsMap(res.fullTextMap);
          const [updatedLive, report] = await Promise.all([
            loadOpinionsLiveCacheIdb(),
            getOfflineStorageReport(),
          ]);
          if (!cancelled && updatedLive) setLivePack(updatedLive);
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

  // Keyboard reading navigation (Esc exits Zen mode / popover; [ / ] steps prev/next article)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInputFocused =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.isContentEditable;
      if (e.key === 'Escape') {
        if (showTypographyPopover) {
          setShowTypographyPopover(false);
          return;
        }
        if (isZenReading) {
          setIsZenReading(false);
          setIsCatalogCollapsed(false);
          return;
        }
      }
      if (isInputFocused || filteredArticles.length === 0) return;
      if (e.key === '[' && activeArticleIndex > 0) {
        handleSelectArticle(filteredArticles[activeArticleIndex - 1]);
      } else if (
        e.key === ']' &&
        activeArticleIndex >= 0 &&
        activeArticleIndex + 1 < filteredArticles.length
      ) {
        handleSelectArticle(filteredArticles[activeArticleIndex + 1]);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    isZenReading,
    showTypographyPopover,
    filteredArticles,
    activeArticleIndex,
    handleSelectArticle,
  ]);

  const handleToggleBookmark = useCallback((id: string) => {
    setBookmarkedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }, []);

  const handleManualSyncLive = async () => {
    setIsSyncingLive(true);
    try {
      const res = await harvestLiveOpinionsIdb(true);
      if (res.archivePack?.articles) setArchivedArticles(res.archivePack.articles);
      if (res.livePack) setLivePack(res.livePack);
      const report = await getOfflineStorageReport();
      if (report) setStorageReport(report);
      if (res.ok) {
        onToast(
          `已从 5 大权威信源同步最新评论（共 ${res.livePack?.articles?.length || 0} 篇实时缓存）`
        );
      } else {
        onToast('未能连接到远程信源，请检查网络后重试或导入本地离线备份');
      }
    } finally {
      setIsSyncingLive(false);
    }
  };

  const handleExportOpinionsBackup = async (compress: boolean) => {
    setIsBackupBusy(true);
    try {
      const { blob, articleCount } = await exportOpinionsBackupBlob({ compress });
      const dateStr = new Date().toISOString().slice(0, 10);
      const filename = compress
        ? `opinions-backup-${dateStr}.json.gz`
        : `opinions-backup-${dateStr}.json`;
      const saved = await saveFileToDevice(
        filename,
        blob,
        compress ? 'application/gzip' : 'application/json'
      );
      if (saved.ok) {
        onToast(`已导出 ${articleCount} 篇观点文章离线备份`);
      } else if (saved.error !== 'cancelled') {
        onToast('导出离线备份失败');
      }
    } finally {
      setIsBackupBusy(false);
    }
  };

  const handleImportOpinionsBackup = async () => {
    const file = await pickFileFromDevice({
      accept: '.json,.gz,.json.gz',
      description: '观点荟萃离线备份文件',
    });
    if (!file) return;
    setIsBackupBusy(true);
    try {
      const res = await importOpinionsBackup(file);
      if (res.ok) {
        const [arch, live, ftMap, userState, report] = await Promise.all([
          syncAndLoadOpinionsArchiveIdb(),
          loadOpinionsLiveCacheIdb(),
          loadOpinionsFullTextsMapIdb(),
          loadOpinionsUserStateIdb(),
          getOfflineStorageReport(),
        ]);
        if (arch?.articles) setArchivedArticles(arch.articles);
        if (live) setLivePack(live);
        if (ftMap) setFullTextsMap(ftMap);
        if (report) setStorageReport(report);
        if (userState?.bookmarkedIds) setBookmarkedIds(userState.bookmarkedIds);
        onToast(res.message || `已从备份恢复 ${res.importedCount} 篇文章`);
      } else {
        onToast(res.message || '恢复备份失败');
      }
    } finally {
      setIsBackupBusy(false);
    }
  };

  const handleClearOpinionsCache = async () => {
    if (!confirmClearCache) {
      setConfirmClearCache(true);
      window.setTimeout(() => setConfirmClearCache(false), 3500);
      return;
    }
    setConfirmClearCache(false);
    setIsBackupBusy(true);
    try {
      await clearOpinionsCacheIdb();
      setArchivedArticles([]);
      setLivePack(null);
      setFullTextsMap({});
      setSelectedArticleId('');
      autoFetchedIdsRef.current.clear();
      const report = await getOfflineStorageReport();
      if (report) setStorageReport(report);
      onToast('已清空观点荟萃本地文章缓存');
    } finally {
      setIsBackupBusy(false);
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
    setShowBackToTop(el.scrollTop > 320);
    if (maxScroll <= 10) {
      setReadProgressPct(0);
      return;
    }
    setReadProgressPct(Math.min(100, Math.max(0, Math.round((el.scrollTop / maxScroll) * 100))));
  };

  const scrollReaderToTop = () => {
    readerScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const scrollToSectionHeading = (anchorId: string) => {
    const el = document.getElementById(anchorId);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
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
    : '尚未同步';

  // Extract section headings for long-form article quick jump + deterministic anchor IDs
  const { renderedCleanHtml, sectionAnchors } = useMemo(() => {
    const anchors: Array<{ id: string; text: string }> = [];
    const registerHeading = (text: string) => {
      const id = `op-sec-${anchors.length + 1}`;
      anchors.push({ id, text });
      return id;
    };

    if (activeArticle?.cleanHtml) {
      const nodes = renderCleanHtmlNodes(
        activeArticle.cleanHtml,
        readerPrefs.indentParagraphs,
        registerHeading
      );
      return { renderedCleanHtml: nodes, sectionAnchors: anchors };
    }

    if (activeArticle?.paragraphs?.length) {
      activeArticle.paragraphs.forEach((p) => {
        if (p.startsWith('## ')) {
          registerHeading(p.replace(/^##\s*/, '').trim());
        }
      });
    }

    return { renderedCleanHtml: null, sectionAnchors: anchors };
  }, [activeArticle?.cleanHtml, activeArticle?.paragraphs, readerPrefs.indentParagraphs]);

  // Compute word count, reading time & whether article body is fully cached locally
  const activeArticleMetrics = useMemo(() => {
    if (!activeArticle) return { charCount: 0, readMinutes: 1, hasCachedFullText: false };
    const text =
      activeArticle.paragraphs.length > 0
        ? activeArticle.paragraphs.join('')
        : activeArticle.summary;
    const charCount = text.replace(/\s+/g, '').length;
    const readMinutes = Math.max(1, Math.round(charCount / 420));
    const hasCachedFullText =
      Boolean(fullTextsMap[activeArticle.id]) ||
      Boolean(activeArticle.cleanHtml) ||
      activeArticle.paragraphs.length >= 4;
    return { charCount, readMinutes, hasCachedFullText };
  }, [activeArticle, fullTextsMap]);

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
      : 'bg-[#FBF9F5] dark:bg-[#141312]';

  const measureClass =
    readerPrefs.measure === 'wide' ? 'max-w-[76ch]' : 'max-w-[65ch]';

  const bodyFontClass = readerPrefs.fontStyle === 'serif' ? 'font-serif' : 'font-sans';

  const hideSidebarDesktop = isCatalogCollapsed || isZenReading;
  const hasActiveFilters =
    selectedSource !== 'all' ||
    tierFilter !== 'all' ||
    yearFilter !== 'all' ||
    searchQuery.trim().length > 0;

  const resetAllFilters = () => {
    setSelectedSource('all');
    setTierFilter('all');
    setYearFilter('all');
    setSearchQuery('');
  };

  // Broadsheet Empty Showcase (shared between mobile list empty state & desktop reading canvas when 0 articles cached)
  const renderEmptyEditionShowcase = () => (
    <div className="flex-1 min-h-0 overflow-y-auto px-5 sm:px-10 py-8 sm:py-12">
      <div className="max-w-2xl mx-auto space-y-8">
        <div className="space-y-2.5 pb-6 border-b border-stone-200/80 dark:border-white/10">
          <div className="text-xs font-medium tracking-wide text-stone-500 dark:text-stone-400">
            思想评论专刊 · 五大权威媒体原文同步
          </div>
          <h3 className="text-2xl sm:text-[28px] font-serif font-bold text-stone-950 dark:text-stone-50 leading-snug text-balance">
            欢迎使用观点荟萃
          </h3>
          <p className="text-sm text-stone-600 dark:text-stone-300 leading-relaxed">
            已清空内置静态缓存，支持从《求是》《浙江宣传》《三联生活周刊》《瞭望》新闻周刊与《第一财经》五大刊源直接采集评论原文，并随时导出或恢复个人离线备份包。
          </p>
          <div className="flex flex-wrap items-center gap-2.5 pt-2">
            <button
              type="button"
              onClick={handleManualSyncLive}
              disabled={isSyncingLive}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 hover:bg-stone-800 dark:hover:bg-white transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncingLive ? 'animate-spin' : ''}`} />
              <span>{isSyncingLive ? '正在采集五大信源...' : '立即采集最新评论'}</span>
            </button>
            <button
              type="button"
              onClick={handleImportOpinionsBackup}
              disabled={isBackupBusy}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg border border-stone-300 dark:border-white/15 text-stone-800 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-white/10 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>恢复离线备份</span>
            </button>
            <button
              type="button"
              onClick={() => setShowUrlExtractor(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg border border-stone-300 dark:border-white/15 text-stone-800 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-white/10 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Link2 className="w-3.5 h-3.5" />
              <span>链接采编文章</span>
            </button>
          </div>
        </div>

        <div className="divide-y divide-stone-200/80 dark:divide-white/10">
          {OPINION_SOURCES.map((src, idx) => (
            <div key={src.id} className="py-3.5 flex items-baseline justify-between gap-4">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-x-2 text-xs">
                  <span className="tabular-nums text-stone-400 font-medium">
                    0{idx + 1}.
                  </span>
                  <span className={`font-serif font-bold text-sm ${SOURCE_ACCENT_CLASS[src.id]}`}>
                    {src.name}
                  </span>
                  <span aria-hidden="true" className="text-stone-300 dark:text-stone-600">
                    ·
                  </span>
                  <span className="text-stone-600 dark:text-stone-300 font-medium">
                    {src.columnLabel}
                  </span>
                </div>
                <p className="text-xs text-stone-500 dark:text-stone-400 leading-relaxed pl-6">
                  {src.description}
                </p>
              </div>
              <span className="hidden sm:inline text-[11px] text-stone-400 dark:text-stone-500 shrink-0 whitespace-nowrap">
                {src.cadence}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );

  return (
    <div className="h-full flex flex-col overflow-hidden select-text">
      {/* 1. Editorial Masthead Header (Single Clean Row, Hidden in Zen Reading Mode) */}
      {!isZenReading && (
        <header className="flex items-center justify-between gap-3 border-b border-stone-200/85 dark:border-white/10 pb-2.5 shrink-0">
          <div className="flex items-baseline gap-3 min-w-0">
            <h2 className="text-lg sm:text-xl font-serif font-bold tracking-tight text-stone-950 dark:text-stone-50 flex items-center gap-2 whitespace-nowrap shrink-0">
              <Newspaper className="w-4 h-4 text-[#991B1B] dark:text-[#FCA5A5] shrink-0" />
              <span>观点荟萃</span>
            </h2>
            <span className="hidden lg:inline text-xs text-stone-500 dark:text-stone-400 truncate tabular-nums">
              五刊原文专版 · 收录 {counts.total} 篇 · 已读 {readIds.length} 篇
            </span>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowUrlExtractor((v) => !v)}
              aria-label="链接采编"
              title="链接采编：粘贴任意评论网址净化采编"
              className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-2 landscape:py-1.5 landscape:px-3 lg:py-1.5 lg:px-3 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                showUrlExtractor
                  ? 'border-stone-900 dark:border-stone-100 bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900'
                  : 'border-stone-200 dark:border-white/12 text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-white/10'
              }`}
            >
              <Link2 className="w-4 h-4 landscape:w-3.5 landscape:h-3.5 lg:w-3.5 lg:h-3.5 shrink-0" />
              <span className="hidden landscape:inline lg:inline">采编</span>
            </button>

            <button
              type="button"
              onClick={() => setShowChannelBoard((v) => !v)}
              aria-label="离线备份"
              title={`离线备份与信源状态（当前占用 ${formatBytesCompact(storageReport?.opinionsBytes || 0)}）`}
              className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-2 landscape:py-1.5 landscape:px-3 lg:py-1.5 lg:px-3 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                showChannelBoard
                  ? 'border-stone-900 dark:border-stone-100 bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900'
                  : 'border-stone-200 dark:border-white/12 text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-white/10'
              }`}
            >
              <HardDrive className="w-4 h-4 landscape:w-3.5 landscape:h-3.5 lg:w-3.5 lg:h-3.5 shrink-0" />
              <span className="hidden landscape:inline lg:inline">备份</span>
            </button>

            <button
              type="button"
              onClick={handleManualSyncLive}
              disabled={isSyncingLive}
              aria-label="更新评论"
              title={isSyncingLive ? '正在采集五大信源...' : '从五大权威媒体更新最新评论'}
              className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 landscape:py-1.5 landscape:px-3 lg:py-1.5 lg:px-3 text-xs font-semibold rounded-lg bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 hover:bg-stone-800 dark:hover:bg-white transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw
                className={`w-4 h-4 landscape:w-3.5 landscape:h-3.5 lg:w-3.5 lg:h-3.5 shrink-0 ${
                  isSyncingLive ? 'animate-spin' : ''
                }`}
              />
              <span className="hidden landscape:inline lg:inline">
                {isSyncingLive ? '采集中...' : '更新'}
              </span>
            </button>

            {closeButton}
          </div>
        </header>
      )}

      {/* Expandable URL Extractor Bar */}
      {showUrlExtractor && !isZenReading && (
        <form
          onSubmit={handleExtractCustomUrl}
          className="shrink-0 flex flex-wrap items-center gap-2 py-2.5 border-b border-stone-200/80 dark:border-white/10 text-xs"
        >
          <input
            type="url"
            required
            value={extractUrlInput}
            onChange={(e) => setExtractUrlInput(e.target.value)}
            placeholder="粘贴新闻或评论文章网址 (https://...)，自动剥离页面噪音并归档到本地阅读库"
            className="flex-1 min-w-[220px] px-3 py-1.5 rounded-lg bg-stone-100/80 dark:bg-neutral-900 border border-stone-200 dark:border-white/12 text-stone-900 dark:text-stone-100 focus:outline-none focus:border-stone-500"
          />
          <button
            type="submit"
            disabled={isExtractingCustomUrl}
            className="px-3.5 py-1.5 rounded-lg bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 font-semibold hover:bg-stone-800 dark:hover:bg-white transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
          >
            {isExtractingCustomUrl ? '净化提取中...' : '提取纯净正文'}
          </button>
          <button
            type="button"
            onClick={() => setShowUrlExtractor(false)}
            className="px-2.5 py-1.5 rounded-lg text-stone-500 hover:text-stone-900 dark:hover:text-stone-100 cursor-pointer whitespace-nowrap"
          >
            收起
          </button>
        </form>
      )}

      {/* Expandable Channel Diagnostics & Offline Backup Drawer */}
      {showChannelBoard && !isZenReading && (
        <div className="shrink-0 py-3 border-b border-stone-200/85 dark:border-white/10 text-xs space-y-3">
          {/* 5 Source Status Matrix */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            {OPINION_SOURCES.map((src) => {
              const st = livePack?.channelStatuses?.find((c) => c.sourceId === src.id);
              const count = counts.bySource[src.id] || 0;
              return (
                <div
                  key={src.id}
                  className="px-2.5 py-2 rounded-lg bg-stone-100/75 dark:bg-white/[0.04] border border-stone-200/60 dark:border-white/10 space-y-0.5"
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className={`font-semibold truncate ${SOURCE_ACCENT_CLASS[src.id]}`}>
                      {SOURCE_SHORT_LABEL[src.id]}
                    </span>
                    <span className="tabular-nums text-[11px] text-stone-500 dark:text-stone-400 shrink-0">
                      {count} 篇
                    </span>
                  </div>
                  <div className="text-[11px] text-stone-500 dark:text-stone-400 tabular-nums truncate">
                    {st
                      ? st.ok
                        ? `最新采回 ${st.fetchedCount} 篇 · ${st.latencyMs}ms`
                        : '暂未联通'
                      : '待在线同步'}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-stone-200/60 dark:border-white/10">
            <div className="flex flex-wrap items-center gap-2 text-stone-600 dark:text-stone-300 tabular-nums">
              <span>总收录 {counts.total} 篇</span>
              <span aria-hidden="true">·</span>
              <span>离线存档 {counts.archived} 篇</span>
              <span aria-hidden="true">·</span>
              <span>实时缓存 {counts.live} 篇</span>
              <span aria-hidden="true">·</span>
              <span>已缓全文 {cachedArticleTextCount} 篇</span>
              <span aria-hidden="true">·</span>
              <span>占用 {formatBytesCompact(storageReport?.opinionsBytes || 0)}</span>
              <span aria-hidden="true">·</span>
              <span className="text-stone-500 dark:text-stone-400">
                {livePack?.syncedAt ? `最近采集 ${liveSyncedAtLabel}` : '尚未在线采集'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => handleExportOpinionsBackup(false)}
                disabled={isBackupBusy}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-stone-200 dark:border-white/12 bg-white dark:bg-neutral-800 text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-white/10 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>导出 (.json)</span>
              </button>
              <button
                type="button"
                onClick={() => handleExportOpinionsBackup(true)}
                disabled={isBackupBusy}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-stone-200 dark:border-white/12 bg-white dark:bg-neutral-800 text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-white/10 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>压缩 (.gz)</span>
              </button>
              <button
                type="button"
                onClick={handleImportOpinionsBackup}
                disabled={isBackupBusy}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-stone-200 dark:border-white/12 bg-white dark:bg-neutral-800 text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-white/10 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>恢复备份</span>
              </button>
              <button
                type="button"
                onClick={handleClearOpinionsCache}
                disabled={isBackupBusy}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap ${
                  confirmClearCache
                    ? 'border-red-600 bg-red-600 text-white'
                    : 'border-stone-200 dark:border-white/12 text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-white/10'
                }`}
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{confirmClearCache ? '确认清空' : '清空缓存'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 2. Unified Publication Masthead Tabs & Compact Search/Filter Strip */}
      {!isZenReading && (
        <div
          className={`shrink-0 border-b border-stone-200/80 dark:border-white/10 ${
            mobilePane === 'reader' ? 'hidden md:block' : 'block'
          }`}
        >
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2 py-1.5">
            {/* Editorial Section Nav (Clean underline publication tabs) */}
            <nav
              aria-label="权威媒体专栏导航"
              className="flex items-center gap-4 sm:gap-5 overflow-x-auto no-scrollbar border-b lg:border-b-0 border-stone-200/60 dark:border-white/[0.06] pb-1 lg:pb-0"
            >
              <button
                type="button"
                onClick={() => setSelectedSource('all')}
                className={`relative py-1.5 text-xs sm:text-[13px] transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                  selectedSource === 'all'
                    ? 'font-bold text-stone-950 dark:text-white border-b-2 border-stone-900 dark:border-stone-100'
                    : 'font-medium text-stone-500 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100'
                }`}
              >
                全部刊源 ({counts.total})
              </button>
              {OPINION_SOURCES.map((src) => {
                const cnt = counts.bySource[src.id] || 0;
                const active = selectedSource === src.id;
                return (
                  <button
                    key={src.id}
                    type="button"
                    onClick={() => setSelectedSource(src.id)}
                    title={`${src.publisher} · ${src.columnLabel}`}
                    className={`relative py-1.5 text-xs sm:text-[13px] transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                      active
                        ? 'font-bold text-stone-950 dark:text-white border-b-2 border-stone-900 dark:border-stone-100'
                        : 'font-medium text-stone-500 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100'
                    }`}
                  >
                    {SOURCE_SHORT_LABEL[src.id]}
                    {cnt > 0 ? ` (${cnt})` : ''}
                  </button>
                );
              })}
            </nav>

            {/* Right: Search + Tier + Year Inline Controls */}
            <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto no-scrollbar shrink-0">
              <div className="relative flex-1 min-w-[140px] sm:w-44 md:w-48">
                <Search className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="检索标题或正文..."
                  className="w-full pl-8 pr-6 py-1 text-xs rounded-lg bg-stone-100/80 dark:bg-white/[0.06] border border-stone-200/70 dark:border-white/10 text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none focus:border-stone-400 dark:focus:border-white/30"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="清空搜索"
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>

              <div className="flex items-center gap-0.5 p-0.5 bg-stone-100/90 dark:bg-white/[0.06] rounded-lg shrink-0">
                {(
                  [
                    { id: 'all', label: '全部' },
                    ...(counts.archived > 0
                      ? [{ id: 'offline_archive' as TierFilter, label: '存档' }]
                      : []),
                    { id: 'live_cache', label: '实采' },
                    { id: 'bookmarks', label: `收藏${counts.bookmarks > 0 ? ` ${counts.bookmarks}` : ''}` },
                  ] as Array<{ id: TierFilter; label: string }>
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTierFilter(item.id)}
                    className={`px-2 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap shrink-0 tabular-nums cursor-pointer ${
                      tierFilter === item.id
                        ? 'bg-white dark:bg-neutral-800 text-stone-950 dark:text-white shadow-2xs font-semibold'
                        : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-0.5 p-0.5 bg-stone-100/90 dark:bg-white/[0.06] rounded-lg shrink-0">
                {(['all', '2026', '2025'] as YearFilter[]).map((yr) => (
                  <button
                    key={yr}
                    type="button"
                    onClick={() => setYearFilter(yr)}
                    className={`px-2 py-1 text-[11px] font-medium rounded-md whitespace-nowrap shrink-0 tabular-nums cursor-pointer ${
                      yearFilter === yr
                        ? 'bg-white dark:bg-neutral-800 text-stone-950 dark:text-white shadow-2xs font-semibold'
                        : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100'
                    }`}
                  >
                    {yr === 'all' ? '不限年' : yr}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 3. Main Split Broadsheet Workspace (Hairline Divided, Zero Nested Card Borders) */}
      <div className="flex-1 min-h-0 flex md:divide-x divide-stone-200/80 dark:divide-white/10 overflow-hidden pt-1">
        {/* Left Editorial Catalog Column */}
        <aside
          className={`min-h-0 flex flex-col overflow-hidden transition-all ${
            mobilePane === 'reader' ? 'hidden' : 'flex w-full'
          } ${
            hideSidebarDesktop
              ? 'md:hidden'
              : 'md:flex md:w-[300px] lg:w-[340px] xl:w-[370px] shrink-0 md:pr-3'
          }`}
        >
          <div className="px-2 py-1.5 border-b border-stone-200/70 dark:border-white/10 flex items-center justify-between text-[11px] text-stone-500 dark:text-stone-400 shrink-0 tabular-nums">
            <span>
              {selectedSource === 'all'
                ? '版面篇目'
                : `${SOURCE_SHORT_LABEL[selectedSource]}专栏`}{' '}
              · {filteredArticles.length} 篇
            </span>
            <div className="flex items-center gap-2">
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={resetAllFilters}
                  className="text-stone-700 dark:text-stone-200 hover:underline font-medium cursor-pointer"
                >
                  重置筛选
                </button>
              )}
              <span>{livePack?.syncedAt ? liveSyncedAtLabel : '待采集'}</span>
            </div>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-stone-200/70 dark:divide-white/[0.08]">
            {filteredArticles.length === 0 ? (
              counts.total === 0 ? (
                <div className="md:hidden h-full flex flex-col">{renderEmptyEditionShowcase()}</div>
              ) : (
                <div className="p-8 text-center space-y-3">
                  <p className="text-xs text-stone-500 dark:text-stone-400 leading-relaxed">
                    当前筛选条件下暂无匹配文章。
                  </p>
                  {hasActiveFilters && (
                    <button
                      type="button"
                      onClick={resetAllFilters}
                      className="px-3 py-1.5 text-xs font-medium rounded-lg border border-stone-300 dark:border-white/15 text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-white/10 cursor-pointer"
                    >
                      查看全部收录文章
                    </button>
                  )}
                </div>
              )
            ) : (
              filteredArticles.map((art, idx) => {
                const isSelected = activeArticle?.id === art.id;
                const isLead = idx === 0 && !searchQuery;
                const isBookmarked = bookmarkedIds.includes(art.id);
                const isRead = readIds.includes(art.id);
                const isFullCached =
                  Boolean(fullTextsMap[art.id]) ||
                  Boolean(art.cleanHtml) ||
                  art.paragraphs.length >= 4;

                return (
                  <div
                    key={art.id}
                    className={`group relative transition-colors ${
                      isSelected
                        ? 'bg-stone-900/[0.05] dark:bg-white/[0.08]'
                        : 'hover:bg-stone-900/[0.025] dark:hover:bg-white/[0.04]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleSelectArticle(art)}
                      className="w-full text-left px-2.5 sm:px-3 py-3.5 cursor-pointer block"
                    >
                      {/* Unboxed Publication Kicker & Date Line */}
                      <div className="flex items-center justify-between gap-2 text-[11px] mb-1.5 tabular-nums">
                        <div className="flex items-center gap-1.5 min-w-0 truncate">
                          <span
                            className={`font-semibold shrink-0 ${
                              SOURCE_ACCENT_CLASS[art.sourceId] || 'text-stone-800 dark:text-stone-200'
                            }`}
                          >
                            {SOURCE_SHORT_LABEL[art.sourceId] || art.sourceName}
                          </span>
                          <span aria-hidden="true" className="text-stone-300 dark:text-stone-600">
                            ·
                          </span>
                          <span className="text-stone-500 dark:text-stone-400 truncate">
                            {art.column}
                          </span>
                        </div>
                        <span className="text-stone-400 dark:text-stone-500 shrink-0">
                          {art.publishedAt}
                        </span>
                      </div>

                      {/* Headline: Salient Lead Story vs Crisp Archive Item */}
                      <h3
                        className={`font-serif tracking-tight text-stone-950 dark:text-stone-50 leading-[1.38] mb-1.5 pr-6 ${
                          isLead
                            ? 'text-[16px] sm:text-[17px] font-bold'
                            : 'text-[14px] font-semibold'
                        } ${isRead && !isSelected ? 'opacity-70' : ''}`}
                      >
                        {art.title}
                      </h3>

                      <p
                        className={`text-xs text-stone-600 dark:text-stone-400 leading-relaxed ${
                          isLead ? 'line-clamp-3' : 'line-clamp-2'
                        }`}
                      >
                        {art.summary}
                      </p>

                      {/* Quiet Footnote Metadata */}
                      <div className="mt-2 flex items-center gap-2 text-[11px] text-stone-400 dark:text-stone-500 tabular-nums">
                        <span>{isFullCached ? '全文已离线' : '实时摘要'}</span>
                        <span aria-hidden="true">·</span>
                        <span>{art.tier === 'offline_archive' ? '存档' : '采编'}</span>
                        {isBookmarked && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-amber-700 dark:text-amber-400 font-medium">
                              已收藏
                            </span>
                          </>
                        )}
                      </div>
                    </button>

                    {/* Quick Bookmark Affordance */}
                    <button
                      type="button"
                      onClick={() => handleToggleBookmark(art.id)}
                      aria-label={isBookmarked ? '取消收藏' : '收藏文章'}
                      title={isBookmarked ? '取消收藏' : '收藏文章'}
                      className={`absolute right-2 top-8 p-1.5 rounded-md transition-opacity cursor-pointer ${
                        isBookmarked
                          ? 'opacity-100 text-amber-700 dark:text-amber-400'
                          : 'opacity-0 group-hover:opacity-100 text-stone-400 hover:text-stone-800 dark:hover:text-stone-200'
                      }`}
                    >
                      <Bookmark className={`w-3.5 h-3.5 ${isBookmarked ? 'fill-current' : ''}`} />
                    </button>
                  </div>
                );
              })
            )}

            {/* Mobile Desktop/Fallback hint when 0 archived in desktop hidden state */}
            {counts.total === 0 && filteredArticles.length === 0 && (
              <div className="hidden md:block p-6 text-xs text-stone-500 dark:text-stone-400 leading-relaxed">
                当前本地库已清空，请从右侧指引直接同步五大权威刊源或导入本地离线备份。
              </div>
            )}
          </div>
        </aside>

        {/* Right Broadsheet Full-Text Reading Canvas */}
        <section
          className={`flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden relative transition-colors md:pl-3 ${
            mobilePane === 'list' ? 'hidden md:flex' : 'flex'
          }`}
        >
          <div
            className={`flex-1 min-h-0 flex flex-col rounded-2xl overflow-hidden relative transition-colors ${paperThemeClass}`}
          >
            {!activeArticle ? (
              counts.total === 0 ? (
                renderEmptyEditionShowcase()
              ) : (
                <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-2">
                  <p className="text-sm font-serif font-semibold text-stone-700 dark:text-stone-200">
                    请从左侧目录选择一篇评论文章展开原文阅读
                  </p>
                  <p className="text-xs text-stone-500 dark:text-stone-400">
                    支持按键 [ / ] 切换上下篇，或点击上方「阅读排版」调整字号与纸张底色
                  </p>
                </div>
              )
            ) : (
              <>
                {/* Sticky Compact Reader Action & Typography Bar */}
                <div className="px-3 sm:px-6 py-2 border-b border-stone-200/80 dark:border-white/10 flex items-center justify-between gap-2 shrink-0 bg-white/60 dark:bg-black/30 backdrop-blur-md">
                  <div className="flex items-center gap-2 min-w-0">
                    {/* Mobile Back to Directory */}
                    <button
                      type="button"
                      onClick={() => setMobilePane('list')}
                      className="md:hidden inline-flex items-center gap-1 py-1 pr-2 text-xs font-semibold text-stone-800 dark:text-stone-200 shrink-0 cursor-pointer"
                    >
                      <ChevronLeft className="w-4 h-4" />
                      <span>目录</span>
                    </button>

                    {/* Desktop Catalog Collapse Toggle */}
                    {!isZenReading && (
                      <button
                        type="button"
                        onClick={() => setIsCatalogCollapsed((v) => !v)}
                        title={isCatalogCollapsed ? '展开文章目录' : '收起目录专注阅读'}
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
                      {readProgressPct > 0 ? ` · 已读 ${readProgressPct}%` : ''}
                    </span>
                  </div>

                  <div className="flex items-center gap-1 sm:gap-1.5 shrink-0 relative">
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
                      <span className="hidden sm:inline">排版</span>
                    </button>

                    <button
                      type="button"
                      onClick={toggleZenReading}
                      title={isZenReading ? '退出专注阅读 (Esc)' : '全屏专注阅读'}
                      className={`hidden md:inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        isZenReading
                          ? 'border-stone-900 bg-stone-900 text-white dark:border-stone-100 dark:bg-stone-100 dark:text-stone-900'
                          : 'border-stone-200 dark:border-white/15 text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-white/10'
                      }`}
                    >
                      {isZenReading ? (
                        <Minimize2 className="w-3.5 h-3.5" />
                      ) : (
                        <Maximize2 className="w-3.5 h-3.5" />
                      )}
                      <span>{isZenReading ? '退出全屏' : '专注'}</span>
                    </button>

                    {isSafeArticleUrl(activeArticle.sourceUrl) && (
                      <button
                        type="button"
                        onClick={() => handleFetchArticleFullText(activeArticle)}
                        disabled={isFetchingArticle}
                        title="在线同步完整正文并存入本地离线库"
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-lg border border-stone-200 dark:border-white/15 text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-white/10 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
                      >
                        <DownloadCloud className="w-3.5 h-3.5" />
                        <span className="hidden lg:inline">
                          {isFetchingArticle ? '加载原文...' : '刷新原文'}
                        </span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleToggleBookmark(activeArticle.id)}
                      aria-label="收藏文章"
                      className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        bookmarkedIds.includes(activeArticle.id)
                          ? 'border-amber-700/40 bg-amber-500/10 text-amber-800 dark:text-amber-300'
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

                    {/* Typography Settings Popover */}
                    {showTypographyPopover && (
                      <div className="absolute right-0 top-full mt-2 z-30 w-72 rounded-xl bg-white dark:bg-neutral-900 border border-stone-200 dark:border-white/15 shadow-xl p-4 space-y-3.5 text-xs">
                        <div className="space-y-1.5">
                          <div className="font-semibold text-stone-600 dark:text-stone-300">
                            字号大小
                          </div>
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
                          <div className="font-semibold text-stone-600 dark:text-stone-300">
                            正文字体与栏宽
                          </div>
                          <div className="grid grid-cols-2 gap-1.5">
                            <button
                              type="button"
                              onClick={() => setReaderPrefs((p) => ({ ...p, fontStyle: 'sans' }))}
                              className={`py-1.5 rounded-lg border font-medium cursor-pointer ${
                                readerPrefs.fontStyle === 'sans'
                                  ? 'bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 border-stone-900'
                                  : 'border-stone-200 dark:border-white/12 text-stone-700 dark:text-stone-300'
                              }`}
                            >
                              现代黑体
                            </button>
                            <button
                              type="button"
                              onClick={() => setReaderPrefs((p) => ({ ...p, fontStyle: 'serif' }))}
                              className={`py-1.5 rounded-lg border font-serif font-medium cursor-pointer ${
                                readerPrefs.fontStyle === 'serif'
                                  ? 'bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 border-stone-900'
                                  : 'border-stone-200 dark:border-white/12 text-stone-700 dark:text-stone-300'
                              }`}
                            >
                              书刊宋体
                            </button>
                            <button
                              type="button"
                              onClick={() => setReaderPrefs((p) => ({ ...p, measure: 'standard' }))}
                              className={`py-1.5 rounded-lg border font-medium cursor-pointer ${
                                readerPrefs.measure === 'standard'
                                  ? 'bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 border-stone-900'
                                  : 'border-stone-200 dark:border-white/12 text-stone-700 dark:text-stone-300'
                              }`}
                            >
                              标准窄栏 (65字)
                            </button>
                            <button
                              type="button"
                              onClick={() => setReaderPrefs((p) => ({ ...p, measure: 'wide' }))}
                              className={`py-1.5 rounded-lg border font-medium cursor-pointer ${
                                readerPrefs.measure === 'wide'
                                  ? 'bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 border-stone-900'
                                  : 'border-stone-200 dark:border-white/12 text-stone-700 dark:text-stone-300'
                              }`}
                            >
                              宽屏舒展 (76字)
                            </button>
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          <div className="font-semibold text-stone-600 dark:text-stone-300">
                            纸张底色
                          </div>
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
                                onClick={() =>
                                  setReaderPrefs((p) => ({ ...p, paperTone: tone.id }))
                                }
                                className={`py-1.5 rounded-lg border font-medium cursor-pointer ${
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

                        <label className="flex items-center justify-between pt-2 border-t border-stone-200/70 dark:border-white/10 cursor-pointer">
                          <span className="font-medium text-stone-700 dark:text-stone-300">
                            正文段落首行缩进两字
                          </span>
                          <input
                            type="checkbox"
                            checked={readerPrefs.indentParagraphs}
                            onChange={(e) =>
                              setReaderPrefs((p) => ({
                                ...p,
                                indentParagraphs: e.target.checked,
                              }))
                            }
                            className="accent-stone-900 dark:accent-stone-100 w-4 h-4 cursor-pointer"
                          />
                        </label>
                      </div>
                    )}
                  </div>
                </div>

                {/* Hairline Reading Depth Progress Indicator */}
                <div className="h-[2px] w-full bg-stone-200/45 dark:bg-white/[0.06] shrink-0">
                  <div
                    className="h-full bg-[#991B1B] dark:bg-[#FCA5A5] transition-[width] duration-150"
                    style={{ width: `${readProgressPct}%` }}
                  />
                </div>

                {/* Spacious Editorial Broadsheet Reading Viewport */}
                <div
                  ref={readerScrollRef}
                  onScroll={handleReaderScroll}
                  onClick={() => {
                    if (showTypographyPopover) setShowTypographyPopover(false);
                  }}
                  className="flex-1 min-h-0 overflow-y-auto px-5 sm:px-9 md:px-14 lg:px-16 py-6 sm:py-9 md:py-11 select-text"
                >
                  <article className={`${measureClass} mx-auto space-y-6`}>
                    {/* 1. Editorial Kicker, Balanced Headline & Reading Telemetry */}
                    <header className="space-y-3 pb-5 border-b border-stone-300/65 dark:border-white/12">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-stone-500 dark:text-stone-400 tabular-nums">
                        <span
                          className={`font-bold ${
                            SOURCE_ACCENT_CLASS[activeArticle.sourceId] ||
                            'text-stone-800 dark:text-stone-200'
                          }`}
                        >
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
                        <span>阅读 {activeArticleMetrics.readMinutes} 分钟</span>
                      </div>

                      <h1 className="text-[22px] sm:text-[26px] md:text-[31px] font-serif font-bold text-stone-950 dark:text-stone-50 leading-[1.32] tracking-tight text-balance">
                        {activeArticle.title}
                      </h1>

                      {/* Inline Section Index for Long Essays */}
                      {sectionAnchors.length >= 2 && (
                        <nav
                          aria-label="文章小节索引"
                          className="pt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-stone-500 dark:text-stone-400"
                        >
                          <span className="font-medium text-stone-600 dark:text-stone-300 shrink-0">
                            本篇小节：
                          </span>
                          {sectionAnchors.map((sec, idx) => (
                            <button
                              key={sec.id}
                              type="button"
                              onClick={() => scrollToSectionHeading(sec.id)}
                              className="hover:text-stone-950 dark:hover:text-white hover:underline text-left cursor-pointer"
                            >
                              0{idx + 1}. {sec.text}
                            </button>
                          ))}
                        </nav>
                      )}
                    </header>

                    {/* 2. ORIGINAL FULL-TEXT ARTICLE BODY (ALWAYS FIRST, IMMEDIATELY UNDER TITLE) */}
                    <div
                      style={{ fontSize: `${readerPrefs.fontSize}px` }}
                      className={`space-y-5 text-stone-800 dark:text-stone-200 leading-[1.88] tracking-[0.01em] font-normal select-text ${bodyFontClass}`}
                    >
                      {isFetchingArticle && activeArticle.paragraphs.length < 4 && (
                        <div className="text-xs text-[#9A3412] dark:text-[#FDBA74] py-2 font-sans">
                          正在从官方信源自动抓取完整原文并写入本地离线库...
                        </div>
                      )}

                      {renderedCleanHtml ? (
                        renderedCleanHtml
                      ) : activeArticle.paragraphs.length > 0 ? (
                        (() => {
                          let h2Counter = 0;
                          return activeArticle.paragraphs.map((para, idx) => {
                            if (para.startsWith('## ')) {
                              h2Counter += 1;
                              const headingText = para.replace(/^##\s*/, '');
                              return (
                                <h2
                                  key={idx}
                                  id={`op-sec-${h2Counter}`}
                                  className="text-[1.12em] sm:text-[1.18em] font-serif font-bold text-stone-950 dark:text-stone-50 pt-5 pb-1 leading-snug scroll-mt-4"
                                >
                                  {headingText}
                                </h2>
                              );
                            }
                            if (para.startsWith('> ')) {
                              return (
                                <blockquote
                                  key={idx}
                                  className="my-4 py-3 px-4 border-y border-stone-300/65 dark:border-white/12 text-stone-700 dark:text-stone-300 italic bg-black/[0.02] dark:bg-white/[0.03]"
                                >
                                  {para.replace(/^>\s*/, '')}
                                </blockquote>
                              );
                            }
                            return (
                              <p
                                key={idx}
                                className={
                                  readerPrefs.indentParagraphs ? 'indent-[2em]' : undefined
                                }
                              >
                                {para}
                              </p>
                            );
                          });
                        })()
                      ) : (
                        <div className="space-y-4">
                          <p>{activeArticle.summary}</p>
                          {isSafeArticleUrl(activeArticle.sourceUrl) && (
                            <p className="text-xs text-stone-500 dark:text-stone-400 font-sans">
                              提示：暂未拉取到完整远程正文（可能受目标站付费墙或网络限制），您可点击上方「刷新原文」或文末「查看原始发布页」阅读完整原文。
                            </p>
                          )}
                        </div>
                      )}
                    </div>

                    {/* 3. POST-ARTICLE EDITORIAL SUMMARY & KEY TAKEAWAYS (STRICTLY BELOW FULL TEXT) */}
                    {(activeArticle.summary ||
                      (activeArticle.keyTakeaways &&
                        activeArticle.keyTakeaways.length > 0)) && (
                      <aside
                        aria-label="原文末编者导读与核心评论要点"
                        className="mt-12 pt-6 border-t border-stone-300/80 dark:border-white/15 space-y-5"
                      >
                        <div className="flex items-center justify-between text-xs text-stone-500 dark:text-stone-400">
                          <span className="font-serif font-bold text-sm text-stone-800 dark:text-stone-100">
                            全文终 · 编者导读与评论要点
                          </span>
                          <span className="tabular-nums">
                            {activeArticleMetrics.hasCachedFullText
                              ? '全文已离线缓存'
                              : activeArticle.tier === 'offline_archive'
                              ? '本地离线存档'
                              : '在线实时采集'}
                          </span>
                        </div>

                        {activeArticle.summary && (
                          <div className="space-y-1.5">
                            <div className="text-xs font-semibold text-stone-600 dark:text-stone-300">
                              导读评述
                            </div>
                            <p className="text-xs sm:text-[13.5px] text-stone-700 dark:text-stone-300 leading-relaxed">
                              {activeArticle.summary}
                            </p>
                          </div>
                        )}

                        {activeArticle.keyTakeaways &&
                          activeArticle.keyTakeaways.length > 0 && (
                            <div className="pt-4 border-t border-stone-200/80 dark:border-white/10 space-y-2">
                              <div className="text-xs font-semibold text-stone-600 dark:text-stone-300">
                                核心立论梳理
                              </div>
                              <ul className="space-y-2 text-xs sm:text-[13.5px] text-stone-700 dark:text-stone-300 leading-relaxed">
                                {activeArticle.keyTakeaways.map((pt, i) => (
                                  <li key={i} className="flex items-start gap-2.5">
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
                    )}

                    {/* 4. Provenance & Continuous Prev/Next Navigation */}
                    <footer className="pt-5 border-t border-stone-200/80 dark:border-white/10 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-stone-500 dark:text-stone-400">
                        <span>
                          信源归属：{activeSourceMeta?.publisher || activeArticle.sourceName} ·{' '}
                          {activeSourceMeta?.cadence || activeArticle.issueLabel}
                        </span>
                        {isSafeArticleUrl(activeArticle.sourceUrl) && (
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

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                        {prevArticle ? (
                          <button
                            type="button"
                            onClick={() => handleSelectArticle(prevArticle)}
                            className="p-3 rounded-lg border border-stone-200/90 dark:border-white/12 hover:bg-black/[0.03] dark:hover:bg-white/[0.05] text-left transition-colors cursor-pointer"
                          >
                            <div className="flex items-center gap-1 text-[11px] text-stone-400 mb-0.5">
                              <ChevronLeft className="w-3.5 h-3.5" />
                              <span>上一篇 · {SOURCE_SHORT_LABEL[prevArticle.sourceId]}</span>
                            </div>
                            <div className="text-xs font-serif font-semibold text-stone-900 dark:text-stone-100 truncate">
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
                            className="p-3 rounded-lg border border-stone-200/90 dark:border-white/12 hover:bg-black/[0.03] dark:hover:bg-white/[0.05] text-right transition-colors cursor-pointer"
                          >
                            <div className="flex items-center justify-end gap-1 text-[11px] text-stone-400 mb-0.5">
                              <span>{SOURCE_SHORT_LABEL[nextArticle.sourceId]} · 下一篇</span>
                              <ChevronRight className="w-3.5 h-3.5" />
                            </div>
                            <div className="text-xs font-serif font-semibold text-stone-900 dark:text-stone-100 truncate">
                              {nextArticle.title}
                            </div>
                          </button>
                        )}
                      </div>
                    </footer>
                  </article>
                </div>

                {/* Subtle Back-to-Top Control on Long Articles */}
                {showBackToTop && (
                  <button
                    type="button"
                    onClick={scrollReaderToTop}
                    aria-label="回到正文顶部"
                    title="回到顶部"
                    className="absolute right-4 bottom-4 z-20 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/90 dark:bg-neutral-900/90 border border-stone-200/90 dark:border-white/15 text-xs font-medium text-stone-700 dark:text-stone-200 shadow-sm hover:bg-white dark:hover:bg-neutral-800 transition-opacity cursor-pointer"
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">顶部</span>
                  </button>
                )}
              </>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
