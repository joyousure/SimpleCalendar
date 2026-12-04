/**
 * On-Device Native Direct Scraper Engine for 5 Chinese Domestic Commentary Sources
 * (`qiushi`, `zjxc`, `lifeweek`, `liaowang`, `yicai`) + Card Click Full-Text Hydrator.
 *
 * Uses `CapacitorHttp.request` inside Android APK runtime (bypassing WebView CORS
 * with custom User-Agent, Referer, ArrayBuffer Base64 decoding, GB18030/UTF-8 detection,
 * and timeout control), with a clean browser `fetch` fallback on desktop/web.
 */

import type { OpinionArticle, OpinionSourceId } from '../data/opinionsArchivePack';
import { OPINION_SOURCE_MAP } from '../data/opinionsArchivePack';
import { fetchWithTimeout } from './network';

export const DOMESTIC_OPINION_SOURCES: OpinionSourceId[] = [
  'qiushi',
  'zjxc',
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
  /^(打印本页|关闭窗口|分享让更多人看到|返回顶部|举报|关键字|文章作者|点击查看原文|微信扫描二维码|来源：《求是》|来源：浙江宣传|来源：瞭望|刊于《瞭望》|“浙江宣传”微信公众号|相关新闻|热门推荐)$/i;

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
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    const path = u.pathname.replace(/\/+$/, '') || '/';
    const keepParams = new URLSearchParams();
    u.searchParams.forEach((val, key) => {
      const k = key.toLowerCase();
      if (!k.startsWith('utm_') && k !== 'from' && k !== 'spm' && k !== '_t') {
        keepParams.set(key, val);
      }
    });
    const qs = keepParams.toString();
    return `${host}${path}${qs ? `?${qs}` : ''}`;
  } catch {
    return rawUrl.trim().toLowerCase();
  }
}

