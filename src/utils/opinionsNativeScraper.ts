/**
 * On-Device Native Direct Scraper Engine for all 6 Authoritative Commentary Outlets
 * (`qiushi`, `zjxc`, `zaobao`, `lifeweek`, `liaowang`, `yicai`) + Card Click Full-Text Hydrator.
 *
 * Uses `CapacitorHttp.request` inside Android APK runtime (bypassing WebView CORS
 * with custom User-Agent, Referer, Origin, ArrayBuffer Base64 decoding, GB18030/UTF-8 detection,
 * and timeout control), with a clean browser `fetch` fallback on desktop/web.
 */

import type { OpinionArticle, OpinionSourceId } from '../data/opinionsArchivePack';
import { OPINION_SOURCE_MAP } from '../data/opinionsArchivePack';
import { fetchWithTimeout } from './network';

export const NATIVE_SCRAPE_SOURCES: OpinionSourceId[] = [
  'qiushi',
  'zjxc',
  'zaobao',
  'lifeweek',
  'liaowang',
  'yicai',
];

export const DEFAULT_NATIVE_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
export const DESKTOP_NATIVE_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export interface NativeFetchOptions {
  userAgent?: string;
  referer?: string;
  origin?: string;
  accept?: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
}

interface CapacitorHttpResponseLike {
  status?: number;
  data?: unknown;
  headers?: Record<string, string>;
  url?: string;
}

interface CapacitorHttpWindowLike {
  Capacitor?: {
    isNativePlatform?: () => boolean;
    Plugins?: {
      CapacitorHttp?: {
        request?: (options: {
          method: string;
          url: string;
          headers?: Record<string, string>;
          responseType?: 'arraybuffer' | 'text' | 'json' | 'blob';
          connectTimeout?: number;
          readTimeout?: number;
        }) => Promise<CapacitorHttpResponseLike>;
      };
    };
  };
}

const MIN_TARGET_YEAR = 2026;

const HEAD_NOISE_RE =
  /^(来源|作者|原标题|发表于|发布时间|责编|编辑|校对|排版|图源|图片来源|新华社发|视觉中国|点击量|阅读量|分享到|字体[:：]|微信扫一扫|原标题[:：]|Title:|URL Source:|Published Time:|Markdown Content:)[:：]?/i;

const TAIL_STOP_RE =
  /(责任编辑|【纠错】|【责任编辑|此内容为第一财经原创|第一财经广告合作|未经第一财经|第一财经保留追究|新报业媒体有限公司版权所有|MDDI\s*\(P\)|早报俱乐部|延伸阅读|相关推荐|相关阅读|阅读下一篇|上一篇[:：]|下一篇[:：]|未经授权.*禁止转载|扫一扫.*关注|版权声明|特别声明|免责声明|文章内容仅供参考，不构成投资建议|点赞.*在看|打开.*客户端)/i;

const LINE_NOISE_RE =
  /^(打印本页|关闭窗口|分享让更多人看到|返回顶部|举报|关键字|文章作者|点击查看原文|微信扫描二维码|来源：《求是》|来源：浙江宣传|来源：瞭望|刊于《瞭望》|“浙江宣传”微信公众号|相关新闻|热门推荐|点击下载.*客户端)$/i;

/**
 * Checks whether the host URL is safe to fetch (HTTPS/HTTP public network, no private/local SSRF targets).
 */
