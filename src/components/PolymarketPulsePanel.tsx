import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Activity,
  ChevronLeft,
  Clock,
  Info,
  Search,
  Sparkles,
  TrendingUp,
  WifiOff,
  X,
} from 'lucide-react';
import type { Language } from '../types/calendar';
import { getMarketTrendTheme } from '../utils/financeService';
import { loadPolymarketSnapshotIdb } from '../utils/offlineDb';
import { BACK_PRIORITY, useSystemBackLayer } from '../utils/systemBack';
import {
  type PolymarketCategory,
  type PolymarketEventItem,
  type PolymarketLangMode,
  type PolymarketSourceLayer,
  convertZhCnToZhTw,
  fetchPolymarketMacroPulse,
  formatPolymarketVolume,
  localizePolymarketText,
  normalizeEnKey,
  resolvePolymarketLangMode,
  resolveSimplifiedTranslations,
} from '../utils/polymarketService';

interface PolymarketPulsePanelProps {
  language: Language;
  refreshTrigger: number;
  onSyncMetaChange?: (isSyncing: boolean, updatedAt?: string) => void;
  onOverlayVisibilityChange?: (isOpen: boolean) => void;
  onToast?: (msg: string) => void;
}

interface UiDictionary {
  cats: Array<{ id: PolymarketCategory; label: string }>;
  catLabels: Record<Exclude<PolymarketCategory, 'all'> | 'other', string>;
  searchPlaceholder: string;
  offlineBadge: string;
  liveBadge: string;
  proxyBadge: string;
  translatingHint: string;
  eventsCount: (n: number) => string;
  yesLabel: string;
  noLabel: string;
  vol24hLabel: string;
  totalVolLabel: string;
  liqLabel: string;
  endLabel: string;
  moreOptionsCue: (total: number) => string;
  emptyTitle: string;
  emptyDesc: string;
  loadingText: string;
  disclaimer: string;
  drawerTitle: string;
  drawerBackLabel: string;
  drawerOutcomesTitle: (n: number) => string;
  drawerDisclaimer: string;
  syncedToast: string;
  syncedOfflineToast: string;
  enOriginalPrefix: string;
  timeSeriesTag: string;
}