function upgradeToHttpsIfKnownDomain(url: string): string {
  if (!url.startsWith('http://')) return url;
  if (/^http:\/\/([^/]+\.)?(qstheory\.cn|zjol\.com\.cn|lifeweek\.com\.cn|news\.cn|xinhuanet\.com|yicai\.com|zaobao\.com)/i.test(url)) {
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
  // Inspect ASCII prefix for HTML <meta charset=...>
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
  // Heuristic check if server omitted charset header on a GBK page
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
 * (supporting custom User-Agent, Referer, ArrayBuffer decoding, and strict timeout),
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
      ...(options.referer ? { Referer: options.referer } : {}),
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

  // Non-native browser fallback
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
  qiushi: ['.highlight', '.content', '#article_content', '.text_con', '.trs_editor', '.detail-content', 'article'],
  zjxc: ['.article-content', '.detail_text', '.article_con', '.content', '#zoom', '.main-text', 'article'],
  lifeweek: ['.article-content', '.detail-content', '.content', '.article-body', 'article'],
  liaowang: ['#p-detail', '#detail', '.main-aticle', '.article-content', '.detail-content', '.content', '.text', 'article'],
  yicai: ['.m-txt', '.txt', '#multi-text', '.article-content', '.news_content', '.detail_content', 'article'],
  zaobao: ['article', '.article-content-container', '.article-body', '.story-body', '#story-body'],
};

const DOM_REMOVE_SELECTORS =
  'script,style,nav,header,footer,aside,noscript,iframe,svg,form,button,.share,.ad,.advertisement,.related,.recommend,.copyright,.qr,.qrcode,.ewm,.editor,.bianji,.page,.pages,#pages,.bottom_link,.article-meta,.author-card,.keyword,.tags';

/**
 * Extracts denoised article paragraphs using DOMParser + site-specific containers,
 * with regex HTML-stripper fallback when custom containers aren't matched.
 */
export function extractDenoisedParagraphs(
  rawHtml: string,
  sourceId: OpinionSourceId
): { paragraphs: string[]; cleanHtml: string; extractedTitle?: string; extractedDate?: string; extractedAuthor?: string } {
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
      const parsedMetaDate = parseDateToYmd(metaDate) || parseDateToYmd(doc.body?.textContent?.slice(0, 1500) || '');
      if (parsedMetaDate) extractedDate = parsedMetaDate;

      const metaAuthor = doc
        .querySelector('meta[name="author"]')
        ?.getAttribute('content')
        ?.trim();
      if (metaAuthor && metaAuthor.length <= 40) extractedAuthor = metaAuthor;

      // Strip global noise elements before extracting body
      doc.querySelectorAll(DOM_REMOVE_SELECTORS).forEach((el) => el.remove());

      const selectors = SOURCE_SELECTORS[sourceId] || ['.content', 'article'];
      const lines: string[] = [];

      // Special handling for Qiushi: include .highlight lead block if distinct from .content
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
        if (found && (found.textContent || '').trim().length >= 80) {
          container = found;
          break;
        }
      }

      const targetRoot = container || doc.body;
      if (targetRoot) {
        const blocks = targetRoot.querySelectorAll('h2,h3,blockquote,p,li');
        if (blocks.length >= 2) {
          blocks.forEach((node) => {
            const tag = node.tagName.toLowerCase();
            if (tag === 'p' && node.closest('blockquote')) return;
            const txt = cleanSingleLine(node.textContent || '');
            if (!txt) return;
            if (tag === 'h2' || tag === 'h3') {
              if (txt.length >= 3 && txt.length <= 60) {
                lines.push(`## ${txt}`);
              }
            } else if (tag === 'blockquote') {
              lines.push(`> ${txt}`);
            } else {
              lines.push(txt);
            }
          });
        } else {
          const rawBlocks = (targetRoot.innerHTML || '')
            .replace(/<\/(p|div|h1|h2|h3|h4|blockquote|li|tr)>/gi, '\n')
            .replace(/<br\s*\/?>/gi, '\n')
            .replace(/<[^>]+>/g, '');
          lines.push(...rawBlocks.split(/\r?\n/));
        }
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

  // Regex fallback for raw HTML fragments
  const stripped = rawHtml
    .replace(
      /<(script|style|nav|header|footer|aside|noscript|iframe|svg|figure|figcaption)\b[^>]*>[\s\S]*?<\/\1>/gi,
      '\n'
    )
    .replace(/<\/(p|div|h1|h2|h3|h4|blockquote|li|tr)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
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
      .replace(/^(?:【?瞭望评】?|社论[:：]|一财社论[:：])\s*/, '')
      .trim();

    if (title.length < 7 || title.length > 110) return;
    if (!options.matchRe.test(`${fullUrl} ${title}`)) return;

    const discoveredDate = parseDateToYmd(fullUrl) || parseDateToYmd(contextText) || undefined;
    if (!isYear2026OrLater(discoveredDate, fullUrl, title)) return;

    const normUrl = normalizeSourceUrlKey(fullUrl);
    if (seenUrl.has(normUrl) || seenTitle.has(title)) return;
    seenUrl.add(normUrl);
    seenTitle.add(title);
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
// Source 1: 《求是》 (qiushi)
// -----------------------------------------------------------------------------
async function scrapeQiushi(): Promise<OpinionArticle[]> {
  const listCandidates = [
    'https://www.qstheory.cn/dukan/qs/index.htm',
    'https://www.qstheory.cn/yaowen/index.htm',
    'https://www.qstheory.cn/',
  ];

  const collectedLinks: DiscoveredLink[] = [];
  const seenKeys = new Set<string>();
  const issuePages: string[] = [];

  for (const listUrl of listCandidates) {
    try {
      const html = await nativeFetchText(listUrl, {
        referer: 'https://www.qstheory.cn/',
        userAgent: DESKTOP_NATIVE_UA,
        timeoutMs: 11000,
      });

      // Discover latest 2026 issue directory pages on qstheory.cn
      const issueMatches = html.matchAll(
        /href=["']([^"']*qszq\/2026[^"']*|[^"']*dukan\/qs\/2026[^"']*index\.htm)["']/gi
      );
      for (const im of issueMatches) {
        try {
          const abs = upgradeToHttpsIfKnownDomain(new URL(im[1], listUrl).href);
          if (isSafeRemoteHttpUrl(abs) && !issuePages.includes(abs)) {
            issuePages.push(abs);
          }
        } catch {}
      }

      const links = extractAnchorLinks(html, listUrl, {
        matchRe: /qstheory\.cn\/(?:dukan|yaowen|zhuangao|qszq|wp).*2026.*c_\d+\.htm|dukan\/qs\/.*c_\d+\.htm/i,
        excludeRe: /\/202[0-5]|index\.htm/i,
        preferRe: /本刊编辑部|社论|评论|dukan\/qs\/2026/i,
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

  // Probe top 2026 issue TOC page if still sparse
  for (const issueUrl of issuePages.slice(0, 2)) {
    if (collectedLinks.length >= 10) break;
    try {
      const html = await nativeFetchText(issueUrl, {
        referer: 'https://www.qstheory.cn/dukan/qs/index.htm',
        userAgent: DESKTOP_NATIVE_UA,
        timeoutMs: 10000,
      });
      const links = extractAnchorLinks(html, issueUrl, {
        matchRe: /c_\d+\.htm/i,
        excludeRe: /\/202[0-5]|index\.htm/i,
        preferRe: /本刊编辑部|评论|经济|中国式现代化/i,
      });
      for (const lk of links) {
        const key = normalizeSourceUrlKey(lk.url);
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          collectedLinks.push(lk);
        }
      }
    } catch {}
  }

  const picked = collectedLinks.slice(0, 7);
  const articles = await mapWithConcurrency(picked, 3, async (lk) => {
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

  return articles.filter((a): a is OpinionArticle => Boolean(a));
}

// -----------------------------------------------------------------------------
// Source 2: 浙江宣传 (zjxc)
// -----------------------------------------------------------------------------
async function scrapeZjxc(): Promise<OpinionArticle[]> {
  const listCandidates = [
    'https://zjnews.zjol.com.cn/zjxc/index.shtml',
    'https://zjnews.zjol.com.cn/',
    'https://www.zjol.com.cn/',
  ];

  const collectedLinks: DiscoveredLink[] = [];
  const seenKeys = new Set<string>();

  for (const listUrl of listCandidates) {
    try {
      const html = await nativeFetchText(listUrl, {
        referer: 'https://zjnews.zjol.com.cn/',
        userAgent: DESKTOP_NATIVE_UA,
        timeoutMs: 11000,
      });
      const links = extractAnchorLinks(html, listUrl, {
        matchRe: /zjol\.com\.cn\/.*(?:2026\d{2}|\/2026\/|zjxc).*\.(?:s?html)|浙江宣传/i,
        excludeRe: /\/202[0-5]|index\.shtml|about|contact|video/i,
        preferRe: /zjxc|浙江宣传/i,
      });
      for (const lk of links) {
        const key = normalizeSourceUrlKey(lk.url);
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          collectedLinks.push(lk);
        }
      }
      if (collectedLinks.length >= 8) break;
    } catch {}
  }

  const picked = collectedLinks.slice(0, 7);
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

  return articles.filter((a): a is OpinionArticle => Boolean(a));
}

// -----------------------------------------------------------------------------
// Source 3: 《三联生活周刊》 (lifeweek)
// -----------------------------------------------------------------------------
async function fetchLifeweekArticleDetail(
  id: string,
  fallbackUrl?: string
): Promise<OpinionArticle | null> {
  const canonicalUrl = fallbackUrl || `https://www.lifeweek.com.cn/article/${id}`;
  // 1. Primary JSON detail API
  try {
    const rawJson = await nativeFetchText(`https://www.lifeweek.com.cn/api/article/${id}`, {
      referer: 'https://www.lifeweek.com.cn/',
      accept: 'application/json,text/plain,*/*',
      userAgent: DEFAULT_NATIVE_UA,
      timeoutMs: 10000,
    });
    const parsedJson = JSON.parse(rawJson) as {
      model?: {
        title?: string;
        content?: string;
        tagName?: string;
        aritcleAuthors?: string;
        author?: string;
        publishTime?: string | number;
        createTime?: string | number;
        summary?: string;
      };
    };
    const mod = parsedJson?.model;
    if (mod && mod.title) {
      const pubDate =
        parseDateToYmd(mod.publishTime) ||
        parseDateToYmd(mod.createTime) ||
        undefined;
      if (!isYear2026OrLater(pubDate, canonicalUrl, mod.title)) {
        return null;
      }
      const extracted = extractDenoisedParagraphs(mod.content || '', 'lifeweek');
      if (extracted.paragraphs.length >= 2) {
        return buildArticleRecord({
          id: `lw-${id}`,
          sourceId: 'lifeweek',
          title: mod.title.trim(),
          url: canonicalUrl,
          publishedAt: pubDate || extracted.extractedDate,
          column: mod.tagName?.trim() || '卷首语 · 专栏',
          author: mod.aritcleAuthors?.trim() || mod.author?.trim() || '三联生活周刊',
          summary: mod.summary?.trim(),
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
      userAgent: DEFAULT_NATIVE_UA,
      timeoutMs: 11000,
    });
    const extracted = extractDenoisedParagraphs(html, 'lifeweek');
    const pubDate = extracted.extractedDate;
    if (!isYear2026OrLater(pubDate, canonicalUrl, extracted.extractedTitle)) {
      return null;
    }
    if (extracted.paragraphs.length >= 2) {
      return buildArticleRecord({
        id: `lw-${id}`,
        sourceId: 'lifeweek',
        title: extracted.extractedTitle || extracted.paragraphs[0].slice(0, 48),
        url: canonicalUrl,
        publishedAt: pubDate,
        author: extracted.extractedAuthor || '三联生活周刊',
        paragraphs: extracted.paragraphs,
        cleanHtml: extracted.cleanHtml,
      });
    }
  } catch {}

  return null;
}

async function scrapeLifeweek(): Promise<OpinionArticle[]> {
  const candidates = [
    'https://www.lifeweek.com.cn/',
    'https://www.lifeweek.com.cn/column',
  ];
  const ids: string[] = [];

  for (const listUrl of candidates) {
    try {
      const html = await nativeFetchText(listUrl, {
        referer: 'https://www.lifeweek.com.cn/',
        userAgent: DEFAULT_NATIVE_UA,
        timeoutMs: 11000,
      });
      const matches = html.matchAll(/(?:lifeweek\.com\.cn)?\/article\/(\d{4,10})/gi);
      for (const m of matches) {
        const id = m[1];
        // Check adjacent text context for 2025 exclusion before queueing detail fetch
        const idx = m.index ?? 0;
        const snippet = html.slice(Math.max(0, idx - 120), Math.min(html.length, idx + 220));
        if (/(?:^|[^\d])202[0-5](?:[-/年.])/.test(snippet)) continue;
        if (!ids.includes(id)) ids.push(id);
      }
      if (ids.length >= 8) break;
    } catch {}
  }

  const pickedIds = ids.slice(0, 7);
  const results = await mapWithConcurrency(pickedIds, 3, (id) =>
    fetchLifeweekArticleDetail(id)
  );
  return results.filter((a): a is OpinionArticle => Boolean(a));
}

// -----------------------------------------------------------------------------
// Source 4: 《瞭望》 (liaowang)
// -----------------------------------------------------------------------------
async function scrapeLiaowang(): Promise<OpinionArticle[]> {
  const listCandidates = [
    'https://lw.news.cn/',
    'https://lw.xinhuanet.com/',
  ];
  const collectedLinks: DiscoveredLink[] = [];
  const seenKeys = new Set<string>();

  for (const listUrl of listCandidates) {
    try {
      const html = await nativeFetchText(listUrl, {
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
      if (collectedLinks.length >= 8) break;
    } catch {}
  }

  const picked = collectedLinks.slice(0, 7);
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

  return articles.filter((a): a is OpinionArticle => Boolean(a));
}

// -----------------------------------------------------------------------------
// Source 5: 《第一财经》 (yicai)
// -----------------------------------------------------------------------------
interface YicaiRowCandidate {
  id: string;
  title: string;
  notes?: string;
  author?: string;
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
        String(r.CreationDate ?? r.CreateDate ?? r.LastUpdateDate ?? r.pubDate ?? '')
      ) || undefined;

    if (!isYear2026OrLater(pubDate, fullUrl, title)) continue;

    out.push({
      id,
      title,
      notes: cleanSingleLine(String(r.newsnotes ?? r.NewsNotes ?? r.desc ?? '')),
      author: cleanSingleLine(String(r.creatername ?? r.Author ?? r.author ?? '')),
      publishedAt: pubDate,
      url: fullUrl,
    });
  }
  return out;
}

async function scrapeYicai(): Promise<OpinionArticle[]> {
  const apiCandidates = [
    'https://www.yicai.com/api/ajax/getlistbycid?cid=15&page=1&pagesize=25',
    'https://www.yicai.com/api/ajax/getlatest?page=1&pagesize=30',
    'https://www.yicai.com/api/ajax/getjuhelist?action=news&page=1&pagesize=25',
  ];

  const allRows: YicaiRowCandidate[] = [];
  const seenUrl = new Set<string>();

  for (const apiUrl of apiCandidates) {
    try {
      const text = await nativeFetchText(apiUrl, {
        referer: 'https://www.yicai.com/',
        accept: 'application/json,text/plain,*/*',
        userAgent: DESKTOP_NATIVE_UA,
        timeoutMs: 10000,
      });
      if (!text.trim().startsWith('{') && !text.trim().startsWith('[')) continue;
      const json = JSON.parse(text) as unknown;
      const rows = normalizeYicaiRows(json);
      for (const row of rows) {
        const key = normalizeSourceUrlKey(row.url);
        if (!seenUrl.has(key)) {
          seenUrl.add(key);
          allRows.push(row);
        }
      }
      if (allRows.length >= 12) break;
    } catch {}
  }

  // Fallback to Yicai opinion channel HTML page if AJAX API returned empty
  if (allRows.length === 0) {
    try {
      const html = await nativeFetchText('https://www.yicai.com/opinion/', {
        referer: 'https://www.yicai.com/',
        userAgent: DESKTOP_NATIVE_UA,
        timeoutMs: 11000,
      });
      const links = extractAnchorLinks(html, 'https://www.yicai.com/opinion/', {
        matchRe: /yicai\.com\/news\/\d+\.html/i,
        excludeRe: /\/202[0-5]/i,
        preferRe: /社论|评论|编者按|快评/i,
      });
      links.forEach((lk) => {
        const mId = lk.url.match(/\/news\/(\d+)\.html/i);
        allRows.push({
          id: mId?.[1] || stableArticleId('yicai', lk.url),
          title: lk.title,
          publishedAt: lk.publishedAt,
          url: lk.url,
        });
      });
    } catch {}
  }

  // Prioritize editorial / commentary columns
  const editorialRows = allRows.filter((r) =>
    /编者按|社论|评论|快评|首席|观察|专栏/.test(`${r.title} ${r.notes || ''}`)
  );
  const picked = (editorialRows.length >= 3 ? editorialRows : allRows).slice(0, 7);

  const articles = await mapWithConcurrency(picked, 3, async (row) => {
    try {
      const html = await nativeFetchText(row.url, {
        referer: 'https://www.yicai.com/',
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
        author: parsed.extractedAuthor || row.author || '第一财经',
        summary: row.notes || undefined,
        paragraphs: parsed.paragraphs,
        cleanHtml: parsed.cleanHtml,
      });
    } catch {
      return null;
    }
  });

  return articles.filter((a): a is OpinionArticle => Boolean(a));
}

export interface DomesticScrapeChannelStatus {
  sourceId: OpinionSourceId;
  sourceName: string;
  ok: boolean;
  fetchedCount: number;
  latencyMs: number;
}

export interface DomesticScrapeResult {
  articles: OpinionArticle[];
  channelStatuses: DomesticScrapeChannelStatus[];
}

/**
 * Concurrently scrapes all 5 Chinese domestic commentary outlets on-device via `nativeFetchText`.
 */
export async function scrapeDomesticOpinionsConcurrent(): Promise<DomesticScrapeResult> {
  const jobs: Array<{ id: OpinionSourceId; run: () => Promise<OpinionArticle[]> }> = [
    { id: 'qiushi', run: scrapeQiushi },
    { id: 'zjxc', run: scrapeZjxc },
    { id: 'lifeweek', run: scrapeLifeweek },
    { id: 'liaowang', run: scrapeLiaowang },
    { id: 'yicai', run: scrapeYicai },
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
  const channelStatuses: DomesticScrapeChannelStatus[] = [];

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

  return { articles, channelStatuses };
}

/**
 * Dynamically fetches & denoises a single article's full text on card click.
 * Uses source-specific API + HTML extraction rules via `nativeFetchText`.
 */
export async function fetchOpinionDetailNative(
  article: OpinionArticle
): Promise<{ paragraphs: string[]; cleanHtml: string; publishedAt?: string; author?: string } | null> {
  if (!article.sourceUrl || !isSafeRemoteHttpUrl(article.sourceUrl)) {
    return null;
  }

  // Special API fast-path for 《三联生活周刊》
  if (article.sourceId === 'lifeweek') {
    const idMatch = article.sourceUrl.match(/\/article\/(\d+)/i);
    if (idMatch?.[1]) {
      const detail = await fetchLifeweekArticleDetail(idMatch[1], article.sourceUrl);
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
    zaobao: 'https://www.zaobao.com/',
    lifeweek: 'https://www.lifeweek.com.cn/',
    liaowang: 'https://lw.news.cn/',
    yicai: 'https://www.yicai.com/',
  };

  try {
    const html = await nativeFetchText(article.sourceUrl, {
      referer: refererMap[article.sourceId],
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