export function isSafeRemoteHttpUrl(rawUrl: string): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const u = new URL(rawUrl.trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    const host = u.hostname.toLowerCase();
    if (
      !host ||
      host === 'localhost' ||
      host.endsWith('.local') ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function normalizeSourceUrlKey(rawUrl?: string): string {
  if (!rawUrl) return '';
  try {
    const u = new URL(rawUrl.trim());
    const host = u.hostname
      .toLowerCase()
      .replace(/^www\./, '')
      .replace(/zaobao\.com\.sg$/, 'zaobao.com');
    const path = u.pathname.replace(/\/+$/, '') || '/';
    const keepParams = new URLSearchParams();
    u.searchParams.forEach((val, key) => {
      const k = key.toLowerCase();
      if (!k.startsWith('utm_') && k !== 'from' && k !== 'spm' && k !== '_t' && k !== 't') {
        keepParams.set(key, val);
      }
    });
    const qs = keepParams.toString();
    return `${host}${path}${qs ? `?${qs}` : ''}`;
  } catch {
    return rawUrl.trim().toLowerCase();
  }
}

export function normalizeTitleKey(rawTitle?: string): string {
  if (!rawTitle) return '';
  return rawTitle
    .replace(/^(?:早报社论|社论|【?瞭望评】?|一财社论|编者按|浙江宣传|卷首语|专栏)[:：\s]*/i, '')
    .replace(/[\s\-—:：·,，.。!！?？“”"‘’'《》()（）[\]【】、/]+/g, '')
    .trim()
    .toLowerCase();
}

function appendCacheBust(url: string, ts: number): string {
  if (!url) return url;
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}_t=${ts}`;
}

function upgradeToHttpsIfKnownDomain(url: string): string {
  if (!url.startsWith('http://')) return url;
  if (
    /^http:\/\/([^/]+\.)?(qstheory\.cn|zjol\.com\.cn|lifeweek\.com\.cn|news\.cn|xinhuanet\.com|yicai\.com|zaobao\.com(\.sg)?)/i.test(
      url
    )
  ) {
    return `https://${url.slice(7)}`;
  }
  return url;
}

export function isNativeCapacitorRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  const capWin = window as unknown as CapacitorHttpWindowLike;
  return Boolean(
    capWin.Capacitor?.isNativePlatform?.() &&
      typeof capWin.Capacitor?.Plugins?.CapacitorHttp?.request === 'function'
  );
}

function base64ToUint8Array(base64: string): Uint8Array | null {
  try {
    const cleaned = base64.replace(/\s+/g, '');
    const binStr = atob(cleaned);
    const len = binStr.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i += 1) {
      bytes[i] = binStr.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function readHeaderCaseInsensitive(
  headers: Record<string, string> | undefined,
  targetKey: string
): string {
  if (!headers) return '';
  const lower = targetKey.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) return String(v || '');
  }
  return '';
}

function decodeBytesAutoCharset(bytes: Uint8Array, contentTypeHeader = ''): string {
  const sampleLen = Math.min(bytes.length, 2400);
  let headAscii = '';
  for (let i = 0; i < sampleLen; i += 1) {
    const b = bytes[i];
    headAscii += b >= 32 && b < 127 ? String.fromCharCode(b) : ' ';
  }
  const charsetMatch = `${contentTypeHeader} ${headAscii}`.match(
    /charset=["']?\s*([a-z0-9_-]+)/i
  );
  const declared = charsetMatch?.[1]?.toLowerCase() || '';
  const wantsGb = declared === 'gbk' || declared === 'gb2312' || declared === 'gb18030';

  const decodeWith = (enc: string): string => {
    try {
      return new TextDecoder(enc, { fatal: false }).decode(bytes);
    } catch {
      return new TextDecoder('utf-8').decode(bytes);
    }
  };

  if (wantsGb) {
    return decodeWith('gb18030');
  }

  const utf8Text = decodeWith('utf-8');
  const replacementCount = (utf8Text.slice(0, 4000).match(/\uFFFD/g) || []).length;
  if (replacementCount >= 4) {
    const gbText = decodeWith('gb18030');
    const gbReplacements = (gbText.slice(0, 4000).match(/\uFFFD/g) || []).length;
    if (gbReplacements < replacementCount) {
      return gbText;
    }
  }
  return utf8Text;
}

/**
 * Executes a native GET request via `CapacitorHttp.request` inside Android APK
 * (supporting custom User-Agent, Referer, Origin, ArrayBuffer decoding, and strict timeout),
 * with browser `fetchWithTimeout` fallback when running outside native Capacitor.
 */
export async function nativeFetchText(
  rawUrl: string,
  options: NativeFetchOptions = {}
): Promise<string> {
  const targetUrl = upgradeToHttpsIfKnownDomain(rawUrl.trim());
  if (!isSafeRemoteHttpUrl(targetUrl)) {
    throw new Error(`Unsafe or invalid URL blocked: ${rawUrl}`);
  }

  const timeoutMs = options.timeoutMs ?? 12000;
  const userAgent = options.userAgent || DESKTOP_NATIVE_UA;
  const accept =
    options.accept ||
    'text/html,application/xhtml+xml,application/xml;q=0.9,application/json,*/*;q=0.8';

  const capWin =
    typeof window !== 'undefined' ? (window as unknown as CapacitorHttpWindowLike) : null;
  const capHttpRequest = capWin?.Capacitor?.Plugins?.CapacitorHttp?.request;
  const useNative = Boolean(capWin?.Capacitor?.isNativePlatform?.() && capHttpRequest);

  if (useNative && capHttpRequest) {
    const headers: Record<string, string> = {
      'User-Agent': userAgent,
      Accept: accept,
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
      'Cache-Control': 'no-cache',
      ...(options.referer ? { Referer: options.referer } : {}),
      ...(options.origin ? { Origin: options.origin } : {}),
      ...(options.headers || {}),
    };

    const res = await Promise.race([
      capHttpRequest({
        method: 'GET',
        url: targetUrl,
        headers,
        responseType: 'arraybuffer',
        connectTimeout: timeoutMs,
        readTimeout: timeoutMs,
      }),
      new Promise<never>((_, reject) => {
        globalThis.setTimeout(() => {
          reject(new Error(`CapacitorHttp timeout (${timeoutMs}ms): ${targetUrl}`));
        }, timeoutMs + 500);
      }),
    ]);

    const status = typeof res.status === 'number' ? res.status : 0;
    if (status === 0 || status >= 400) {
      throw new Error(`Native HTTP ${status}: ${targetUrl}`);
    }

    const ct = readHeaderCaseInsensitive(res.headers, 'content-type');
    const data = res.data;

    if (data instanceof ArrayBuffer) {
      return decodeBytesAutoCharset(new Uint8Array(data), ct);
    }
    if (ArrayBuffer.isView(data)) {
      return decodeBytesAutoCharset(
        new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
        ct
      );
    }
    if (typeof data === 'string') {
      const trimmed = data.trimStart();
      if (trimmed.startsWith('<') || trimmed.startsWith('{') || trimmed.startsWith('[')) {
        return data;
      }
      const bytes = base64ToUint8Array(data);
      if (bytes && bytes.length > 0) {
        return decodeBytesAutoCharset(bytes, ct);
      }
      return data;
    }
    if (data !== null && typeof data === 'object') {
      return JSON.stringify(data);
    }
    return '';
  }

  const response = await fetchWithTimeout(
    targetUrl,
    {
      cache: 'no-store',
      headers: {
        Accept: accept,
      },
    },
    timeoutMs
  );
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}: ${targetUrl}`);
  }
  const buf = await response.arrayBuffer();
  return decodeBytesAutoCharset(
    new Uint8Array(buf),
    response.headers.get('content-type') || ''
  );
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function paragraphsToSafeCleanHtml(paragraphs: string[]): string {
  return paragraphs
    .map((p) => {
      if (p.startsWith('## ')) {
        return `<h2>${escapeHtml(p.slice(3).trim())}</h2>`;
      }
      if (p.startsWith('> ')) {
        return `<blockquote><p>${escapeHtml(p.slice(2).trim())}</p></blockquote>`;
      }
      return `<p>${escapeHtml(p)}</p>`;
    })
    .join('');
}

function decodeBasicEntities(s: string): string {
  return s
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&mdash;/gi, '—')
    .replace(/&ldquo;|&rdquo;/gi, '"')
    .replace(/&lsquo;|&rsquo;/gi, "'")
    .replace(/&middot;/gi, '·')
    .replace(/&amp;/gi, '&');
}

function cleanSingleLine(raw: string): string {
  return decodeBasicEntities(raw)
    .replace(/\u3000/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function pushCleanLines(lines: string[]): string[] {
  const paragraphs: string[] = [];
  const seen = new Set<string>();

  for (const rawLine of lines) {
    const isHeading = rawLine.startsWith('## ');
    const isQuote = rawLine.startsWith('> ');
    const body = isHeading
      ? rawLine.slice(3)
      : isQuote
      ? rawLine.slice(2)
      : rawLine;

    const t = cleanSingleLine(body);
    if (!t) continue;
    if (TAIL_STOP_RE.test(t)) break;
    if (LINE_NOISE_RE.test(t)) continue;
    if (paragraphs.length < 4 && t.length < 65 && HEAD_NOISE_RE.test(t)) continue;
    if (!isHeading && !isQuote && t.length < 10) continue;

    const token = isHeading ? `## ${t}` : isQuote ? `> ${t}` : t;
    if (!seen.has(token)) {
      seen.add(token);
      paragraphs.push(token);
    }
  }
  return paragraphs;
}

const SOURCE_SELECTORS: Record<OpinionSourceId, string[]> = {
  qiushi: [
    '#detail',
    '#p-detail',
    '.detail',
    '.content',
    '#article_content',
    '.text_con',
    '.trs_editor',
    '.TRS_Editor',
    '.detail-content',
    'article',
  ],
  zjxc: ['.article-content', '.detail_text', '.article_con', '.content', '#zoom', '.main-text', 'article'],
  lifeweek: ['.article-content', '.detail-content', '.content', '.article-body', 'article'],
  liaowang: ['#p-detail', '#detail', '.main-aticle', '.article-content', '.detail-content', '.content', '.text', 'article'],
  yicai: ['#multi-text', '.m-txt', '.txt', '.article-content', '.news_content', '.detail_content', 'article'],
  zaobao: ['article', '.article-content-container', '.article-body', '.story-body', '#story-body'],
};

const DOM_REMOVE_SELECTORS =
  'script,style,nav,header,footer,aside,noscript,iframe,svg,form,button,.share,.ad,.advertisement,.related,.recommend,.copyright,.qr,.qrcode,.ewm,.editor,.bianji,.page,.pages,#pages,.bottom_link,.article-meta,.author-card,.keyword,.tags,.m-gzh,.statement';

/**
 * Extracts lines cleanly from an HTML container, preserving ALL <br>-separated bare text nodes,
 * <div> blocks, <p> paragraphs, headings, and blockquotes without losing Yicai / Lifeweek segmented text.
 */
function extractStructuredLinesFromElement(doc: Document, root: Element): string[] {
  const clone = root.cloneNode(true) as Element;
  clone.querySelectorAll('h2, h3').forEach((h) => {
    const txt = cleanSingleLine(h.textContent || '');
    if (txt.length >= 3 && txt.length <= 70) {
      h.replaceWith(doc.createTextNode(`\n## ${txt}\n`));
    }
  });
  clone.querySelectorAll('blockquote').forEach((bq) => {
    const txt = cleanSingleLine(bq.textContent || '');
    if (txt.length >= 6) {
      bq.replaceWith(doc.createTextNode(`\n> ${txt}\n`));
    }
  });
  const html = (clone.innerHTML || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|section|article|h[1-6]|blockquote)>/gi, '\n')
    .replace(/<(p|div|li)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  return html.split(/\r?\n/);
}

/**
 * Extracts denoised article paragraphs using DOMParser + site-specific containers,
 * handling <br> + <div> + <p> layouts uniformly.
 */