const UI_TEXT: Record<PolymarketLangMode, UiDictionary> = {
  'zh-CN': {
    cats: [
      { id: 'all', label: '全部热门' },
      { id: 'macro', label: '美联储/宏观' },
      { id: 'geopolitics', label: '地缘/政经' },
      { id: 'tech', label: 'AI/科技' },
      { id: 'commodities', label: '大宗/资产' },
    ],
    catLabels: {
      macro: '美联储/宏观',
      geopolitics: '地缘/政经',
      tech: 'AI/科技',
      commodities: '大宗/资产',
      other: '宏观热点',
    },
    searchPlaceholder: '搜索议题（支持简/繁/英文关键词）',
    offlineBadge: '离线快照',
    liveBadge: '实时风向',
    proxyBadge: '边缘节点',
    translatingHint: '译文同步中...',
    eventsCount: (n) => `共 ${n} 项追踪议题`,
    yesLabel: '是 (Yes)',
    noLabel: '否 (No)',
    vol24hLabel: '24h量',
    totalVolLabel: '总成交',
    liqLabel: '流动性',
    endLabel: '截至',
    moreOptionsCue: (total) => `查看全部 ${total} 项隐含概率分布`,
    emptyTitle: '暂无匹配的宏观风向议题',
    emptyDesc: '尝试切换顶部分类、清空搜索词或点击右上角刷新重试。',
    loadingText: '正在采集 Polymarket 全球宏观风向...',
    disclaimer:
      '只读宏观研究参考 · 数据源自 Polymarket 公开隐含概率（Implied Probability），不构成任何投资或交易建议。',
    drawerTitle: '议题概率全景拆解',
    drawerBackLabel: '返回',
    drawerOutcomesTitle: (n) => `全部分项隐含概率（${n} 项）`,
    drawerDisclaimer:
      '本页面为纯只读宏观情绪观察终端，仅展示公开市场概率与成交量，不提供任何下单或钱包交互功能。',
    syncedToast: '全球宏观风向已同步',
    syncedOfflineToast: '直连超时，已展示最近离线快照',
    enOriginalPrefix: '原文',
    timeSeriesTag: '时间序列',
  },
  'zh-TW': {
    cats: [
      { id: 'all', label: '全部熱門' },
      { id: 'macro', label: '聯準會/宏觀' },
      { id: 'geopolitics', label: '地緣/政經' },
      { id: 'tech', label: 'AI/科技' },
      { id: 'commodities', label: '大宗/資產' },
    ],
    catLabels: {
      macro: '聯準會/宏觀',
      geopolitics: '地緣/政經',
      tech: 'AI/科技',
      commodities: '大宗/資產',
      other: '宏觀熱點',
    },
    searchPlaceholder: '搜尋議題（支援簡/繁/英文關鍵字）',
    offlineBadge: '離線快照',
    liveBadge: '即時風向',
    proxyBadge: '邊緣節點',
    translatingHint: '翻譯同步中...',
    eventsCount: (n) => `共 ${n} 項追蹤議題`,
    yesLabel: '是 (Yes)',
    noLabel: '否 (No)',
    vol24hLabel: '24h量',
    totalVolLabel: '總成交',
    liqLabel: '流動性',
    endLabel: '截至',
    moreOptionsCue: (total) => `查看全部 ${total} 項隱含機率分佈`,
    emptyTitle: '暫無符合的宏觀風向議題',
    emptyDesc: '請嘗試切換分類、清除搜尋關鍵字或點擊重新整理。',
    loadingText: '正在同步 Polymarket 全球宏觀風向...',
    disclaimer:
      '純唯讀宏觀研究參考 · 數據源自 Polymarket 公開隱含機率（Implied Probability），不構成任何投資或交易建議。',
    drawerTitle: '議題機率全景拆解',
    drawerBackLabel: '返回',
    drawerOutcomesTitle: (n) => `全部分項隱含機率（${n} 項）`,
    drawerDisclaimer:
      '本頁面為純唯讀宏觀情緒觀察終端，僅展示公開市場機率與成交量，不提供任何下單或錢包互動功能。',
    syncedToast: '全球宏觀風向已同步',
    syncedOfflineToast: '連線逾時，已載入最近離線快照',
    enOriginalPrefix: '原文',
    timeSeriesTag: '時間序列',
  },
  en: {
    cats: [
      { id: 'all', label: 'All' },
      { id: 'macro', label: 'Fed & Macro' },
      { id: 'geopolitics', label: 'Geopolitics' },
      { id: 'tech', label: 'AI & Tech' },
      { id: 'commodities', label: 'Commodities' },
    ],
    catLabels: {
      macro: 'Fed & Macro',
      geopolitics: 'Geopolitics',
      tech: 'AI & Tech',
      commodities: 'Commodities',
      other: 'Macro Pulse',
    },
    searchPlaceholder: 'Search events, candidates, rates, or assets...',
    offlineBadge: 'Offline Snapshot',
    liveBadge: 'Live Odds',
    proxyBadge: 'Edge Relay',
    translatingHint: 'Updating...',
    eventsCount: (n) => `${n} active markets`,
    yesLabel: 'Yes',
    noLabel: 'No',
    vol24hLabel: '24h Vol',
    totalVolLabel: 'Total',
    liqLabel: 'Liq',
    endLabel: 'Ends',
    moreOptionsCue: (total) => `View all ${total} outcomes`,
    emptyTitle: 'No matching macro sentiment markets',
    emptyDesc: 'Try switching categories, clearing search, or refreshing.',
    loadingText: 'Loading Polymarket macro sentiment...',
    disclaimer:
      'Read-only research reference powered by Polymarket implied probabilities. Not financial or trading advice.',
    drawerTitle: 'Full Outcome Distribution',
    drawerBackLabel: 'Back',
    drawerOutcomesTitle: (n) => `All Active Outcomes (${n})`,
    drawerDisclaimer:
      'Strictly read-only macro sentiment terminal. No betting, order entry, or wallet connections.',
    syncedToast: 'Macro sentiment synced',
    syncedOfflineToast: 'Network timeout — showing cached snapshot',
    enOriginalPrefix: 'Original',
    timeSeriesTag: 'Timeline',
  },
};

function formatTimeHHMMSS(ts: number): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

function formatDeltaBadge(deltaPctPts: number | null): string | null {
  if (deltaPctPts === null || !Number.isFinite(deltaPctPts)) return null;
  if (Math.abs(deltaPctPts) < 0.05) return '0.0%';
  return `${deltaPctPts > 0 ? '+' : ''}${deltaPctPts.toFixed(1)}%`;
}