export function extractDenoisedParagraphs(
  rawHtml: string,
  sourceId: OpinionSourceId
): {
  paragraphs: string[];
  cleanHtml: string;
  extractedTitle?: string;
  extractedDate?: string;
  extractedAuthor?: string;
} {
  if (!rawHtml || typeof rawHtml !== 'string') {
    return { paragraphs: [], cleanHtml: '' };
  }

  let extractedTitle: string | undefined;
  let extractedDate: string | undefined;
  let extractedAuthor: string | undefined;

  if (typeof DOMParser !== 'undefined') {
    try {
      const doc = new DOMParser().parseFromString(rawHtml, 'text/html');

      const h1 = doc.querySelector('h1, .tit, .title, .article-title');
      const h1Text = cleanSingleLine(h1?.textContent || '');
      if (h1Text.length >= 4 && h1Text.length <= 160) {
        extractedTitle = h1Text;
      }

      const metaDate =
        doc
          .querySelector(
            'meta[property="article:published_time"],meta[name="publishdate"],meta[name="PubDate"],meta[name="pubdate"],time[datetime]'
          )
          ?.getAttribute('content') ||
        doc.querySelector('time[datetime]')?.getAttribute('datetime') ||
        '';
      const parsedMetaDate =
        parseDateToYmd(metaDate) || parseDateToYmd(doc.body?.textContent?.slice(0, 1800) || '');
      if (parsedMetaDate) extractedDate = parsedMetaDate;

      const metaAuthor = doc
        .querySelector('meta[name="author"]')
        ?.getAttribute('content')
        ?.trim();
      if (metaAuthor && metaAuthor.length <= 40) extractedAuthor = metaAuthor;

      doc.querySelectorAll(DOM_REMOVE_SELECTORS).forEach((el) => el.remove());

      const selectors = SOURCE_SELECTORS[sourceId] || ['.content', 'article'];
      const lines: string[] = [];

      if (sourceId === 'qiushi') {
        const hl = doc.querySelector('.highlight');
        if (hl) {
          const hlText = cleanSingleLine(hl.textContent || '');
          if (hlText.length >= 20) lines.push(`> ${hlText}`);
        }
      }

      let container: Element | null = null;
      for (const sel of selectors) {
        if (sourceId === 'qiushi' && sel === '.highlight') continue;
        const found = doc.querySelector(sel);
        if (found && cleanSingleLine(found.textContent || '').length >= 60) {
          container = found;
          break;
        }
      }

      const targetRoot = container || doc.body;
      if (targetRoot) {
        lines.push(...extractStructuredLinesFromElement(doc, targetRoot));
      }

      const paragraphs = pushCleanLines(lines);
      if (paragraphs.length >= 2) {
        return {
          paragraphs,
          cleanHtml: paragraphsToSafeCleanHtml(paragraphs),
          extractedTitle,
          extractedDate,
          extractedAuthor,
        };
      }
    } catch {
      // Fall through to regex fallback
    }
  }

  const stripped = rawHtml
    .replace(
      /<(script|style|nav|header|footer|aside|noscript|iframe|svg|figure|figcaption)\b[^>]*>[\s\S]*?<\/\1>/gi,
      '\n'
    )
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h1|h2|h3|h4|blockquote|li|tr)>/gi, '\n')
    .replace(/<(p|div|li)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  const paragraphs = pushCleanLines(stripped.split(/\r?\n/));
  return {
    paragraphs,
    cleanHtml: paragraphsToSafeCleanHtml(paragraphs),
    extractedTitle,
    extractedDate,
    extractedAuthor,
  };
}

export function parseDateToYmd(input: string | number | undefined): string | null {
  if (typeof input === 'number' && Number.isFinite(input)) {
    const ms = input < 1e12 ? input * 1000 : input;
    const d = new Date(ms);
    if (!Number.isNaN(d.getTime())) {
      const y = d.getFullYear();
      if (y >= 2020 && y <= 2035) return d.toISOString().slice(0, 10);
    }
    return null;
  }
  if (!input || typeof input !== 'string') return null;
  const s = input.trim();
  const ymd = s.match(/(20\d{2})[-/年.](\d{1,2})[-/月.](\d{1,2})/);
  if (ymd) {
    const y = Number(ymd[1]);
    const m = ymd[2].padStart(2, '0');
    const d = ymd[3].padStart(2, '0');
    if (y >= 2020 && y <= 2035 && Number(m) <= 12 && Number(d) <= 31) {
      return `${y}-${m}-${d}`;
    }
  }
  const compact = s.match(/(?:^|[^\d])(20\d{2})(\d{2})(\d{2})(?:[^\d]|$)/);
  if (compact) {
    const y = Number(compact[1]);
    const m = Number(compact[2]);
    const d = Number(compact[3]);
    if (y >= 2020 && y <= 2035 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${compact[1]}-${compact[2]}-${compact[3]}`;
    }
  }
  return null;
}

/**
 * Enforces >= 2026 article cutoff: rejects explicit 2025 / earlier dates or URL/title markers.
 */
export function isYear2026OrLater(
  publishedAt?: string | null,
  url?: string,
  title?: string
): boolean {
  const combined = `${publishedAt || ''} ${url || ''} ${title || ''}`;
  if (/(?:^|[^\d])(2020|2021|2022|2023|2024|2025)(?:[-_/年第.]|$)/.test(combined)) {
    return false;
  }
  if (publishedAt && /^\d{4}/.test(publishedAt)) {
    const yr = Number(publishedAt.slice(0, 4));
    if (Number.isFinite(yr) && yr < MIN_TARGET_YEAR) return false;
  }
  if (url) {
    const urlDate = parseDateToYmd(url);
    if (urlDate && Number(urlDate.slice(0, 4)) < MIN_TARGET_YEAR) return false;
  }
  return true;
}

function stableArticleId(sourceId: OpinionSourceId, url: string, fallbackKey?: string): string {
  const key = normalizeSourceUrlKey(url) || fallbackKey || url;
  let hash = 2166136261;
  for (let i = 0; i < key.length; i += 1) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${sourceId}-${(hash >>> 0).toString(36)}`;
}

interface DiscoveredLink {
  url: string;
  title: string;
  publishedAt?: string;
  author?: string;
  summaryHint?: string;
}

function extractAnchorLinks(
  html: string,
  baseUrl: string,
  options: {
    matchRe: RegExp;
    excludeRe?: RegExp;
    preferRe?: RegExp;
  }
): DiscoveredLink[] {
  const found: DiscoveredLink[] = [];
  const seenUrl = new Set<string>();
  const seenTitle = new Set<string>();

  const tryPush = (rawHref: string, rawTitle: string, contextText = '') => {
    let fullUrl = '';
    try {
      fullUrl = upgradeToHttpsIfKnownDomain(new URL(rawHref, baseUrl).href);
    } catch {
      return;
    }
    if (!isSafeRemoteHttpUrl(fullUrl)) return;
    if (options.excludeRe && options.excludeRe.test(fullUrl)) return;

    const title = cleanSingleLine(rawTitle.replace(/<[^>]+>/g, ''))
      .replace(/^(?:【?瞭望评】?|早报社论[:：]?|社论[:：]|一财社论[:：])\s*/, '')
      .trim();

    if (title.length < 7 || title.length > 115) return;
    if (!options.matchRe.test(`${fullUrl} ${title}`)) return;

    const discoveredDate = parseDateToYmd(fullUrl) || parseDateToYmd(contextText) || undefined;
    if (!isYear2026OrLater(discoveredDate, fullUrl, title)) return;

    const normUrl = normalizeSourceUrlKey(fullUrl);
    const normTitle = normalizeTitleKey(title);
    if (seenUrl.has(normUrl) || (normTitle && seenTitle.has(normTitle))) return;
    seenUrl.add(normUrl);
    if (normTitle) seenTitle.add(normTitle);
    found.push({ url: fullUrl, title, publishedAt: discoveredDate });
  };

  const anchorRe = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m: RegExpExecArray | null;
  while ((m = anchorRe.exec(html))) {
    const startIdx = Math.max(0, m.index - 80);
    const endIdx = Math.min(html.length, m.index + m[0].length + 140);
    tryPush(m[1], m[2], html.slice(startIdx, endIdx));
  }

  if (options.preferRe) {
    found.sort((a, b) => {
      const aPref = options.preferRe!.test(`${a.url} ${a.title}`) ? 1 : 0;
      const bPref = options.preferRe!.test(`${b.url} ${b.title}`) ? 1 : 0;
      return bPref - aPref;
    });
  }
  return found;
}

function buildArticleRecord(params: {
  id?: string;
  sourceId: OpinionSourceId;
  title: string;
  url: string;
  publishedAt?: string;
  column?: string;
  author?: string;
  summary?: string;
  paragraphs: string[];
  cleanHtml?: string;
}): OpinionArticle {
  const meta = OPINION_SOURCE_MAP[params.sourceId];
  const dateStr = params.publishedAt || new Date().toISOString().slice(0, 10);
  const paras = params.paragraphs;
  const cleanHtml =
    params.cleanHtml || (paras.length > 0 ? paragraphsToSafeCleanHtml(paras) : undefined);
  const summary =
    (params.summary && cleanSingleLine(params.summary)) ||
    paras.find((p) => !p.startsWith('## '))?.replace(/^>\s*/, '').slice(0, 180) ||
    params.title;

  return {
    id: params.id || stableArticleId(params.sourceId, params.url),
    sourceId: params.sourceId,
    sourceName: meta.name,
    column: params.column || meta.columnLabel,
    author: params.author || meta.name,
    title: cleanSingleLine(params.title),
    publishedAt: dateStr,
    issueLabel: `${dateStr} ${meta.columnLabel}`,
    tier: 'live_cache',
    summary: summary.slice(0, 260),
    paragraphs: paras,
    ...(cleanHtml ? { cleanHtml } : {}),
    sourceUrl: params.url,
    cachedAt: Date.now(),
  };
}

function dedupArticlesDualKey(articles: OpinionArticle[]): OpinionArticle[] {
  const out: OpinionArticle[] = [];
  const seenUrl = new Set<string>();
  const seenTitle = new Set<string>();

  for (const art of articles) {
    const uKey = normalizeSourceUrlKey(art.sourceUrl);
    const tKey = normalizeTitleKey(art.title);
    if ((uKey && seenUrl.has(uKey)) || (tKey && seenTitle.has(tKey))) {
      continue;
    }
    if (uKey) seenUrl.add(uKey);
    if (tKey) seenTitle.add(tKey);
    out.push(art);
  }
  return out;
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = [];
  let index = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const i = index++;
      results[i] = await worker(items[i]);
    }
  });
  await Promise.all(runners);
  return results;
}

// -----------------------------------------------------------------------------
// Source 1: 《求是》 (qiushi) — 双入口并发 + 缓存穿透 + 8~10 篇
// -----------------------------------------------------------------------------
async function scrapeQiushi(page = 1, ts = Date.now()): Promise<OpinionArticle[]> {
  const baseEntries = [
    'https://www.qstheory.cn/',
    'https://www.qstheory.cn/dukan/qs/index.htm',
    'https://www.qstheory.cn/yaowen/index.htm',
    'https://www.qstheory.cn/qswp/index.htm',
  ];

  const collectedLinks: DiscoveredLink[] = [];
  const seenUrls = new Set<string>();
  const seenTitles = new Set<string>();
  const issuePages: string[] = [];

  const htmlPages = await Promise.allSettled(
    baseEntries.map(async (listUrl) => ({
      listUrl,
      html: await nativeFetchText(appendCacheBust(listUrl, ts), {
        referer: 'https://www.qstheory.cn/',
        origin: 'https://www.qstheory.cn',
        userAgent: DESKTOP_NATIVE_UA,
        timeoutMs: 11000,
      }),
    }))
  );

  for (const res of htmlPages) {
    if (res.status !== 'fulfilled') continue;
    const { listUrl, html } = res.value;

    // Discover 2026 issue directory pages on qstheory.cn
    const issueMatches = html.matchAll(
      /href=["']([^"']*(?:qszq|dukan\/qs)\/2026[^"']*\.htm)["']/gi
    );
    for (const im of issueMatches) {
      try {
        const abs = upgradeToHttpsIfKnownDomain(new URL(im[1], listUrl).href);
        if (isSafeRemoteHttpUrl(abs) && /index\.htm/i.test(abs) && !issuePages.includes(abs)) {
          issuePages.push(abs);
        }
      } catch {}
    }

    const links = extractAnchorLinks(html, listUrl, {
      matchRe: /dukan|yaowen|qswp|qslgxd|c_\d+\.htm|\/c\.html|\d{4}[-/]\d{2}.*\.htm/i,
      excludeRe: /\/202[0-5]|index\.htm|\/(?:sp|video|photo|tupian)\b/i,
      preferRe: /本刊编辑部|求是网评|社论|评论|dukan\/qs/i,
    });

    for (const lk of links) {
      const uKey = normalizeSourceUrlKey(lk.url);
      const tKey = normalizeTitleKey(lk.title);
      if (seenUrls.has(uKey) || (tKey && seenTitles.has(tKey))) continue;
      seenUrls.add(uKey);
      if (tKey) seenTitles.add(tKey);
      collectedLinks.push(lk);
    }
  }

  // On page >= 2 or when sparse, follow 2026 issue pages
  const targetIssues =
    page > 1 && issuePages.length >= page
      ? [issuePages[page - 1], ...issuePages.slice(0, 2)]
      : issuePages.slice(0, 2);

  for (const issueUrl of [...new Set(targetIssues)]) {
    if (collectedLinks.length >= 16) break;
    try {
      const html = await nativeFetchText(appendCacheBust(issueUrl, ts), {
        referer: 'https://www.qstheory.cn/dukan/qs/index.htm',
        userAgent: DESKTOP_NATIVE_UA,
        timeoutMs: 10000,
      });
      const links = extractAnchorLinks(html, issueUrl, {
        matchRe: /c_\d+\.htm|\/c\.html|dukan/i,
        excludeRe: /\/202[0-5]|index\.htm/i,
        preferRe: /本刊编辑部|评论|经济|中国式现代化|改革/i,
      });
      for (const lk of links) {
        const uKey = normalizeSourceUrlKey(lk.url);
        const tKey = normalizeTitleKey(lk.title);
        if (seenUrls.has(uKey) || (tKey && seenTitles.has(tKey))) continue;
        seenUrls.add(uKey);
        if (tKey) seenTitles.add(tKey);
        collectedLinks.push(lk);
      }
    } catch {}
  }

  // Prioritize editorial staff & commentary first
  collectedLinks.sort((a, b) => {
    const score = (lk: DiscoveredLink) => {
      let s = 0;
      if (/本刊编辑部|求是网评|社论/.test(lk.title)) s += 4;
      if (/dukan\/qs/.test(lk.url)) s += 2;
      if (/yaowen|qswp|qslgxd/.test(lk.url)) s += 1;
      return s;
    };
    return score(b) - score(a);
  });

  const offset = page > 1 ? Math.min(Math.max(0, (page - 1) * 4), Math.max(0, collectedLinks.length - 10)) : 0;
  const picked = collectedLinks.slice(offset, offset + 12);

  const articles = await mapWithConcurrency(picked, 4, async (lk) => {
    try {
      const html = await nativeFetchText(lk.url, {
        referer: 'https://www.qstheory.cn/',
        userAgent: DESKTOP_NATIVE_UA,
        timeoutMs: 11000,
      });
      const parsed = extractDenoisedParagraphs(html, 'qiushi');
      const finalDate = parsed.extractedDate || lk.publishedAt;
      if (!isYear2026OrLater(finalDate, lk.url, parsed.extractedTitle || lk.title)) {
        return null;
      }
      if (parsed.paragraphs.length < 2) return null;
      return buildArticleRecord({
        sourceId: 'qiushi',
        title: lk.title || parsed.extractedTitle || '《求是》评论',
        url: lk.url,
        publishedAt: finalDate,
        author: parsed.extractedAuthor || '本刊编辑部',
        paragraphs: parsed.paragraphs,
        cleanHtml: parsed.cleanHtml,
      });
    } catch {
      return null;
    }
  });

  return dedupArticlesDualKey(
    articles.filter((a): a is OpinionArticle => Boolean(a))
  ).slice(0, 10);
}