export const PolymarketPulsePanel: React.FC<PolymarketPulsePanelProps> = ({
  language,
  refreshTrigger,
  onSyncMetaChange,
  onOverlayVisibilityChange,
  onToast,
}) => {
  const langMode = useMemo(() => resolvePolymarketLangMode(language), [language]);
  const copy = UI_TEXT[langMode];

  const [events, setEvents] = useState<PolymarketEventItem[]>([]);
  const [sourceLayer, setSourceLayer] = useState<PolymarketSourceLayer>('offline');
  const [isOfflineSnapshot, setIsOfflineSnapshot] = useState(false);
  const [isInitialLoading, setIsInitialLoading] = useState(true);
  const [isTranslating, setIsTranslating] = useState(false);
  const [activeCategory, setActiveCategory] = useState<PolymarketCategory>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [zhCnMap, setZhCnMap] = useState<Map<string, string>>(() => new Map());
  const [selectedEvent, setSelectedEvent] = useState<PolymarketEventItem | null>(null);

  const sessionRef = useRef(0);
  const hasHydratedRef = useRef(false);
  const lastRefreshTriggerRef = useRef(refreshTrigger);

  // Sync overlay visibility with parent ToolsView (`suppressToolCloseDataBack`)
  useEffect(() => {
    onOverlayVisibilityChange?.(Boolean(selectedEvent));
    return () => {
      onOverlayVisibilityChange?.(false);
    };
  }, [selectedEvent, onOverlayVisibilityChange]);

  // System Back layer for full-outcomes detail drawer
  useSystemBackLayer(
    Boolean(selectedEvent),
    () => setSelectedEvent(null),
    BACK_PRIORITY.MODAL,
    'polymarket-wind-detail'
  );

  // Sync feed fetcher (3-layer pipeline)
  const syncFeed = useCallback(
    async (manual: boolean) => {
      onSyncMetaChange?.(true);
      try {
        // Hydrate instant offline snapshot on very first paint if empty
        if (!hasHydratedRef.current) {
          hasHydratedRef.current = true;
          const cachedSnap = await loadPolymarketSnapshotIdb<PolymarketEventItem>();
          if (cachedSnap && cachedSnap.events.length > 0) {
            setEvents(cachedSnap.events);
            setSourceLayer('offline');
            setIsOfflineSnapshot(true);
            setIsInitialLoading(false);
            onSyncMetaChange?.(true, formatTimeHHMMSS(cachedSnap.updatedAt));
          }
        }

        const result = await fetchPolymarketMacroPulse(manual);
        if (result.events.length > 0) {
          setEvents(result.events);
          setSourceLayer(result.sourceLayer);
          setIsOfflineSnapshot(result.isOfflineSnapshot);
          setSelectedEvent((prev) =>
            prev ? result.events.find((e) => e.id === prev.id) || prev : null
          );
          onSyncMetaChange?.(false, formatTimeHHMMSS(result.fetchedAt));
          if (manual) {
            onToast?.(result.isOfflineSnapshot ? copy.syncedOfflineToast : copy.syncedToast);
          }
        } else {
          setIsOfflineSnapshot(result.isOfflineSnapshot);
          onSyncMetaChange?.(false, formatTimeHHMMSS(result.fetchedAt));
        }
      } catch {
        onSyncMetaChange?.(false);
      } finally {
        setIsInitialLoading(false);
      }
    },
    [copy.syncedOfflineToast, copy.syncedToast, onSyncMetaChange, onToast]
  );

  // Initial mount fetch
  useEffect(() => {
    void syncFeed(false);
  }, [syncFeed]);

  // Respond to parent refresh button
  useEffect(() => {
    if (refreshTrigger !== lastRefreshTriggerRef.current) {
      lastRefreshTriggerRef.current = refreshTrigger;
      if (refreshTrigger > 0) {
        void syncFeed(true);
      }
    }
  }, [refreshTrigger, syncFeed]);

  // Tri-lingual translation orchestrator with strict sessionRef anti-race guard
  useEffect(() => {
    sessionRef.current += 1;
    const mySession = sessionRef.current;

    if (langMode === 'en' || events.length === 0) {
      setIsTranslating(false);
      return;
    }

    let cancelled = false;
    setIsTranslating(true);

    void resolveSimplifiedTranslations(events, {
      sessionValid: () => !cancelled && sessionRef.current === mySession,
      onPartialUpdate: (partialMap) => {
        if (!cancelled && sessionRef.current === mySession) {
          setZhCnMap(partialMap);
        }
      },
    })
      .then((finalMap) => {
        if (!cancelled && sessionRef.current === mySession) {
          setZhCnMap(finalMap);
          setIsTranslating(false);
        }
      })
      .catch(() => {
        if (!cancelled && sessionRef.current === mySession) {
          setIsTranslating(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [events, langMode]);

  // Tri-lingual search matching across zh-CN, zh-TW, and en simultaneously
  const filteredEvents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return events.filter((ev) => {
      if (activeCategory !== 'all' && ev.category !== activeCategory) {
        return false;
      }
      if (!q) return true;

      const titleKey = normalizeEnKey(ev.titleEn);
      const titleCn = zhCnMap.get(titleKey) || '';
      const titleTw = titleCn ? convertZhCnToZhTw(titleCn) : '';

      if (
        titleKey.toLowerCase().includes(q) ||
        titleCn.toLowerCase().includes(q) ||
        titleTw.toLowerCase().includes(q)
      ) {
        return true;
      }

      for (const opt of ev.options) {
        const optKey = normalizeEnKey(opt.labelEn);
        const optCn = zhCnMap.get(optKey) || '';
        const optTw = optCn ? convertZhCnToZhTw(optCn) : '';
        if (
          optKey.toLowerCase().includes(q) ||
          optCn.toLowerCase().includes(q) ||
          optTw.toLowerCase().includes(q)
        ) {
          return true;
        }
      }

      return false;
    });
  }, [events, activeCategory, searchQuery, zhCnMap]);

  const getLocalized = useCallback(
    (rawEn: string) => localizePolymarketText(rawEn, langMode, zhCnMap),
    [langMode, zhCnMap]
  );

  // Full-Outcomes Portal Detail Drawer
  const detailDrawer = selectedEvent
    ? (() => {
        const localizedTitle = getLocalized(selectedEvent.titleEn);
        const showEnSubline =
          langMode !== 'en' &&
          normalizeEnKey(localizedTitle) !== normalizeEnKey(selectedEvent.titleEn);

        const drawerNode = (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto px-2.5 sm:px-5 pt-[max(1rem,calc(env(safe-area-inset-top)+0.5rem))] pb-[max(1rem,calc(env(safe-area-inset-bottom)+0.5rem))] bg-black/55 backdrop-blur-md select-none animate-modal-backdrop"
            onClick={(e) => {
              if (e.target === e.currentTarget) setSelectedEvent(null);
            }}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label={localizedTitle}
              className="my-auto w-full max-w-xl sm:max-w-2xl max-h-[calc(100dvh-2rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] flex flex-col overflow-hidden rounded-[22px] bg-white/96 dark:bg-neutral-900/96 [.amoled-mode_&]:bg-neutral-950 backdrop-blur-2xl border border-neutral-200/90 dark:border-neutral-800 shadow-2xl p-3.5 sm:p-5 gap-3 animate-modal-sheet"
            >
              {/* Header with exclusive `data-back="true"` */}
              <div className="shrink-0 flex items-start justify-between gap-2.5 border-b border-neutral-200/70 dark:border-white/10 pb-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  <button
                    type="button"
                    data-back="true"
                    aria-label={copy.drawerBackLabel}
                    onClick={() => setSelectedEvent(null)}
                    className="min-w-[40px] min-h-[40px] w-10 h-10 rounded-xl bg-neutral-100/90 dark:bg-white/[0.08] hover:bg-neutral-200/80 dark:hover:bg-white/15 border border-neutral-200/70 dark:border-white/12 text-neutral-700 dark:text-neutral-200 flex items-center justify-center active:scale-95 transition-all cursor-pointer shrink-0"
                  >
                    <ChevronLeft className="w-5 h-5" />
                  </button>
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="px-2 py-0.5 rounded-md bg-blue-500/12 text-blue-700 dark:text-blue-300 text-[10.5px] font-bold">
                        {copy.catLabels[selectedEvent.category]}
                      </span>
                      {selectedEvent.isTimeSeries && (
                        <span className="px-2 py-0.5 rounded-md bg-amber-500/12 text-amber-700 dark:text-amber-300 text-[10.5px] font-bold">
                          {copy.timeSeriesTag}
                        </span>
                      )}
                      <span className="text-[11px] font-mono tabular-nums text-neutral-500 dark:text-neutral-400">
                        {copy.endLabel} {selectedEvent.endDate}
                      </span>
                    </div>
                    <h3 className="text-base sm:text-lg font-extrabold text-neutral-950 dark:text-white leading-snug">
                      {localizedTitle}
                    </h3>
                    {showEnSubline && (
                      <p className="text-[11.5px] text-neutral-500 dark:text-neutral-400 leading-snug select-text">
                        {copy.enOriginalPrefix}: {selectedEvent.titleEn}
                      </p>
                    )}
                  </div>
                </div>
              </div>

              {/* Research Volume & Liquidity Summary */}
              <div className="shrink-0 grid grid-cols-3 gap-2">
                <div className="rounded-xl bg-neutral-100/85 dark:bg-white/[0.05] border border-neutral-200/70 dark:border-white/10 px-3 py-2">
                  <div className="text-[10.5px] font-semibold text-neutral-500 dark:text-neutral-400">
                    {copy.vol24hLabel}
                  </div>
                  <div className="text-sm font-black font-mono tabular-nums text-neutral-900 dark:text-white mt-0.5">
                    {formatPolymarketVolume(selectedEvent.volume24hr, langMode)}
                  </div>
                </div>
                <div className="rounded-xl bg-neutral-100/85 dark:bg-white/[0.05] border border-neutral-200/70 dark:border-white/10 px-3 py-2">
                  <div className="text-[10.5px] font-semibold text-neutral-500 dark:text-neutral-400">
                    {copy.totalVolLabel}
                  </div>
                  <div className="text-sm font-black font-mono tabular-nums text-neutral-900 dark:text-white mt-0.5">
                    {formatPolymarketVolume(selectedEvent.totalVolume, langMode)}
                  </div>
                </div>
                <div className="rounded-xl bg-neutral-100/85 dark:bg-white/[0.05] border border-neutral-200/70 dark:border-white/10 px-3 py-2">
                  <div className="text-[10.5px] font-semibold text-neutral-500 dark:text-neutral-400">
                    {copy.liqLabel}
                  </div>
                  <div className="text-sm font-black font-mono tabular-nums text-neutral-900 dark:text-white mt-0.5">
                    {formatPolymarketVolume(selectedEvent.liquidity, langMode)}
                  </div>
                </div>
              </div>

              {/* All Outcomes List */}
              <div className="flex-1 min-h-0 overflow-y-auto space-y-2 pe-0.5">
                <div className="text-xs font-bold text-neutral-600 dark:text-neutral-300 px-0.5">
                  {copy.drawerOutcomesTitle(
                    selectedEvent.isBinary ? 2 : selectedEvent.options.length
                  )}
                </div>

                {selectedEvent.isBinary ? (
                  <div className="space-y-2">
                    {[
                      {
                        key: 'yes',
                        label: copy.yesLabel,
                        enSub: 'Yes',
                        prob: selectedEvent.yesProb,
                        delta: selectedEvent.oneDayChangePctPts,
                        barClass: 'bg-emerald-500/80 dark:bg-emerald-400/80',
                      },
                      {
                        key: 'no',
                        label: copy.noLabel,
                        enSub: 'No',
                        prob: Number((100 - selectedEvent.yesProb).toFixed(1)),
                        delta:
                          selectedEvent.oneDayChangePctPts !== null
                            ? Number((-selectedEvent.oneDayChangePctPts).toFixed(1))
                            : null,
                        barClass: 'bg-slate-400/75 dark:bg-slate-500/75',
                      },
                    ].map((row) => {
                      const deltaStr = formatDeltaBadge(row.delta);
                      const isPos = (row.delta ?? 0) >= 0;
                      const trend = getMarketTrendTheme(language, isPos);
                      return (
                        <div
                          key={row.key}
                          className="rounded-xl bg-neutral-50/90 dark:bg-white/[0.04] border border-neutral-200/75 dark:border-white/10 px-3 py-2.5 space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs sm:text-sm font-bold text-neutral-900 dark:text-neutral-100">
                              {row.label}
                            </span>
                            <div className="flex items-center gap-2 shrink-0 font-mono tabular-nums">
                              {deltaStr && (
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10.5px] font-bold ${
                                    Math.abs(row.delta ?? 0) < 0.05
                                      ? 'bg-neutral-200/80 dark:bg-white/10 text-neutral-600 dark:text-neutral-300'
                                      : trend.badgeClass
                                  }`}
                                >
                                  {deltaStr}
                                </span>
                              )}
                              <span className="text-sm sm:text-base font-black text-neutral-950 dark:text-white min-w-[54px] text-end">
                                {row.prob.toFixed(1)}%
                              </span>
                            </div>
                          </div>
                          <div className="h-2 rounded-full bg-neutral-200/80 dark:bg-white/10 overflow-hidden">
                            <div
                              className={`h-full rounded-full ${row.barClass} transition-all`}
                              style={{ width: `${Math.max(2, Math.min(100, row.prob))}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="space-y-2">
                    {selectedEvent.options.map((opt, idx) => {
                      const localizedOpt = getLocalized(opt.labelEn);
                      const showOptEn =
                        langMode !== 'en' &&
                        normalizeEnKey(localizedOpt) !== normalizeEnKey(opt.labelEn);
                      const deltaStr = formatDeltaBadge(opt.oneDayChangePctPts);
                      const trend = getMarketTrendTheme(
                        language,
                        (opt.oneDayChangePctPts ?? 0) >= 0
                      );

                      return (
                        <div
                          key={opt.id}
                          className="rounded-xl bg-neutral-50/90 dark:bg-white/[0.04] border border-neutral-200/75 dark:border-white/10 px-3 py-2.5 space-y-1.5"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="flex items-baseline gap-1.5">
                                <span className="text-[10.5px] font-mono tabular-nums font-bold text-neutral-400 shrink-0">
                                  #{idx + 1}
                                </span>
                                <span className="text-xs sm:text-sm font-bold text-neutral-900 dark:text-neutral-100 leading-snug">
                                  {localizedOpt}
                                </span>
                              </div>
                              {showOptEn && (
                                <div className="text-[10.5px] text-neutral-500 dark:text-neutral-400 truncate ps-5 mt-0.5">
                                  {opt.labelEn}
                                </div>
                              )}
                            </div>

                            <div className="flex items-center gap-2 shrink-0 font-mono tabular-nums">
                              {deltaStr && (
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10.5px] font-bold ${
                                    Math.abs(opt.oneDayChangePctPts ?? 0) < 0.05
                                      ? 'bg-neutral-200/80 dark:bg-white/10 text-neutral-600 dark:text-neutral-300'
                                      : trend.badgeClass
                                  }`}
                                >
                                  {deltaStr}
                                </span>
                              )}
                              <span className="text-sm sm:text-base font-black text-neutral-950 dark:text-white min-w-[54px] text-end">
                                {opt.prob.toFixed(1)}%
                              </span>
                            </div>
                          </div>

                          <div className="h-2 rounded-full bg-neutral-200/80 dark:bg-white/10 overflow-hidden">
                            <div
                              className={`h-full rounded-full transition-all ${
                                idx === 0
                                  ? 'bg-blue-500 dark:bg-blue-400'
                                  : idx === 1
                                  ? 'bg-indigo-400 dark:bg-indigo-400/80'
                                  : 'bg-slate-400 dark:bg-slate-500'
                              }`}
                              style={{ width: `${Math.max(1.5, Math.min(100, opt.prob))}%` }}
                            />
                          </div>

                          {opt.volume > 0 && (
                            <div className="text-[10.5px] font-mono tabular-nums text-neutral-400 dark:text-neutral-500 text-end">
                              {copy.totalVolLabel} {formatPolymarketVolume(opt.volume, langMode)}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Pure Read-Only Compliance Footer */}
              <div className="shrink-0 rounded-xl bg-neutral-100/80 dark:bg-white/[0.04] border border-neutral-200/70 dark:border-white/10 px-3 py-2 flex items-start gap-2 text-[11px] text-neutral-500 dark:text-neutral-400 leading-relaxed">
                <Info className="w-3.5 h-3.5 text-blue-500 shrink-0 mt-0.5" />
                <span>{copy.drawerDisclaimer}</span>
              </div>
            </div>
          </div>
        );

        return typeof document !== 'undefined'
          ? createPortal(drawerNode, document.body)
          : drawerNode;
      })()
    : null;

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-2 overflow-hidden">
      {/* Single-Row Horizontally Scrollable Macro Sentiment Category Bar */}
      <div className="shrink-0 flex items-center gap-1.5 overflow-x-auto no-scrollbar whitespace-nowrap py-0.5">
        {copy.cats.map((cat) => {
          const isActive = activeCategory === cat.id;
          return (
            <button
              key={cat.id}
              type="button"
              onClick={() => setActiveCategory(cat.id)}
              className={`px-3 py-1.5 rounded-full text-xs transition-all cursor-pointer shrink-0 border ${
                isActive
                  ? 'bg-neutral-900 dark:bg-white text-white dark:text-neutral-950 border-neutral-900 dark:border-white font-bold shadow-xs'
                  : 'bg-neutral-100/90 dark:bg-white/[0.06] text-neutral-600 dark:text-neutral-300 border-neutral-200/75 dark:border-white/10 hover:bg-white dark:hover:bg-white/10 font-medium'
              }`}
            >
              {cat.label}
            </button>
          );
        })}
      </div>

      {/* Compact Tri-Lingual Search & Status Strip */}
      <div className="shrink-0 flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[180px]">
          <Search className="w-3.5 h-3.5 text-neutral-400 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            }}
            placeholder={copy.searchPlaceholder}
            aria-label={copy.searchPlaceholder}
            className="w-full ps-8 pe-8 py-1.5 rounded-xl bg-neutral-100/90 dark:bg-white/[0.06] border border-neutral-200/75 dark:border-white/10 text-xs text-neutral-900 dark:text-neutral-100 placeholder:text-neutral-400 focus:outline-none focus:ring-2 focus:ring-blue-500/35"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear"
              className="absolute end-2 top-1/2 -translate-y-1/2 w-5 h-5 rounded-full hover:bg-neutral-200/80 dark:hover:bg-white/15 flex items-center justify-center text-neutral-400 cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5 text-[11px] shrink-0">
          {isOfflineSnapshot ? (
            <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-500/12 text-amber-700 dark:text-amber-300 border border-amber-500/20 font-semibold">
              <WifiOff className="w-3 h-3" />
              <span>{copy.offlineBadge}</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20 font-semibold">
              <TrendingUp className="w-3 h-3" />
              <span>{sourceLayer === 'proxy' ? copy.proxyBadge : copy.liveBadge}</span>
            </span>
          )}
          {isTranslating && langMode !== 'en' && (
            <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-blue-500/10 text-blue-600 dark:text-blue-300 font-medium">
              <Sparkles className="w-3 h-3 animate-pulse" />
              <span>{copy.translatingHint}</span>
            </span>
          )}
          <span className="text-neutral-500 dark:text-neutral-400 font-medium tabular-nums hidden sm:inline">
            {copy.eventsCount(filteredEvents.length)}
          </span>
        </div>
      </div>

      {/* Main Scrollable Macro Sentiment Cards */}
      <div className="flex-1 min-h-0 overflow-y-auto space-y-2.5 py-0.5 pb-24 pe-0.5">
        {isInitialLoading && events.length === 0 ? (
          <div className="py-14 flex flex-col items-center justify-center gap-2 text-xs text-neutral-400">
            <Activity className="w-5 h-5 text-blue-500 animate-pulse" />
            <span>{copy.loadingText}</span>
          </div>
        ) : filteredEvents.length === 0 ? (
          <div className="rounded-2xl bg-neutral-50/90 dark:bg-white/[0.04] border border-neutral-200/75 dark:border-white/10 p-8 text-center space-y-1.5">
            <div className="text-sm font-bold text-neutral-800 dark:text-neutral-200">
              {copy.emptyTitle}
            </div>
            <p className="text-xs text-neutral-500 dark:text-neutral-400">{copy.emptyDesc}</p>
          </div>
        ) : (
          filteredEvents.map((ev) => {
            const localizedTitle = getLocalized(ev.titleEn);
            const deltaStr = formatDeltaBadge(ev.oneDayChangePctPts);
            const trendTheme = getMarketTrendTheme(language, (ev.oneDayChangePctPts ?? 0) >= 0);
            const noProb = Number((100 - ev.yesProb).toFixed(1));

            return (
              <button
                key={ev.id}
                type="button"
                onClick={() => setSelectedEvent(ev)}
                className="w-full text-start rounded-2xl bg-white/95 dark:bg-white/[0.05] border border-neutral-200/75 dark:border-white/10 hover:border-blue-400/60 dark:hover:border-blue-400/50 hover:bg-white dark:hover:bg-white/[0.08] transition-all cursor-pointer group p-3.5 sm:p-4 space-y-2.5 shadow-2xs"
              >
                {/* Card Top Meta Row */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="px-2 py-0.5 rounded-md bg-neutral-100 dark:bg-white/[0.08] text-neutral-600 dark:text-neutral-300 text-[10.5px] font-bold shrink-0">
                      {copy.catLabels[ev.category]}
                    </span>
                    {ev.isTimeSeries && (
                      <span className="px-1.5 py-0.5 rounded-md bg-amber-500/10 text-amber-700 dark:text-amber-300 text-[10px] font-semibold shrink-0">
                        {copy.timeSeriesTag}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0 font-mono tabular-nums">
                    {ev.isBinary && deltaStr && (
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10.5px] font-bold ${
                          Math.abs(ev.oneDayChangePctPts ?? 0) < 0.05
                            ? 'bg-neutral-100 dark:bg-white/10 text-neutral-500 dark:text-neutral-400'
                            : trendTheme.badgeClass
                        }`}
                      >
                        24h {deltaStr}
                      </span>
                    )}
                    <span className="inline-flex items-center gap-1 text-[11px] text-neutral-400 dark:text-neutral-500">
                      <Clock className="w-3 h-3" />
                      <span>{ev.endDate}</span>
                    </span>
                  </div>
                </div>

                {/* Event Title */}
                <div className="text-sm sm:text-[15px] font-extrabold text-neutral-900 dark:text-neutral-50 leading-snug group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors">
                  {localizedTitle}
                </div>

                {/* Probability Visualization: Binary vs Multi-Option */}
                {ev.isBinary ? (
                  <div className="space-y-1.5 pt-0.5">
                    <div className="flex items-baseline justify-between gap-2 font-mono tabular-nums">
                      <div className="flex items-baseline gap-1.5">
                        <span className="text-xl sm:text-2xl font-black text-emerald-600 dark:text-emerald-400">
                          {ev.yesProb.toFixed(1)}%
                        </span>
                        <span className="text-[11px] font-sans font-bold text-neutral-500 dark:text-neutral-400">
                          {copy.yesLabel}
                        </span>
                      </div>
                      <span className="text-xs font-bold text-neutral-500 dark:text-neutral-400">
                        {copy.noLabel} {noProb.toFixed(1)}%
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-neutral-200/85 dark:bg-white/10 overflow-hidden flex">
                      <div
                        className="h-full bg-emerald-500 dark:bg-emerald-400 transition-all"
                        style={{ width: `${Math.max(2, Math.min(98, ev.yesProb))}%` }}
                      />
                    </div>
                  </div>
                ) : (
                  <div className="space-y-1.5 pt-0.5">
                    {ev.options.slice(0, 3).map((opt, idx) => {
                      const localizedOpt = getLocalized(opt.labelEn);
                      const optDeltaStr = formatDeltaBadge(opt.oneDayChangePctPts);
                      const optTrend = getMarketTrendTheme(
                        language,
                        (opt.oneDayChangePctPts ?? 0) >= 0
                      );

                      return (
                        <div key={opt.id} className="space-y-1">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-semibold text-neutral-700 dark:text-neutral-200 truncate">
                              {localizedOpt}
                            </span>
                            <div className="flex items-center gap-1.5 shrink-0 font-mono tabular-nums">
                              {optDeltaStr && Math.abs(opt.oneDayChangePctPts ?? 0) >= 0.1 && (
                                <span
                                  className={`text-[10px] font-bold ${optTrend.textClass}`}
                                >
                                  {optDeltaStr}
                                </span>
                              )}
                              <span className="font-extrabold text-neutral-950 dark:text-white min-w-[46px] text-end">
                                {opt.prob.toFixed(1)}%
                              </span>
                            </div>
                          </div>
                          <div className="h-1.5 rounded-full bg-neutral-100 dark:bg-white/[0.07] overflow-hidden">
                            <div
                              className={`h-full rounded-full transition-all ${
                                idx === 0
                                  ? 'bg-blue-500 dark:bg-blue-400'
                                  : idx === 1
                                  ? 'bg-indigo-400/90 dark:bg-indigo-400/75'
                                  : 'bg-slate-400/80 dark:bg-slate-500/80'
                              }`}
                              style={{ width: `${Math.max(1.5, Math.min(100, opt.prob))}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}

                    {ev.options.length > 3 && (
                      <div className="text-[11px] font-semibold text-blue-600 dark:text-blue-400 pt-0.5">
                        {copy.moreOptionsCue(ev.options.length)} →
                      </div>
                    )}
                  </div>
                )}

                {/* Card Footer Metrics */}
                <div className="pt-1 border-t border-neutral-100 dark:border-white/[0.06] flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-neutral-500 dark:text-neutral-400">
                  <div className="flex items-center gap-3">
                    <span>
                      {copy.vol24hLabel} {formatPolymarketVolume(ev.volume24hr, langMode)}
                    </span>
                    <span>
                      {copy.totalVolLabel} {formatPolymarketVolume(ev.totalVolume, langMode)}
                    </span>
                  </div>
                  <span>
                    {copy.liqLabel} {formatPolymarketVolume(ev.liquidity, langMode)}
                  </span>
                </div>
              </button>
            );
          })
        )}

        {/* Read-Only Implied Probability Disclaimer */}
        <div className="rounded-2xl bg-neutral-100/80 dark:bg-white/[0.04] border border-neutral-200/70 dark:border-white/10 px-3.5 py-2.5 flex items-start gap-2 text-[11px] text-neutral-500 dark:text-neutral-400 leading-relaxed">
          <Info className="w-3.5 h-3.5 text-blue-500 shrink-0 mt-0.5" />
          <span>{copy.disclaimer}</span>
        </div>
      </div>

      {detailDrawer}
    </div>
  );
};

export default PolymarketPulsePanel;