// -----------------------------------------------------------------------------
// Source 2: 浙江宣传 (zjxc) — 保持稳定逻辑并支持增量刷新
// -----------------------------------------------------------------------------
async function scrapeZjxc(page = 1, ts = Date.now()): Promise<OpinionArticle[]> {
  const listCandidates = [
    page > 1
      ? `https://zjnews.zjol.com.cn/zjxc/index_${page - 1}.shtml`
      : 'https://zjnews.zjol.com.cn/zjxc/index.shtml',
    'https://zjnews.zjol.com.cn/zjxc/index.shtml',
    'https://zjnews.zjol.com.cn/',
  ];

  const collectedLinks: DiscoveredLink[] = [];
  const seenKeys = new Set<string>();

  for (const listUrl of listCandidates) {
    try {
      const html = await nativeFetchText(appendCacheBust(listUrl, ts), {
        referer: 'https://zjnews.zjol.com.cn/',
        userAgent: DESKTOP_NATIVE_UA,
        timeoutMs: 11000,
      });
      const links = extractAnchorLinks(html, listUrl, {
        matchRe: /zjol\.com\.cn\/.*(?:2026\d{2}|\/2026\/|zjxc).*\.(?:s?html)|浙江宣传/i,
        excludeRe: /\/202[0-5]|index(?:_\d+)?\.shtml|about|contact|video/i,
        preferRe: /zjxc|浙江宣传/i,
      });
      for (const lk of links) {
        const key = normalizeSourceUrlKey(lk.url);
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          collectedLinks.push(lk);
        }
      }
      if (collectedLinks.length >= 10) break;
    } catch {}
  }

  const picked = collectedLinks.slice(0, 9);
  const articles = await mapWithConcurrency(picked, 3, async (lk) => {
    try {
      const html = await nativeFetchText(lk.url, {
        referer: 'https://zjnews.zjol.com.cn/zjxc/index.shtml',
        userAgent: DESKTOP_NATIVE_UA,
        timeoutMs: 11000,
      });
      const parsed = extractDenoisedParagraphs(html, 'zjxc');
      const finalDate = parsed.extractedDate || lk.publishedAt;
      if (!isYear2026OrLater(finalDate, lk.url, parsed.extractedTitle || lk.title)) {
        return null;
      }
      if (parsed.paragraphs.length < 2) return null;
      return buildArticleRecord({
        sourceId: 'zjxc',
        title: lk.title || parsed.extractedTitle || '浙江宣传评论',
        url: lk.url,
        publishedAt: finalDate,
        author: parsed.extractedAuthor || '浙江宣传',
        paragraphs: parsed.paragraphs,
        cleanHtml: parsed.cleanHtml,
      });
    } catch {
      return null;
    }
  });

  return dedupArticlesDualKey(articles.filter((a): a is OpinionArticle => Boolean(a)));
}

// -----------------------------------------------------------------------------
// Source 3: 《三联生活周刊》 (lifeweek) — 官方 JSON API + HTML 回退 -> 8~10 篇
// -----------------------------------------------------------------------------
interface LifeweekApiCandidate {
  id: string;
  title: string;
  tagName?: string;
  author?: string;
  summary?: string;
  publishedAt?: string;
}

function collectLifeweekJsonItems(
  node: unknown,
  out: LifeweekApiCandidate[],
  seenIds: Set<string>,
  depth = 0
): void {
  if (!node || depth > 6) return;
  if (Array.isArray(node)) {
    for (const el of node) {
      collectLifeweekJsonItems(el, out, seenIds, depth + 1);
    }
    return;
  }
  if (typeof node !== 'object') return;
  const r = node as Record<string, unknown>;

  const rawId = r.id ?? r.articleId ?? r.artId;
  const rawTitle = r.title ?? r.articleTitle ?? r.name;
  if (
    (typeof rawId === 'number' || typeof rawId === 'string') &&
    typeof rawTitle === 'string'
  ) {
    const idStr = String(rawId).trim();
    const titleStr = cleanSingleLine(rawTitle);
    if (/^\d{4,10}$/.test(idStr) && titleStr.length >= 5 && !seenIds.has(idStr)) {
      const pubDate =
        parseDateToYmd(
          (r.publishTime ?? r.createTime ?? r.pubTime ?? r.publishDate ?? r.date) as
            | string
            | number
            | undefined
        ) || undefined;
      if (isYear2026OrLater(pubDate, undefined, titleStr)) {
        seenIds.add(idStr);
        out.push({
          id: idStr,
          title: titleStr,
          tagName: cleanSingleLine(
            String(r.tagName ?? r.columnName ?? r.categoryName ?? r.channelName ?? '')
          ),
          author: cleanSingleLine(
            String(r.aritcleAuthors ?? r.articleAuthors ?? r.author ?? '')
          ),
          summary: cleanSingleLine(String(r.summary ?? r.subTitle ?? r.desc ?? '')),
          publishedAt: pubDate,
        });
      }
    }
  }

  for (const val of Object.values(r)) {
    if (val && typeof val === 'object') {
      collectLifeweekJsonItems(val, out, seenIds, depth + 1);
    }
  }
}

async function fetchLifeweekArticleDetail(
  id: string,
  hint?: Partial<LifeweekApiCandidate>,
  ts = Date.now()
): Promise<OpinionArticle | null> {
  const canonicalUrl = `https://www.lifeweek.com.cn/article/${id}`;
  // 1. Official JSON detail API with Referer + Origin
  try {
    const rawJson = await nativeFetchText(
      appendCacheBust(`https://www.lifeweek.com.cn/api/article/${id}`, ts),
      {
        referer: 'https://www.lifeweek.com.cn/',
        origin: 'https://www.lifeweek.com.cn',
        accept: 'application/json,text/plain,*/*',
        userAgent: DEFAULT_NATIVE_UA,
        timeoutMs: 10000,
      }
    );
    const parsedJson = JSON.parse(rawJson) as {
      model?: Record<string, unknown>;
      data?: Record<string, unknown>;
    };
    const mod = (parsedJson?.model || parsedJson?.data || parsedJson) as Record<
      string,
      unknown
    >;
    const titleStr = cleanSingleLine(String(mod?.title || hint?.title || ''));
    const htmlContent = String(mod?.content || mod?.articleContent || '');
    if (titleStr && htmlContent) {
      const pubDate =
        parseDateToYmd(
          (mod.publishTime ?? mod.createTime ?? hint?.publishedAt) as
            | string
            | number
            | undefined
        ) || undefined;
      if (!isYear2026OrLater(pubDate, canonicalUrl, titleStr)) {
        return null;
      }
      const extracted = extractDenoisedParagraphs(htmlContent, 'lifeweek');
      if (extracted.paragraphs.length >= 2) {
        return buildArticleRecord({
          id: `lw-${id}`,
          sourceId: 'lifeweek',
          title: titleStr,
          url: canonicalUrl,
          publishedAt: pubDate || extracted.extractedDate,
          column:
            cleanSingleLine(String(mod.tagName || mod.columnName || hint?.tagName || '')) ||
            '卷首语 · 专栏',
          author:
            cleanSingleLine(
              String(mod.aritcleAuthors || mod.articleAuthors || mod.author || hint?.author || '')
            ) || '三联生活周刊',
          summary:
            cleanSingleLine(String(mod.summary || hint?.summary || '')) || undefined,
          paragraphs: extracted.paragraphs,
          cleanHtml: extracted.cleanHtml,
        });
      }
    }
  } catch {}

  // 2. HTML fallback detail page
  try {
    const html = await nativeFetchText(canonicalUrl, {
      referer: 'https://www.lifeweek.com.cn/',
      origin: 'https://www.lifeweek.com.cn',
      userAgent: DEFAULT_NATIVE_UA,
      timeoutMs: 11000,
    });
    const extracted = extractDenoisedParagraphs(html, 'lifeweek');
    const pubDate = extracted.extractedDate || hint?.publishedAt;
    if (!isYear2026OrLater(pubDate, canonicalUrl, hint?.title || extracted.extractedTitle)) {
      return null;
    }
    if (extracted.paragraphs.length >= 2) {
      return buildArticleRecord({
        id: `lw-${id}`,
        sourceId: 'lifeweek',
        title: hint?.title || extracted.extractedTitle || extracted.paragraphs[0].slice(0, 48),
        url: canonicalUrl,
        publishedAt: pubDate,
        column: hint?.tagName || '卷首语 · 专栏',
        author: hint?.author || extracted.extractedAuthor || '三联生活周刊',
        summary: hint?.summary,
        paragraphs: extracted.paragraphs,
        cleanHtml: extracted.cleanHtml,
      });
    }
  } catch {}

  return null;
}

async function scrapeLifeweek(page = 1, ts = Date.now()): Promise<OpinionArticle[]> {
  const apiEndpoints = [
    `https://www.lifeweek.com.cn/api/article/list?page=${page}&pageSize=25`,
    `https://www.lifeweek.com.cn/api/web/article/list?page=${page}&pageSize=25`,
    `https://www.lifeweek.com.cn/api/article/getList?page=${page}&size=25`,
    'https://www.lifeweek.com.cn/api/home/index',
    'https://www.lifeweek.com.cn/api/index',
  ];
  const htmlEndpoints = [
    'https://www.lifeweek.com.cn/',
    'https://www.lifeweek.com.cn/column',
  ];

  const candidates: LifeweekApiCandidate[] = [];
  const seenIds = new Set<string>();

  const [apiResults, htmlResults] = await Promise.all([
    Promise.allSettled(
      apiEndpoints.map((u) =>
        nativeFetchText(appendCacheBust(u, ts), {
          referer: 'https://www.lifeweek.com.cn/',
          origin: 'https://www.lifeweek.com.cn',
          accept: 'application/json,text/plain,*/*',
          userAgent: DEFAULT_NATIVE_UA,
          timeoutMs: 10000,
        })
      )
    ),
    Promise.allSettled(
      htmlEndpoints.map((u) =>
        nativeFetchText(appendCacheBust(u, ts), {
          referer: 'https://www.lifeweek.com.cn/',
          origin: 'https://www.lifeweek.com.cn',
          userAgent: DEFAULT_NATIVE_UA,
          timeoutMs: 10000,
        })
      )
    ),
  ]);

  for (const r of apiResults) {
    if (r.status !== 'fulfilled') continue;
    const txt = r.value.trim();
    if (!txt.startsWith('{') && !txt.startsWith('[')) continue;
    try {
      collectLifeweekJsonItems(JSON.parse(txt), candidates, seenIds);
    } catch {}
  }

  for (const r of htmlResults) {
    if (r.status !== 'fulfilled') continue;
    const html = r.value;
    // Parse __NEXT_DATA__ / embedded JSON state if present
    const nextMatch = html.match(
      /<script[^>]+id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i
    );
    if (nextMatch?.[1]) {
      try {
        collectLifeweekJsonItems(JSON.parse(nextMatch[1]), candidates, seenIds);
      } catch {}
    }

    // Parse standard /article/{id} hrefs from rendered HTML
    const matches = html.matchAll(/(?:lifeweek\.com\.cn)?\/article\/(\d{4,10})/gi);
    for (const m of matches) {
      const id = m[1];
      const idx = m.index ?? 0;
      const snippet = html.slice(Math.max(0, idx - 120), Math.min(html.length, idx + 220));
      if (/(?:^|[^\d])202[0-5](?:[-/年.])/.test(snippet)) continue;
      if (!seenIds.has(id)) {
        seenIds.add(id);
        candidates.push({ id, title: '' });
      }
    }
  }

  // Prioritize items whose column/category/title matches 卷首语|专栏|评论
  const editorialPriority = /卷首语|专栏|评论|思想|观察|书评|时评/;
  candidates.sort((a, b) => {
    const aScore = editorialPriority.test(`${a.tagName || ''} ${a.title}`) ? 1 : 0;
    const bScore = editorialPriority.test(`${b.tagName || ''} ${b.title}`) ? 1 : 0;
    return bScore - aScore;
  });

  const picked = candidates.slice(0, 12);
  const results = await mapWithConcurrency(picked, 4, (cand) =>
    fetchLifeweekArticleDetail(cand.id, cand, ts)
  );
  return dedupArticlesDualKey(
    results.filter((a): a is OpinionArticle => Boolean(a))
  ).slice(0, 10);
}

// -----------------------------------------------------------------------------
// Source 4: 《瞭望》 (liaowang) — 保持稳定逻辑并支持增量刷新
// -----------------------------------------------------------------------------
async function scrapeLiaowang(ts = Date.now()): Promise<OpinionArticle[]> {
  const listCandidates = [
    'https://lw.news.cn/',
    'https://lw.xinhuanet.com/',
  ];
  const collectedLinks: DiscoveredLink[] = [];
  const seenKeys = new Set<string>();

  for (const listUrl of listCandidates) {
    try {
      const html = await nativeFetchText(appendCacheBust(listUrl, ts), {
        referer: 'https://lw.news.cn/',
        userAgent: DESKTOP_NATIVE_UA,
        timeoutMs: 11000,
      });
      const links = extractAnchorLinks(html, listUrl, {
        matchRe: /lw\.(?:news\.cn|xinhuanet\.com).*\.htm|news\.cn\/2026\d{4}\/.*\/c\.html?|瞭望评/i,
        excludeRe: /\/202[0-5]|index\.htm|about|video|photo/i,
        preferRe: /瞭望评|时评|评论|2026/i,
      });
      for (const lk of links) {
        const key = normalizeSourceUrlKey(lk.url);
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          collectedLinks.push(lk);
        }
      }
      if (collectedLinks.length >= 10) break;
    } catch {}
  }

  const picked = collectedLinks.slice(0, 9);
  const articles = await mapWithConcurrency(picked, 3, async (lk) => {
    try {
      const html = await nativeFetchText(lk.url, {
        referer: 'https://lw.news.cn/',
        userAgent: DESKTOP_NATIVE_UA,
        timeoutMs: 11000,
      });
      const parsed = extractDenoisedParagraphs(html, 'liaowang');
      const finalDate = parsed.extractedDate || lk.publishedAt;
      if (!isYear2026OrLater(finalDate, lk.url, parsed.extractedTitle || lk.title)) {
        return null;
      }
      if (parsed.paragraphs.length < 2) return null;
      return buildArticleRecord({
        sourceId: 'liaowang',
        title: lk.title || parsed.extractedTitle || '《瞭望》评论',
        url: lk.url,
        publishedAt: finalDate,
        author: parsed.extractedAuthor || '瞭望周刊社',
        paragraphs: parsed.paragraphs,
        cleanHtml: parsed.cleanHtml,
      });
    } catch {
      return null;
    }
  });

  return dedupArticlesDualKey(articles.filter((a): a is OpinionArticle => Boolean(a)));
}

// -----------------------------------------------------------------------------
// Source 5: 《第一财经》 (yicai) — 扩大并发数据源 + 修复 .m-txt/#multi-text <br>/<div> 截断 -> 10 篇
// -----------------------------------------------------------------------------
interface YicaiRowCandidate {
  id: string;
  title: string;
  notes?: string;
  author?: string;
  channelName?: string;
  publishedAt?: string;
  url: string;
}

function normalizeYicaiRows(rawData: unknown): YicaiRowCandidate[] {
  const list = Array.isArray(rawData)
    ? rawData
    : rawData && typeof rawData === 'object'
    ? ((rawData as Record<string, unknown>).data &&
      Array.isArray((rawData as Record<string, unknown>).data)
        ? ((rawData as Record<string, unknown>).data as unknown[])
        : (rawData as { data?: { data?: unknown[] } }).data?.data || [])
    : [];

  const out: YicaiRowCandidate[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const rawId = r.newsid ?? r.NewsID ?? r.id ?? '';
    const id = String(rawId || '').trim();
    const title = cleanSingleLine(String(r.newstitle ?? r.NewsTitle ?? r.title ?? ''));
    if (!id || !title) continue;

    const rawUrl = String(r.url ?? r.Url ?? '').trim();
    const fullUrl = rawUrl.startsWith('http')
      ? upgradeToHttpsIfKnownDomain(rawUrl)
      : `https://www.yicai.com${rawUrl.startsWith('/') ? rawUrl : `/news/${id}.html`}`;

    if (!isSafeRemoteHttpUrl(fullUrl)) continue;
    const pubDate =
      parseDateToYmd(
        String(
          r.CreationDate ??
            r.CreateDate ??
            r.LastUpdateDate ??
            r.originDate ??
            r.pubDate ??
            ''
        )
      ) || undefined;

    if (!isYear2026OrLater(pubDate, fullUrl, title)) continue;

    out.push({
      id,
      title,
      notes: cleanSingleLine(String(r.newsnotes ?? r.NewsNotes ?? r.desc ?? '')),
      author: cleanSingleLine(String(r.creatername ?? r.Author ?? r.author ?? '')),
      channelName: cleanSingleLine(String(r.ChannelName ?? r.channelName ?? r.ColumnName ?? '')),
      publishedAt: pubDate,
      url: fullUrl,
    });
  }
  return out;
}

async function scrapeYicai(page = 1, ts = Date.now()): Promise<OpinionArticle[]> {
  // Concurrent expanded API + opinion HTML feeds with pagination & cache busting
  const apiCandidates = [
    `https://www.yicai.com/api/ajax/getjuhelist?action=news&page=${page}&pagesize=30&_t=${ts}`,
    `https://www.yicai.com/api/ajax/getlatest?page=${page}&pagesize=30&_t=${ts}`,
    `https://www.yicai.com/api/ajax/getlistbycid?cid=15&page=${page}&pagesize=25&_t=${ts}`,
  ];

  const allRows: YicaiRowCandidate[] = [];
  const seenUrl = new Set<string>();
  const seenTitle = new Set<string>();

  const [apiSettled, opinionHtmlSettled] = await Promise.all([
    Promise.allSettled(
      apiCandidates.map((apiUrl) =>
        nativeFetchText(apiUrl, {
          referer: 'https://www.yicai.com/',
          origin: 'https://www.yicai.com',
          accept: 'application/json,text/plain,*/*',
          userAgent: DESKTOP_NATIVE_UA,
          timeoutMs: 11000,
        })
      )
    ),
    nativeFetchText(appendCacheBust('https://www.yicai.com/opinion/', ts), {
      referer: 'https://www.yicai.com/',
      origin: 'https://www.yicai.com',
      userAgent: DESKTOP_NATIVE_UA,
      timeoutMs: 11000,
    }).catch(() => ''),
  ]);

  const pushRow = (row: YicaiRowCandidate) => {
    const uKey = normalizeSourceUrlKey(row.url);
    const tKey = normalizeTitleKey(row.title);
    if (seenUrl.has(uKey) || (tKey && seenTitle.has(tKey))) return;
    seenUrl.add(uKey);
    if (tKey) seenTitle.add(tKey);
    allRows.push(row);
  };

  for (const res of apiSettled) {
    if (res.status !== 'fulfilled') continue;
    const text = res.value.trim();
    if (!text.startsWith('{') && !text.startsWith('[')) continue;
    try {
      const rows = normalizeYicaiRows(JSON.parse(text));
      rows.forEach(pushRow);
    } catch {}
  }

  if (opinionHtmlSettled) {
    const links = extractAnchorLinks(opinionHtmlSettled, 'https://www.yicai.com/opinion/', {
      matchRe: /yicai\.com\/news\/\d+\.html/i,
      excludeRe: /\/202[0-5]/i,
      preferRe: /社论|评论|编者按|快评|观察/i,
    });
    links.forEach((lk) => {
      const mId = lk.url.match(/\/news\/(\d+)\.html/i);
      pushRow({
        id: mId?.[1] || stableArticleId('yicai', lk.url),
        title: lk.title,
        channelName: '观点评论',
        publishedAt: lk.publishedAt,
        url: lk.url,
      });
    });
  }

  const editorialScore = (r: YicaiRowCandidate) => {
    const hay = `${r.title} ${r.notes || ''} ${r.channelName || ''}`;
    let score = 0;
    if (/编者按|一财社论|社论|壹快评|评论|观察/.test(hay)) score += 4;
    if (/专栏|首席|观点|解析|前瞻|宏观|市场|解读/.test(hay)) score += 2;
    return score;
  };

  allRows.sort((a, b) => editorialScore(b) - editorialScore(a));
  const picked = allRows.slice(0, 12);

  const articles = await mapWithConcurrency(picked, 4, async (row) => {
    try {
      const html = await nativeFetchText(row.url, {
        referer: 'https://www.yicai.com/',
        origin: 'https://www.yicai.com',
        userAgent: DESKTOP_NATIVE_UA,
        timeoutMs: 11000,
      });
      const parsed = extractDenoisedParagraphs(html, 'yicai');
      const finalDate = parsed.extractedDate || row.publishedAt;
      if (!isYear2026OrLater(finalDate, row.url, parsed.extractedTitle || row.title)) {
        return null;
      }
      if (parsed.paragraphs.length < 2) return null;
      return buildArticleRecord({
        id: `yc-${row.id}`,
        sourceId: 'yicai',
        title: row.title || parsed.extractedTitle || '第一财经评论',
        url: row.url,
        publishedAt: finalDate,
        column: row.channelName || '编者按 · 评论',
        author: parsed.extractedAuthor || row.author || '第一财经',
        summary: row.notes || undefined,
        paragraphs: parsed.paragraphs,
        cleanHtml: parsed.cleanHtml,
      });
    } catch {
      return null;
    }
  });

  return dedupArticlesDualKey(
    articles.filter((a): a is OpinionArticle => Boolean(a))
  ).slice(0, 10);
}

// -----------------------------------------------------------------------------
// Source 6: 《联合早报》 (zaobao) — 真机原生并发抓取 + 双键去重 -> 10 篇不重复
// -----------------------------------------------------------------------------
async function scrapeZaobaoNative(page = 1, ts = Date.now()): Promise<OpinionArticle[]> {
  const zeroIndexedPage = Math.max(0, page - 1);
  const listUrls =
    page <= 1
      ? [
          `https://www.zaobao.com/forum/editorial?_t=${ts}`,
          `https://www.zaobao.com/forum/editorial?page=1&_t=${ts}`,
          `https://www.zaobao.com/forum/commentary?_t=${ts}`,
        ]
      : [
          `https://www.zaobao.com/forum/editorial?page=${zeroIndexedPage}&_t=${ts}`,
          `https://www.zaobao.com/forum/editorial?page=${page}&_t=${ts}`,
          `https://www.zaobao.com/forum/commentary?page=${zeroIndexedPage}&_t=${ts}`,
        ];

  const htmlSettled = await Promise.allSettled(
    listUrls.map((u) =>
      nativeFetchText(u, {
        referer: 'https://www.zaobao.com/',
        origin: 'https://www.zaobao.com',
        userAgent: DESKTOP_NATIVE_UA,
        timeoutMs: 12000,
      }).then((html) => ({ url: u, html }))
    )
  );

  const collectedLinks: DiscoveredLink[] = [];
  const seenUrls = new Set<string>();
  const seenTitles = new Set<string>();

  for (const res of htmlSettled) {
    if (res.status !== 'fulfilled') continue;
    const { url, html } = res.value;
    const links = extractAnchorLinks(html, url, {
      matchRe: /zaobao\.com(?:\.sg)?\/forum\/(?:editorial|commentary)\/story/i,
      excludeRe: /\/forum\/(?:editorial|commentary)\/?$|\/202[0-5]|\/subscribe/i,
      preferRe: /\/forum\/editorial\/story/i,
    });
    for (const lk of links) {
      const uKey = normalizeSourceUrlKey(lk.url);
      const tKey = normalizeTitleKey(lk.title);
      if (seenUrls.has(uKey) || (tKey && seenTitles.has(tKey))) continue;
      seenUrls.add(uKey);
      if (tKey) seenTitles.add(tKey);
      collectedLinks.push(lk);
    }
  }

  const picked = collectedLinks.slice(0, 12);
  const articles = await mapWithConcurrency(picked, 4, async (lk) => {
    try {
      const html = await nativeFetchText(lk.url, {
        referer: 'https://www.zaobao.com/forum/editorial',
        origin: 'https://www.zaobao.com',
        userAgent: DESKTOP_NATIVE_UA,
        timeoutMs: 11000,
      });
      const parsed = extractDenoisedParagraphs(html, 'zaobao');
      const finalDate = parsed.extractedDate || lk.publishedAt;
      if (!isYear2026OrLater(finalDate, lk.url, parsed.extractedTitle || lk.title)) {
        return null;
      }
      if (parsed.paragraphs.length < 2) return null;
      const isEditorial = /\/editorial\//i.test(lk.url);
      return buildArticleRecord({
        sourceId: 'zaobao',
        title: lk.title || parsed.extractedTitle || '联合早报社论',
        url: lk.url,
        publishedAt: finalDate,
        column: isEditorial ? '早报社论' : '早报专评',
        author: parsed.extractedAuthor || (isEditorial ? '联合早报社论' : '早报评论员'),
        paragraphs: parsed.paragraphs,
        cleanHtml: parsed.cleanHtml,
      });
    } catch {
      return null;
    }
  });

  return dedupArticlesDualKey(
    articles.filter((a): a is OpinionArticle => Boolean(a))
  ).slice(0, 10);
}

export interface NativeScrapeChannelStatus {
  sourceId: OpinionSourceId;
  sourceName: string;
  ok: boolean;
  fetchedCount: number;
  latencyMs: number;
}

export interface NativeScrapeAllResult {
  articles: OpinionArticle[];
  channelStatuses: NativeScrapeChannelStatus[];
}

/**
 * Concurrently scrapes all 6 commentary sources on-device via `nativeFetchText`,
 * supporting `page` pagination and `timestamp` cache-busting for incremental refresh.
 */
export async function scrapeAllOpinionsConcurrent(
  options: { page?: number; timestamp?: number } = {}
): Promise<NativeScrapeAllResult> {
  const page = Math.max(1, options.page ?? 1);
  const ts = options.timestamp ?? Date.now();

  const jobs: Array<{ id: OpinionSourceId; run: () => Promise<OpinionArticle[]> }> = [
    { id: 'qiushi', run: () => scrapeQiushi(page, ts) },
    { id: 'zjxc', run: () => scrapeZjxc(page, ts) },
    { id: 'zaobao', run: () => scrapeZaobaoNative(page, ts) },
    { id: 'lifeweek', run: () => scrapeLifeweek(page, ts) },
    { id: 'liaowang', run: () => scrapeLiaowang(ts) },
    { id: 'yicai', run: () => scrapeYicai(page, ts) },
  ];

  const settled = await Promise.allSettled(
    jobs.map(async (job) => {
      const t0 = Date.now();
      const articles = await job.run();
      return {
        sourceId: job.id,
        articles,
        latencyMs: Date.now() - t0,
      };
    })
  );

  const articles: OpinionArticle[] = [];
  const channelStatuses: NativeScrapeChannelStatus[] = [];

  settled.forEach((res, idx) => {
    const sourceId = jobs[idx].id;
    const sourceName = OPINION_SOURCE_MAP[sourceId].name;
    if (res.status === 'fulfilled') {
      const items = res.value.articles;
      articles.push(...items);
      channelStatuses.push({
        sourceId,
        sourceName,
        ok: items.length > 0,
        fetchedCount: items.length,
        latencyMs: res.value.latencyMs,
      });
    } else {
      channelStatuses.push({
        sourceId,
        sourceName,
        ok: false,
        fetchedCount: 0,
        latencyMs: 0,
      });
    }
  });

  return {
    articles: dedupArticlesDualKey(articles),
    channelStatuses,
  };
}

/**
 * Dynamically fetches & denoises a single article's full text on card click.
 * Uses source-specific API + HTML extraction rules via `nativeFetchText`.
 */
export async function fetchOpinionDetailNative(
  article: OpinionArticle
): Promise<{
  paragraphs: string[];
  cleanHtml: string;
  publishedAt?: string;
  author?: string;
} | null> {
  if (!article.sourceUrl || !isSafeRemoteHttpUrl(article.sourceUrl)) {
    return null;
  }

  if (article.sourceId === 'lifeweek') {
    const idMatch = article.sourceUrl.match(/\/article\/(\d+)/i);
    if (idMatch?.[1]) {
      const detail = await fetchLifeweekArticleDetail(idMatch[1], {
        title: article.title,
        author: article.author,
        publishedAt: article.publishedAt,
      });
      if (detail && detail.paragraphs.length >= 2 && detail.cleanHtml) {
        return {
          paragraphs: detail.paragraphs,
          cleanHtml: detail.cleanHtml,
          publishedAt: detail.publishedAt,
          author: detail.author,
        };
      }
    }
  }

  const refererMap: Record<OpinionSourceId, string> = {
    qiushi: 'https://www.qstheory.cn/',
    zjxc: 'https://zjnews.zjol.com.cn/',
    zaobao: 'https://www.zaobao.com/forum/editorial',
    lifeweek: 'https://www.lifeweek.com.cn/',
    liaowang: 'https://lw.news.cn/',
    yicai: 'https://www.yicai.com/',
  };

  try {
    const html = await nativeFetchText(article.sourceUrl, {
      referer: refererMap[article.sourceId],
      origin: new URL(refererMap[article.sourceId]).origin,
      userAgent: article.sourceId === 'lifeweek' ? DEFAULT_NATIVE_UA : DESKTOP_NATIVE_UA,
      timeoutMs: 12000,
    });
    const parsed = extractDenoisedParagraphs(html, article.sourceId);
    if (parsed.paragraphs.length >= 2) {
      return {
        paragraphs: parsed.paragraphs,
        cleanHtml: parsed.cleanHtml,
        ...(parsed.extractedDate && isYear2026OrLater(parsed.extractedDate)
          ? { publishedAt: parsed.extractedDate }
          : {}),
        ...(parsed.extractedAuthor ? { author: parsed.extractedAuthor } : {}),
      };
    }
  } catch {}

  return null;
}
