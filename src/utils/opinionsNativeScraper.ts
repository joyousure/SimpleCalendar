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
  'liaowang',
  'yicai',
];

export const DEFAULT_NATIVE_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
export const IPHONE_SAFARI_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15';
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
const MIN_HISTORY_YEAR = 2025;
const MAX_PER_SOURCE_ARTICLES = 360;

const HEAD_NOISE_RE =
  /^(来源|作者|原标题|发表于|发布时间|责编|编辑|校对|排版|图源|图片来源|新华社发|视觉中国|点击量|阅读量|分享到|字体[:：]|微信扫一扫|原标题[:：]|Title:|URL Source:|Published Time:|Markdown Content:)[:：]?/i;

const TAIL_STOP_RE =
  /(责任编辑|【纠错】|【责任编辑|此内容为第一财经原创|第一财经广告合作|未经第一财经|第一财经保留追究|新报业媒体有限公司版权所有|新报业媒体|SPH\s*Media|MDDI\s*\(P\)|MCI\s*\(P\)|早报俱乐部|成为早报订户|立即订阅.*早报|延伸阅读|相关推荐|相关阅读|相关报道|热门文章|更多报道|阅读下一篇|上一篇[:：]|下一篇[:：]|未经授权.*禁止转载|扫一扫.*关注|版权声明|报社热线|新闻热线|读者热线|订阅热线|特别声明|免责声明|文章内容仅供参考，不构成投资建议|点赞.*在看|打开.*客户端|下载三联中读|三联生活周刊版权所有|精彩评论|写评论|购买本期杂志|加入VIP|会员免费读)/i;

const ZAOBAO_TAIL_STOP_RE =
  /^(?:延伸阅读|相关阅读|相关新闻|热门|早报俱乐部|订阅热线|新报业媒体|MDDI\s*\(P\)|提醒：新加坡网络业者|在中国的用户请游览)[:：]?/i;

const ZAOBAO_TRAILING_TAG_RE =
  /^(?:社论|早报社论|言论|标签[:：]?\s*社论|栏目[:：]?\s*社论|关键词[:：]?\s*社论)$/i;

const LINE_NOISE_RE =
  /^(打印本页|关闭窗口|分享让更多人看到|返回顶部|举报|关键字|文章作者|点击查看原文|微信扫描二维码|来源：《求是》|来源：浙江宣传|来源：瞭望|刊于《瞭望》|“浙江宣传”微信公众号|相关新闻|热门推荐|点击下载.*客户端|免费试读|打开App阅读|下载三联中读App)$/i;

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
      .replace(/^m\./, '')
      .replace(/zaobao\.com\.sg$/, 'zaobao.com');
    const path = u.pathname.replace(/\/+$/, '') || '/';
    return `${host}${path}`;
  } catch {
    return rawUrl.trim().split('#')[0].split('?')[0].replace(/^https?:\/\//i, '').toLowerCase();
  }
}

export function normalizeTitleKey(rawTitle?: string): string {
  if (!rawTitle) return '';
  return rawTitle
    .replace(/^(?:早报社论|社论|【?瞭望评】?|一财社论|编者按|浙江宣传|卷首语|专栏|新华网评)[:：\s]*/i, '')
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
    ) &&
    !/^http:\/\/qc\.wa\.news\.cn/i.test(url)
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

function pushCleanLines(lines: string[], sourceId?: OpinionSourceId): string[] {
  const paragraphs: string[] = [];
  const seen = new Set<string>();

  for (const rawLine of lines) {
    if (rawLine.trim() === '__HARD_TAIL_STOP__') break;
    const isHeading = rawLine.startsWith('## ');
    const isQuote = rawLine.startsWith('> ');
    const body = isHeading
      ? rawLine.slice(3)
      : isQuote
      ? rawLine.slice(2)
      : rawLine;

    const t = cleanSingleLine(body);
    if (!t) continue;
    if (sourceId === 'zaobao' && ZAOBAO_TAIL_STOP_RE.test(t)) break;
    if (TAIL_STOP_RE.test(t)) break;
    if (sourceId === 'zaobao' && ZAOBAO_TRAILING_TAG_RE.test(t)) continue;
    if (LINE_NOISE_RE.test(t)) continue;
    if (paragraphs.length < 4 && t.length < 65 && HEAD_NOISE_RE.test(t)) continue;
    if (!isHeading && !isQuote && t.length < 10) continue;

    const token = isHeading ? `## ${t}` : isQuote ? `> ${t}` : t;
    if (!seen.has(token)) {
      seen.add(token);
      paragraphs.push(token);
    }
  }

  if (sourceId === 'zaobao') {
    while (
      paragraphs.length > 0 &&
      ZAOBAO_TRAILING_TAG_RE.test(paragraphs[paragraphs.length - 1])
    ) {
      paragraphs.pop();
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
  zjxc: [
    '.article-content',
    '.detail_text',
    '.article_con',
    '.contTxt',
    '.content',
    '.article',
    '#detail',
    '.news-con',
    '.TRS_Editor',
    '#zoom',
    '.main-text',
    'article',
  ],
  lifeweek: ['.article-content', '.detail-content', '.content', '.article-body', 'article'],
  liaowang: ['#p-detail', '#detail', '.main-aticle', '.article-content', '.detail-content', '.content', '.text', 'article'],
  yicai: ['#multi-text', '.m-txt', '.txt', '.article-content', '.news_content', '.detail_content', 'article'],
  zaobao: ['.article-content-container', '.article-body', '.story-body', '#story-body', 'article'],
};

const DOM_REMOVE_SELECTORS = [
  'script',
  'style',
  'nav',
  'header',
  'footer',
  'aside',
  'noscript',
  'iframe',
  'svg',
  'form',
  'button',
  '.share',
  '.ad',
  '.advertisement',
  '.related',
  '.related-articles',
  '.article-related',
  '.recommend',
  '.hot-articles',
  '.article-footer',
  '.subscribe-banner',
  '.paywall-banner',
  '.membership-banner',
  '.social-share',
  '.article-share',
  '.article-tags',
  '.more-articles',
  '[data-testid*="related"]',
  '[class*="related-article"]',
  '[class*="subscribe"]',
  '.copyright',
  '.qr',
  '.qrcode',
  '.ewm',
  '.editor',
  '.bianji',
  '.page',
  '.pages',
  '#pages',
  '.bottom_link',
  '.article-meta',
  '.author-card',
  '.keyword',
  '.tags',
  '.m-gzh',
  '.statement',
].join(',');

/**
 * Extracts lines cleanly from an HTML container, preserving ALL <br>-separated bare text nodes,
 * <div> blocks, <p> paragraphs, headings, and blockquotes without losing segmented text.
 */
function extractStructuredLinesFromElement(
  doc: Document,
  root: Element,
  sourceId: OpinionSourceId
): string[] {
  const clone = root.cloneNode(true) as Element;

  // Enforce Zaobao <p>-level tail stop & standalone recommendation-link (>=80% single <a>) break
  let hitHardStop = false;
  for (const p of Array.from(clone.querySelectorAll('p'))) {
    if (hitHardStop) {
      p.remove();
      continue;
    }
    const pText = cleanSingleLine(p.textContent || '');
    if (sourceId === 'zaobao') {
      if (ZAOBAO_TRAILING_TAG_RE.test(pText)) {
        p.remove();
        continue;
      }
      if (ZAOBAO_TAIL_STOP_RE.test(pText)) {
        p.replaceWith(doc.createTextNode('\n__HARD_TAIL_STOP__\n'));
        hitHardStop = true;
        continue;
      }
      const anchors = p.querySelectorAll('a');
      const firstAnchor = p.querySelector('a');
      if (anchors.length === 1 && firstAnchor && pText.length > 0) {
        const aLen = cleanSingleLine(firstAnchor.textContent || '').replace(/\s+/g, '').length;
        const pLen = pText.replace(/\s+/g, '').length;
        if (pLen > 0 && aLen / pLen >= 0.8) {
          p.replaceWith(doc.createTextNode('\n__HARD_TAIL_STOP__\n'));
          hitHardStop = true;
          continue;
        }
      }
    }
  }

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
 * Extracts denoised article paragraphs using DOMParser pre-cleaning + site-specific containers,
 * handling <br> + <div> + <p> layouts uniformly with hard tail-noise truncation.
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
  rawBodyHead?: string;
  channelHint?: string;
} {
  if (!rawHtml || typeof rawHtml !== 'string') {
    return { paragraphs: [], cleanHtml: '' };
  }

  let extractedTitle: string | undefined;
  let extractedDate: string | undefined;
  let extractedAuthor: string | undefined;
  let rawBodyHead: string | undefined;
  let channelHint: string | undefined;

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

      const metaAuthor =
        doc.querySelector('meta[name="author"]')?.getAttribute('content')?.trim() ||
        cleanSingleLine(
          doc.querySelector('.appellation, .headword, .author-name, .info .author')?.textContent || ''
        );
      if (metaAuthor && metaAuthor.length <= 60) extractedAuthor = metaAuthor;

      const infoPreHead = cleanSingleLine(
        doc.querySelector('.info, .appellation, .highlight, .article-meta')?.textContent || ''
      );
      channelHint = cleanSingleLine(
        doc.querySelector('meta[name="channel"]')?.getAttribute('content') ||
          doc
            .querySelector(
              '.m-crumb, .crumbs, .crumb, .breadcrumb, .m-title .f-fl, .m-title a[href*="/comment"], .channel-name'
            )
            ?.textContent ||
          ''
      );

      // DOM pre-cleaning before picking container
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
        const containerText = cleanSingleLine(targetRoot.textContent || '');
        rawBodyHead = cleanSingleLine(
          infoPreHead ? `${infoPreHead} ${containerText}` : containerText
        ).slice(0, 800);
        lines.push(...extractStructuredLinesFromElement(doc, targetRoot, sourceId));
      }

      const paragraphs = pushCleanLines(lines, sourceId);
      if (paragraphs.length >= 2) {
        return {
          paragraphs,
          cleanHtml: paragraphsToSafeCleanHtml(paragraphs),
          extractedTitle,
          extractedDate,
          extractedAuthor,
          rawBodyHead,
          channelHint,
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
  if (!rawBodyHead) {
    rawBodyHead = cleanSingleLine(stripped).slice(0, 800);
  }
  const paragraphs = pushCleanLines(stripped.split(/\r?\n/), sourceId);
  return {
    paragraphs,
    cleanHtml: paragraphsToSafeCleanHtml(paragraphs),
    extractedTitle,
    extractedDate,
    extractedAuthor,
    rawBodyHead,
    channelHint,
  };
}

/**
 * Extracts denoised article paragraphs from `r.jina.ai` rendered Markdown output.
 */
function extractDenoisedFromJinaMarkdown(
  rawMd: string,
  sourceId: OpinionSourceId
): {
  paragraphs: string[];
  cleanHtml: string;
  extractedTitle?: string;
  extractedDate?: string;
  extractedAuthor?: string;
} {
  if (!rawMd || typeof rawMd !== 'string') {
    return { paragraphs: [], cleanHtml: '' };
  }

  let extractedTitle: string | undefined;
  let extractedDate: string | undefined;
  let extractedAuthor: string | undefined;

  const titleMatch = rawMd.match(/^Title:\s*(.+)$/m);
  if (titleMatch?.[1]) {
    const t = cleanSingleLine(
      titleMatch[1].replace(/\s*[-_|｜]\s*(?:三联生活周刊|Lifeweek).*$/i, '')
    );
    if (t.length >= 4 && t.length <= 160) extractedTitle = t;
  }

  const pubMatch = rawMd.match(/^Published Time:\s*(.+)$/m);
  if (pubMatch?.[1]) {
    extractedDate = parseDateToYmd(pubMatch[1]) || undefined;
  }

  const contentMarker = rawMd.indexOf('Markdown Content:');
  const bodyMd =
    contentMarker >= 0 ? rawMd.slice(contentMarker + 'Markdown Content:'.length) : rawMd;

  if (!extractedDate) {
    extractedDate = parseDateToYmd(bodyMd.slice(0, 1400)) || undefined;
  }

  const authorMatch = bodyMd.slice(0, 1200).match(/(?:文\s*[|｜/]\s*|作者[:：]\s*)([^\n\r|｜]{2,24})/);
  if (authorMatch?.[1]) {
    const a = cleanSingleLine(authorMatch[1]);
    if (a.length >= 2 && a.length <= 24) extractedAuthor = a;
  }

  const rawLines = bodyMd.split(/\r?\n/);
  const cleanedLines: string[] = [];
  let startedBody = false;

  for (const line of rawLines) {
    const noImg = line.replace(/!\[[^\]]*\]\([^)]*\)/g, '').trim();
    if (!noImg) continue;
    if (/^[-=*_]{3,}$/.test(noImg)) continue;

    // Skip top menu / nav bullet links before article body starts
    const isNavBullet = /^[*•-]\s+\[[^\]]{1,24}\]\(https?:\/\/[^)]+\)\s*$/.test(noImg);
    const isStandaloneShortLink = /^\[[^\]]{1,20}\]\(https?:\/\/[^)]+\)\s*$/.test(noImg);
    if (!startedBody && (isNavBullet || isStandaloneShortLink)) continue;

    // Convert markdown headings & quotes, stripping inline links cleanly
    const plainLine = noImg
      .replace(/\[([^\]]+)\]\((?:https?:\/\/|\/)[^)]+\)/g, '$1')
      .trim();

    if (/^#{1,3}\s+/.test(plainLine)) {
      const hText = cleanSingleLine(plainLine.replace(/^#+\s*/, ''));
      if (!extractedTitle && hText.length >= 4 && hText.length <= 120) {
        extractedTitle = hText;
        continue;
      }
      if (extractedTitle && normalizeTitleKey(hText) === normalizeTitleKey(extractedTitle)) {
        continue;
      }
      if (hText.length >= 3 && hText.length <= 60) {
        cleanedLines.push(`## ${hText}`);
      }
      continue;
    }

    if (/^>\s+/.test(plainLine)) {
      const qText = cleanSingleLine(plainLine.replace(/^>\s+/, ''));
      if (qText.length >= 6) {
        startedBody = true;
        cleanedLines.push(`> ${qText}`);
      }
      continue;
    }

    const stripped = cleanSingleLine(plainLine.replace(/^[*•-]\s+/, ''));
    if (!stripped) continue;
    if (!startedBody && /^(?:首页|杂志|专栏|专题|听书|搜索|登录|注册|三联生活周刊)$/i.test(stripped)) {
      continue;
    }
    if (stripped.length >= 25) startedBody = true;
    cleanedLines.push(stripped);
  }

  const paragraphs = pushCleanLines(cleanedLines, sourceId);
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

/**
 * Allows 2025+ articles for historical deep pagination (zjxc pages 2..30, qiushi past issues, yicai history)
 * while rejecting pre-2025 sidebar template links.
 */
export function isYear2025OrLater(
  publishedAt?: string | null,
  url?: string,
  title?: string
): boolean {
  const combined = `${publishedAt || ''} ${url || ''} ${title || ''}`;
  if (/(?:^|[^\d])(201\d|2020|2021|2022|2023|2024)(?:[-_/年第.]|$)/.test(combined)) {
    return false;
  }
  if (publishedAt && /^\d{4}/.test(publishedAt)) {
    const yr = Number(publishedAt.slice(0, 4));
    if (Number.isFinite(yr) && yr < MIN_HISTORY_YEAR) return false;
  }
  if (url) {
    const urlDate = parseDateToYmd(url);
    if (urlDate && Number(urlDate.slice(0, 4)) < MIN_HISTORY_YEAR) return false;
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
      .replace(/^(?:【?瞭望评】?|早报社论[:：]?|社论[:：]|一财社论[:：]|浙江宣传\s*[|丨｜:：]\s*)\s*/, '')
      .trim();

    if (title.length < 7 || title.length > 120) return;
    if (!options.matchRe.test(`${fullUrl} ${title}`)) return;

    const discoveredDate = parseDateToYmd(fullUrl) || parseDateToYmd(contextText) || undefined;
    if (!isYear2025OrLater(discoveredDate, fullUrl, title)) return;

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
// Source 1: 《求是》 (qiushi) — 总目录回溯 + 已扫描目录游标持久化与自动重置 + 5并发详情拉取
// -----------------------------------------------------------------------------
const QIUSHI_STRICT_BYLINE_RE =
  /(?:《求是》杂志编辑部|《求是》杂志评论员|本刊编辑部|本刊评论员)/;

interface QiushiScrapeResult {
  articles: OpinionArticle[];
  scannedCatalogKeys: string[];
  didResetCatalogs: boolean;
}

async function scrapeQiushi(
  scannedCatalogs: string[] = [],
  ts = Date.now(),
  knownUrlKeys?: Set<string>
): Promise<QiushiScrapeResult> {
  const baseEntries = [
    'https://www.qstheory.cn/dukan/qs/qs.htm',
    'https://www.qstheory.cn/qs/mulu.htm',
    'https://www.qstheory.cn/',
    'https://www.qstheory.cn/dukan/qs/index.htm',
    'https://www.qstheory.cn/yaowen/index.htm',
    'https://www.qstheory.cn/qswp.htm',
    'https://www.qstheory.cn/qswp/index.htm',
  ];

  const issueCatalogUrls: string[] = [];
  const issueCatalogKeySet = new Set<string>();
  const annualCatalogUrls: string[] = [];
  const annualCatalogKeySet = new Set<string>();
  const directHomeLinks: DiscoveredLink[] = [];
  const catalogArticleLinks: DiscoveredLink[] = [];
  const seenUrls = new Set<string>();
  const seenTitles = new Set<string>();

  const pushCandidate = (target: DiscoveredLink[], lk: DiscoveredLink) => {
    const uKey = normalizeSourceUrlKey(lk.url);
    if (issueCatalogKeySet.has(uKey) || annualCatalogKeySet.has(uKey)) return;
    const tKey = normalizeTitleKey(lk.title);
    if (seenUrls.has(uKey) || (tKey && seenTitles.has(tKey))) return;
    seenUrls.add(uKey);
    if (tKey) seenTitles.add(tKey);
    target.push(lk);
  };

  const addIssueCatalog = (absUrl: string, anchorText: string) => {
    if (!isSafeRemoteHttpUrl(absUrl)) return;
    if (!isYear2025OrLater(undefined, absUrl, anchorText)) return;
    const k = normalizeSourceUrlKey(absUrl);
    if (!issueCatalogKeySet.has(k)) {
      issueCatalogKeySet.add(k);
      issueCatalogUrls.push(absUrl);
    }
  };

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

    // 1. Discover past issue catalog pages (/dukan/qs/YYYY-MM/DD/c_xxxx.htm or 2025/2026年第N期 / annual catalog)
    const issueAnchorRe = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    let im: RegExpExecArray | null;
    while ((im = issueAnchorRe.exec(html))) {
      const rawHref = im[1];
      const anchorText = cleanSingleLine(im[2].replace(/<[^>]+>/g, ''));
      const isLegacyCatalog = /dukan\/qs\/\d{4}-\d{2}\/\d{2}\/c_\d+\.htm/i.test(rawHref);
      const isCurrentIssueCatalog =
        /^\s*(?:《求是》)?\s*202[56]\s*年第\s*\d+\s*期\s*$/.test(anchorText) &&
        /\/\d{8}\/[a-f0-9]+\/c\.html$/i.test(rawHref);
      const isAnnualCatalog =
        /mulu\.htm/i.test(listUrl) &&
        /^202[56]年$/.test(anchorText) &&
        /\/\d{8}\/[a-f0-9]+\/c\.html$/i.test(rawHref);

      if (!isLegacyCatalog && !isCurrentIssueCatalog && !isAnnualCatalog) continue;
      try {
        const abs = upgradeToHttpsIfKnownDomain(new URL(rawHref, listUrl).href);
        if (isAnnualCatalog) {
          if (isSafeRemoteHttpUrl(abs)) {
            const ak = normalizeSourceUrlKey(abs);
            if (!annualCatalogKeySet.has(ak)) {
              annualCatalogKeySet.add(ak);
              annualCatalogUrls.push(abs);
            }
          }
        } else {
          addIssueCatalog(abs, anchorText);
        }
      } catch {}
    }

    // 2. Pick up direct article links on homepage / yaowen / qswp
    if (!/mulu\.htm/i.test(listUrl)) {
      const links = extractAnchorLinks(html, listUrl, {
        matchRe: /dukan|yaowen|qswp|qslgxd|c_\d+\.htm|\/c\.html|\d{4}[-/]\d{2}.*\.htm/i,
        excludeRe: /\/202[0-4]|index\.htm|qs\.htm|mulu\.htm|\/(?:sp|video|photo|tupian)\b/i,
        preferRe: /本刊编辑部|本刊评论员|《求是》杂志编辑部|《求是》杂志评论员|求是网评|社论|dukan\/qs/i,
      });
      for (const lk of links) {
        pushCandidate(directHomeLinks, lk);
      }
    }
  }

  // Expand 2026/2025 annual catalog pages discovered on /qs/mulu.htm into full per-issue catalog links
  if (annualCatalogUrls.length > 0) {
    const annualPages = await Promise.allSettled(
      annualCatalogUrls.slice(0, 2).map(async (aUrl) => ({
        aUrl,
        html: await nativeFetchText(appendCacheBust(aUrl, ts), {
          referer: 'https://www.qstheory.cn/qs/mulu.htm',
          origin: 'https://www.qstheory.cn',
          userAgent: DESKTOP_NATIVE_UA,
          timeoutMs: 11000,
        }),
      }))
    );
    for (const ar of annualPages) {
      if (ar.status !== 'fulfilled') continue;
      const { aUrl, html } = ar.value;
      const issueRe = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
      let am: RegExpExecArray | null;
      while ((am = issueRe.exec(html))) {
        const rawHref = am[1];
        const anchorText = cleanSingleLine(am[2].replace(/<[^>]+>/g, ''));
        const isIssue =
          /dukan\/qs\/\d{4}-\d{2}\/\d{2}\/c_\d+\.htm/i.test(rawHref) ||
          (/202[56]年第\s*\d+\s*期/.test(anchorText) &&
            /\/\d{8}\/[a-f0-9]+\/c\.html$/i.test(rawHref));
        if (!isIssue) continue;
        try {
          const abs = upgradeToHttpsIfKnownDomain(new URL(rawHref, aUrl).href);
          addIssueCatalog(abs, anchorText);
        } catch {}
      }
    }
  }

  // Sort issue catalogs newest -> oldest by embedded date in URL
  issueCatalogUrls.sort((a, b) => {
    const da = parseDateToYmd(a) || '';
    const db = parseDateToYmd(b) || '';
    return db.localeCompare(da);
  });

  // Always check latest catalog first + 4 unscanned past catalogs; reset cursor if all scanned
  const scannedSet = new Set(scannedCatalogs.map((k) => k.toLowerCase()));
  const targetIssues: string[] = [];
  let didResetCatalogs = false;

  if (issueCatalogUrls.length > 0) {
    const latestCatalog = issueCatalogUrls[0];
    targetIssues.push(latestCatalog);

    const pastCatalogs = issueCatalogUrls.slice(1);
    const unscannedPast = pastCatalogs.filter(
      (u) => !scannedSet.has(normalizeSourceUrlKey(u).toLowerCase())
    );

    if (unscannedPast.length === 0 && pastCatalogs.length > 0) {
      didResetCatalogs = true;
      targetIssues.push(...pastCatalogs.slice(0, 4));
    } else {
      targetIssues.push(...unscannedPast.slice(0, 4));
    }
  }

  const issueResults = await Promise.allSettled(
    targetIssues.map(async (issueUrl) => ({
      issueUrl,
      html: await nativeFetchText(appendCacheBust(issueUrl, ts), {
        referer: 'https://www.qstheory.cn/dukan/qs/qs.htm',
        origin: 'https://www.qstheory.cn',
        userAgent: DESKTOP_NATIVE_UA,
        timeoutMs: 11000,
      }),
    }))
  );

  const succeededCatalogKeys: string[] = [];
  for (const ir of issueResults) {
    if (ir.status !== 'fulfilled') continue;
    const { issueUrl, html } = ir.value;
    succeededCatalogKeys.push(normalizeSourceUrlKey(issueUrl).toLowerCase());
    const links = extractAnchorLinks(html, issueUrl, {
      matchRe: /c_\d+\.htm|\/c\.html|dukan\/qs/i,
      excludeRe: /\/202[0-4]|index\.htm|qs\.htm/i,
      preferRe: /《求是》杂志编辑部|《求是》杂志评论员|本刊编辑部|本刊评论员|社论|评论/i,
    });
    for (const lk of links) {
      pushCandidate(catalogArticleLinks, lk);
    }
  }

  const scoreQiushiLink = (lk: DiscoveredLink) => {
    let s = 0;
    if (QIUSHI_STRICT_BYLINE_RE.test(lk.title)) s += 8;
    if (/评论|社论|评论员|编辑部/.test(lk.title)) s += 4;
    if (/dukan\/qs/.test(lk.url)) s += 2;
    if (/yaowen|qswp|qslgxd/.test(lk.url)) s += 1;
    return s;
  };
  catalogArticleLinks.sort((a, b) => scoreQiushiLink(b) - scoreQiushiLink(a));
  directHomeLinks.sort((a, b) => scoreQiushiLink(b) - scoreQiushiLink(a));

  const collectedLinks = [...catalogArticleLinks, ...directHomeLinks];
  const freshLinks = knownUrlKeys?.size
    ? collectedLinks.filter((lk) => !knownUrlKeys.has(normalizeSourceUrlKey(lk.url)))
    : collectedLinks;

  // Fetch detail pages with 5-concurrency limit to prevent blocking
  const picked = freshLinks.slice(0, 50);
  const articles = await mapWithConcurrency(picked, 5, async (lk) => {
    try {
      const html = await nativeFetchText(lk.url, {
        referer: 'https://www.qstheory.cn/',
        userAgent: DESKTOP_NATIVE_UA,
        timeoutMs: 11000,
      });
      const parsed = extractDenoisedParagraphs(html, 'qiushi');
      const finalTitle = lk.title || parsed.extractedTitle || '《求是》评论';
      const finalDate = parsed.extractedDate || lk.publishedAt;
      if (!isYear2025OrLater(finalDate, lk.url, finalTitle)) {
        return null;
      }
      if (parsed.paragraphs.length < 2) return null;

      // Strict editorial/commentator byline filter across title + first 800 chars of body
      const bodyHead800 = (parsed.rawBodyHead || parsed.paragraphs.join(' ')).slice(0, 800);
      const signatureHaystack = `${finalTitle} ${bodyHead800}`;
      const bylineMatch = signatureHaystack.match(QIUSHI_STRICT_BYLINE_RE);
      if (!bylineMatch) {
        return null;
      }

      return buildArticleRecord({
        sourceId: 'qiushi',
        title: finalTitle,
        url: lk.url,
        publishedAt: finalDate,
        column: bylineMatch[0],
        author: bylineMatch[0],
        paragraphs: parsed.paragraphs,
        cleanHtml: parsed.cleanHtml,
      });
    } catch {
      return null;
    }
  });

  return {
    articles: dedupArticlesDualKey(
      articles.filter((a): a is OpinionArticle => Boolean(a))
    ).slice(0, MAX_PER_SOURCE_ARTICLES),
    scannedCatalogKeys: succeededCatalogKeys,
    didResetCatalogs,
  };
}

// -----------------------------------------------------------------------------
// Source 2: 浙江宣传 (zjxc) — 第1页最新 + 历史翻页(zjxcPage 2..30)双页并发 + .shtml 正则精确匹配
// -----------------------------------------------------------------------------
function stripZjxcBottomAndTopicNoise(html: string): string {
  let cleaned = html
    .replace(/<(header|nav|footer|aside)\b[^>]*>[\s\S]*?<\/\1>/gi, '\n')
    .replace(
      /<(div|section|ul)\b[^>]*class=["'][^"']*(?:recommend|jingpin|zhuanti|topic|special|hot|footer|bottom|link)[^"']*["'][^>]*>[\s\S]*?<\/\1>/gi,
      '\n'
    );
  const cutoffMatch = cleaned.match(/(?:精品推荐|专题推荐|热点专题|更多专题)/);
  if (cutoffMatch && typeof cutoffMatch.index === 'number' && cutoffMatch.index > 300) {
    cleaned = cleaned.slice(0, cutoffMatch.index);
  }
  return cleaned;
}

function cleanZjxcTitle(raw: string): string {
  return cleanSingleLine(raw)
    .replace(/^浙江宣传\s*[|丨｜:：]\s*/, '')
    .trim();
}

function extractZjxcShtmlLinks(html: string, baseUrl: string): DiscoveredLink[] {
  const found: DiscoveredLink[] = [];
  const seenUrl = new Set<string>();
  const seenTitle = new Set<string>();

  const anchorRe = /<a\b([^>]*)href=["']([^"']+)["']([^>]*)>([\s\S]*?)<\/a>/gi;
  let m: RegExpExecArray | null;
  while ((m = anchorRe.exec(html))) {
    const attrs = `${m[1]} ${m[3]}`;
    const rawHref = m[2];
    const innerText = cleanSingleLine(m[4].replace(/<[^>]+>/g, ''));
    const titleAttrMatch = attrs.match(/\btitle=["']([^"']+)["']/i);
    const attrTitle = titleAttrMatch ? cleanSingleLine(titleAttrMatch[1]) : '';
    const rawTitle = innerText.includes('浙江宣传')
      ? innerText
      : attrTitle.includes('浙江宣传')
      ? attrTitle
      : innerText;

    // Require "浙江宣传" in anchor title to exclude bottom recommendations & special topics
    if (!rawTitle.includes('浙江宣传')) continue;

    let fullUrl = '';
    try {
      const absHref = upgradeToHttpsIfKnownDomain(new URL(rawHref, baseUrl).href);
      const parsedUrl = new URL(absHref);
      if (!/(?:^|\.)zjol\.com\.cn$/i.test(parsedUrl.hostname)) continue;
      if (!/\.shtml$/i.test(parsedUrl.pathname)) continue;
      if (/\/index(?:_\d+)?\.shtml$/i.test(parsedUrl.pathname)) continue;
      if (/\/(?:zhuanti|topic|video|about|contact)\//i.test(parsedUrl.pathname)) continue;
      fullUrl = parsedUrl.href;
    } catch {
      continue;
    }
    if (!isSafeRemoteHttpUrl(fullUrl)) continue;

    const cleanedTitle = cleanZjxcTitle(rawTitle);
    if (cleanedTitle.length < 4 || cleanedTitle.length > 120) continue;

    const startIdx = Math.max(0, m.index - 80);
    const endIdx = Math.min(html.length, m.index + m[0].length + 140);
    const discoveredDate =
      parseDateToYmd(fullUrl) || parseDateToYmd(html.slice(startIdx, endIdx)) || undefined;
    if (!isYear2025OrLater(discoveredDate, fullUrl, cleanedTitle)) continue;

    const uKey = normalizeSourceUrlKey(fullUrl);
    const tKey = normalizeTitleKey(cleanedTitle);
    if (seenUrl.has(uKey) || (tKey && seenTitle.has(tKey))) continue;
    seenUrl.add(uKey);
    if (tKey) seenTitle.add(tKey);
    found.push({ url: fullUrl, title: cleanedTitle, publishedAt: discoveredDate });
  }
  return found;
}

async function scrapeZjxc(
  zjxcPage = 2,
  ts = Date.now(),
  knownUrlKeys?: Set<string>
): Promise<OpinionArticle[]> {
  const histPage = Math.min(30, Math.max(2, Math.floor(zjxcPage)));
  const listUrls = [
    'https://zjnews.zjol.com.cn/zjxc/',
    `https://zjnews.zjol.com.cn/zjxc/index_${histPage - 1}.shtml`,
  ];

  const pageResults = await Promise.allSettled(
    listUrls.map(async (listUrl) => ({
      listUrl,
      html: await nativeFetchText(appendCacheBust(listUrl, ts), {
        referer: 'https://zjnews.zjol.com.cn/zjxc/',
        origin: 'https://zjnews.zjol.com.cn',
        userAgent: DESKTOP_NATIVE_UA,
        timeoutMs: 11000,
      }),
    }))
  );

  const collectedLinks: DiscoveredLink[] = [];
  const seenKeys = new Set<string>();
  const seenTitles = new Set<string>();

  for (const res of pageResults) {
    if (res.status !== 'fulfilled') continue;
    const { listUrl, html } = res.value;
    const columnHtml = stripZjxcBottomAndTopicNoise(html);
    const links = extractZjxcShtmlLinks(columnHtml, listUrl);
    for (const lk of links) {
      const key = normalizeSourceUrlKey(lk.url);
      const tKey = normalizeTitleKey(lk.title);
      if (seenKeys.has(key) || (tKey && seenTitles.has(tKey))) continue;
      seenKeys.add(key);
      if (tKey) seenTitles.add(tKey);
      collectedLinks.push(lk);
    }
  }

  const freshLinks = knownUrlKeys?.size
    ? collectedLinks.filter((lk) => !knownUrlKeys.has(normalizeSourceUrlKey(lk.url)))
    : collectedLinks;

  const picked = freshLinks.slice(0, 45);
  const articles = await mapWithConcurrency(picked, 5, async (lk) => {
    try {
      const html = await nativeFetchText(lk.url, {
        referer: 'https://zjnews.zjol.com.cn/zjxc/',
        origin: 'https://zjnews.zjol.com.cn',
        userAgent: DESKTOP_NATIVE_UA,
        timeoutMs: 11000,
      });
      const parsed = extractDenoisedParagraphs(html, 'zjxc');
      const finalDate = parsed.extractedDate || lk.publishedAt;
      const finalTitle = cleanZjxcTitle(lk.title || parsed.extractedTitle || '浙江宣传评论');
      if (!isYear2025OrLater(finalDate, lk.url, finalTitle)) {
        return null;
      }
      if (parsed.paragraphs.length < 2) return null;
      return buildArticleRecord({
        sourceId: 'zjxc',
        title: finalTitle,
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

  return dedupArticlesDualKey(
    articles.filter((a): a is OpinionArticle => Boolean(a))
  ).slice(0, MAX_PER_SOURCE_ARTICLES);
}

// -----------------------------------------------------------------------------
// Source 3: 《三联生活周刊》 (lifeweek) — r.jina.ai 无头渲染代理列表发现 + 详情接口/Jina 双通道提取
// 1. 并发请求 r.jina.ai/https://www.lifeweek.com.cn/ 与 /column 提取真实文章链接与标题
// 2. 优先筛选包含“卷首语、专栏、评论、声音”的文章
// 3. 详情先调 /api/article/${id}，返回为空时降级请求 r.jina.ai/${articleUrl} 提取干净正文
// -----------------------------------------------------------------------------
interface LifeweekApiCandidate {
  id: string;
  url: string;
  title?: string;
  tagName?: string;
  author?: string;
  summary?: string;
  publishedAt?: string;
  priority?: number;
}

const LIFEWEEK_PRIORITY_COL_RE = /卷首语|专栏|评论|声音/;

function cleanLifeweekCandidateTitle(raw: string): string {
  return cleanSingleLine(
    raw
      .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
      .replace(/^#{1,6}\s*/, '')
      .replace(/^[*•>-]+\s*/, '')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
  )
    .replace(/\s*\|\s*.*$/, '')
    .trim();
}

async function fetchLifeweekArticleDetailViaJina(
  id: string,
  hint?: Partial<LifeweekApiCandidate>
): Promise<OpinionArticle | null> {
  const canonicalUrl = `https://www.lifeweek.com.cn/article/${id}`;
  try {
    const jinaMd = await nativeFetchText(`https://r.jina.ai/${canonicalUrl}`, {
      accept: 'text/plain, text/markdown, */*',
      userAgent: DESKTOP_NATIVE_UA,
      timeoutMs: 22000,
    });
    const extracted = extractDenoisedFromJinaMarkdown(jinaMd, 'lifeweek');
    const finalTitle =
      hint?.title || extracted.extractedTitle || extracted.paragraphs[0]?.slice(0, 48) || '';
    const pubDate = extracted.extractedDate || hint?.publishedAt;
    if (!isYear2026OrLater(pubDate, canonicalUrl, finalTitle)) {
      return null;
    }
    if (extracted.paragraphs.length >= 2 && finalTitle) {
      return buildArticleRecord({
        id: `lw-${id}`,
        sourceId: 'lifeweek',
        title: finalTitle,
        url: canonicalUrl,
        publishedAt: pubDate,
        column: hint?.tagName || '卷首语 · 专栏',
        author: extracted.extractedAuthor || hint?.author || '三联生活周刊',
        summary: hint?.summary,
        paragraphs: extracted.paragraphs,
        cleanHtml: extracted.cleanHtml,
      });
    }
  } catch {}
  return null;
}

/**
 * Local fallback ONLY when Cloud JSON has no/insufficient lifeweek articles:
 * queries `https://r.jina.ai/https://www.lifeweek.com.cn/column` without touching `lifeweek.com.cn` directly.
 */
export async function scrapeLifeweekJinaFallback(
  knownUrlKeys?: Set<string>
): Promise<OpinionArticle[]> {
  let rawText = '';
  try {
    rawText = await nativeFetchText('https://r.jina.ai/https://www.lifeweek.com.cn/column', {
      accept: 'text/plain, text/markdown, */*',
      userAgent: DESKTOP_NATIVE_UA,
      timeoutMs: 22000,
    });
  } catch {
    return [];
  }
  if (!rawText) return [];

  const candMap = new Map<string, LifeweekApiCandidate>();

  const upsertCand = (
    id: string,
    url: string,
    title: string,
    contextSnippet: string
  ) => {
    const cleanTitle = cleanLifeweekCandidateTitle(title);
    const hasPriority = LIFEWEEK_PRIORITY_COL_RE.test(`${cleanTitle} ${contextSnippet}`);
    const dateHint = parseDateToYmd(contextSnippet) || undefined;
    if (!isYear2026OrLater(dateHint, url, cleanTitle || contextSnippet)) return;

    const prev = candMap.get(id);
    const priority = hasPriority ? 3 : 1;
    if (!prev) {
      candMap.set(id, {
        id,
        url: `https://www.lifeweek.com.cn/article/${id}`,
        ...(cleanTitle.length >= 4 && cleanTitle.length <= 120 ? { title: cleanTitle } : {}),
        ...(dateHint ? { publishedAt: dateHint } : {}),
        ...(hasPriority ? { tagName: contextSnippet.match(LIFEWEEK_PRIORITY_COL_RE)?.[0] } : {}),
        priority,
      });
    } else {
      if ((!prev.title || prev.title.length < 6) && cleanTitle.length >= 6 && cleanTitle.length <= 120) {
        prev.title = cleanTitle;
      }
      if ((priority || 1) > (prev.priority || 1)) {
        prev.priority = priority;
        prev.tagName = contextSnippet.match(LIFEWEEK_PRIORITY_COL_RE)?.[0] || prev.tagName;
      }
      if (!prev.publishedAt && dateHint) {
        prev.publishedAt = dateHint;
      }
    }
  };

  const mdLinkRe =
    /\[([^\]]{2,260})\]\((https?:\/\/(?:www\.)?lifeweek\.com\.cn\/article\/(\d+)(?:[^)\s]*))\)/gi;
  let mm: RegExpExecArray | null;
  while ((mm = mdLinkRe.exec(rawText))) {
    const idx = mm.index;
    const snippet = rawText.slice(Math.max(0, idx - 120), Math.min(rawText.length, idx + mm[0].length + 120));
    upsertCand(mm[3], mm[2], mm[1], snippet);
  }

  const urlRe = /https?:\/\/www\.lifeweek\.com\.cn\/article\/(\d+)/gi;
  let um: RegExpExecArray | null;
  while ((um = urlRe.exec(rawText))) {
    const idx = um.index;
    const snippet = rawText.slice(Math.max(0, idx - 140), Math.min(rawText.length, idx + 140));
    upsertCand(um[1], um[0], '', snippet);
  }

  const candidates = Array.from(candMap.values()).sort(
    (a, b) => (b.priority || 1) - (a.priority || 1)
  );
  const freshCandidates = knownUrlKeys?.size
    ? candidates.filter((c) => !knownUrlKeys.has(normalizeSourceUrlKey(c.url)))
    : candidates;

  const picked = freshCandidates.slice(0, 12);
  const results = await mapWithConcurrency(picked, 4, (cand) =>
    fetchLifeweekArticleDetailViaJina(cand.id, cand)
  );

  return dedupArticlesDualKey(
    results.filter((a): a is OpinionArticle => Boolean(a))
  ).slice(0, MAX_PER_SOURCE_ARTICLES);
}

// -----------------------------------------------------------------------------
// Source 4: 《瞭望》 (liaowang) — 全量抓取 (主站 + 评论二级页 + 新华网滚动 JSON 接口 pgnum 翻页，最多 25 篇)
// -----------------------------------------------------------------------------
function parseXinhuaRollingJson(rawText: string): DiscoveredLink[] {
  if (!rawText) return [];
  const trimmed = rawText.trim();
  const jsonText = trimmed.startsWith('{')
    ? trimmed
    : trimmed.replace(/^[^(]+\(/, '').replace(/\);?\s*$/, '');
  if (!jsonText.startsWith('{')) return [];

  try {
    const parsed = JSON.parse(jsonText) as {
      data?: { list?: Array<Record<string, unknown>> };
      list?: Array<Record<string, unknown>>;
    };
    const rows = parsed?.data?.list || parsed?.list || [];
    if (!Array.isArray(rows)) return [];

    const out: DiscoveredLink[] = [];
    for (const r of rows) {
      const linkUrl = cleanSingleLine(String(r.LinkUrl || r.linkUrl || r.url || ''));
      const title = cleanSingleLine(String(r.Title || r.title || ''))
        .replace(/^(?:【?瞭望评】?|新华时评[:：]?|新华网评[:：]?)\s*/, '')
        .trim();
      if (!linkUrl || !title || !isSafeRemoteHttpUrl(linkUrl)) continue;
      const pubDate =
        parseDateToYmd(String(r.PubTime || r.pubTime || r.publishTime || '')) || undefined;
      if (!isYear2026OrLater(pubDate, linkUrl, title)) continue;
      out.push({
        url: upgradeToHttpsIfKnownDomain(linkUrl),
        title,
        publishedAt: pubDate,
        author: cleanSingleLine(String(r.Author || r.SourceName || '')) || undefined,
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function scrapeLiaowang(page = 1, ts = Date.now()): Promise<OpinionArticle[]> {
  const htmlEntries = [
    'https://lw.news.cn/',
    'https://lw.news.cn/lwp.htm',
    'https://lw.xinhuanet.com/',
    'https://www.news.cn/comments/index.html',
  ];

  // Xinhua / Liaowang rolling news JSON endpoints supporting `pgnum` pagination (primary nid=11215499)
  const rollingJsonApis = [
    `https://qc.wa.news.cn/nodeart/list?nid=11215499&pgnum=${page}&cnt=20&_t=${ts}`,
    `http://qc.wa.news.cn/nodeart/list?nid=11215499&pgnum=${page}&cnt=20&_t=${ts}`,
    `https://qc.wa.news.cn/nodeart/list?nid=11147664&pgnum=${page}&cnt=20&tp=1&orderby=1&_t=${ts}`,
  ];

  const [htmlSettled, apiSettled] = await Promise.all([
    Promise.allSettled(
      htmlEntries.map((listUrl) =>
        nativeFetchText(appendCacheBust(listUrl, ts), {
          referer: 'https://lw.news.cn/',
          origin: 'https://lw.news.cn',
          userAgent: DESKTOP_NATIVE_UA,
          timeoutMs: 11000,
        }).then((html) => ({ listUrl, html }))
      )
    ),
    Promise.allSettled(
      rollingJsonApis.map((apiUrl) =>
        nativeFetchText(apiUrl, {
          referer: 'https://lw.news.cn/',
          origin: 'https://lw.news.cn',
          accept: 'application/json,text/javascript,*/*',
          userAgent: DESKTOP_NATIVE_UA,
          timeoutMs: 10000,
        })
      )
    ),
  ]);

  const collectedLinks: DiscoveredLink[] = [];
  const seenUrl = new Set<string>();
  const seenTitle = new Set<string>();
  const dynamicNids = new Set<string>();

  const pushLink = (lk: DiscoveredLink) => {
    const uKey = normalizeSourceUrlKey(lk.url);
    const tKey = normalizeTitleKey(lk.title);
    if (seenUrl.has(uKey) || (tKey && seenTitle.has(tKey))) return;
    seenUrl.add(uKey);
    if (tKey) seenTitle.add(tKey);
    collectedLinks.push(lk);
  };

  for (const res of apiSettled) {
    if (res.status !== 'fulfilled') continue;
    parseXinhuaRollingJson(res.value).forEach(pushLink);
  }

  for (const res of htmlSettled) {
    if (res.status !== 'fulfilled') continue;
    const { listUrl, html } = res.value;
    for (const nm of html.matchAll(/nid[=:]["']?(\d{6,10})/gi)) {
      if (nm[1] && nm[1] !== '11215499') dynamicNids.add(nm[1]);
    }
    const links = extractAnchorLinks(html, listUrl, {
      matchRe:
        /lw\.(?:news\.cn|xinhuanet\.com).*\.htm|news\.cn\/(?:comments\/|politics\/)?2026\d{4}\/.*\/c\.html?|news\.cn\/\d{8}\/.*\/c\.html|瞭望评|新华时评/i,
      excludeRe: /\/202[0-5]|index\.html?|lwp\.htm|about|video|photo/i,
      preferRe: /lw\.news\.cn|瞭望评|时评|评论/i,
    });
    links.forEach(pushLink);
  }

  // Also paginate dynamically discovered nid=XXXX endpoints on lw.news.cn
  for (const nid of Array.from(dynamicNids).slice(0, 2)) {
    if (collectedLinks.length >= MAX_PER_SOURCE_ARTICLES) break;
    try {
      const raw = await nativeFetchText(
        `https://qc.wa.news.cn/nodeart/list?nid=${nid}&pgnum=${page}&cnt=20&_t=${ts}`,
        {
          referer: 'https://lw.news.cn/',
          accept: 'application/json,text/javascript,*/*',
          userAgent: DESKTOP_NATIVE_UA,
          timeoutMs: 9000,
        }
      );
      parseXinhuaRollingJson(raw).forEach(pushLink);
    } catch {}
  }

  const picked = collectedLinks.slice(0, MAX_PER_SOURCE_ARTICLES);
  const articles = await mapWithConcurrency(picked, 5, async (lk) => {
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
      const isLw = /lw\.(?:news\.cn|xinhuanet\.com)|瞭望/.test(lk.url + lk.title);
      return buildArticleRecord({
        sourceId: 'liaowang',
        title: lk.title || parsed.extractedTitle || '《瞭望》评论',
        url: lk.url,
        publishedAt: finalDate,
        column: isLw ? '瞭望评' : '新华社评论',
        author: parsed.extractedAuthor || lk.author || '瞭望周刊社',
        paragraphs: parsed.paragraphs,
        cleanHtml: parsed.cleanHtml,
      });
    } catch {
      return null;
    }
  });

  return dedupArticlesDualKey(
    articles.filter((a): a is OpinionArticle => Boolean(a))
  ).slice(0, MAX_PER_SOURCE_ARTICLES);
}

// -----------------------------------------------------------------------------
// Source 5: 《第一财经》 (yicai) — 4通道双页并发拉取 + 严格限定“商业评论 / 评论”板块 (宁缺毋滥)
// 通道 A: https://www.yicai.com/comment/
// 通道 B: https://www.yicai.com/api/ajax/getlistbycid?cid=102&type=1&page=${p}&pagesize=25
// 通道 C: https://www.yicai.com/api/ajax/getlatest?page=${p}&pagesize=40
// 通道 D: https://dt.yicai.com/api/getNewsList?page=${p}&pagesize=30
// -----------------------------------------------------------------------------
interface YicaiRowCandidate {
  id: string;
  title: string;
  notes?: string;
  author?: string;
  channelName?: string;
  publishedAt?: string;
  url: string;
  fromCommentChannelPage?: boolean;
  fromCid102?: boolean;
}

const YICAI_CHANNEL_EXACT_RE = /^(?:商业评论|评论)$/;
const YICAI_NON_COMMENT_CHANNEL_RE = /^(?:快讯|滚动|股市|公司|宏观|金融|科创|财经|消费|汽车|地产|全球|视频|直播)$/;
const YICAI_COMMENT_TEXT_RE = /(?:商业评论|一财社论|编者按|评论员)/;

function isYicaiStrictCommentMeta(channelName?: string, text?: string): boolean {
  const ch = cleanSingleLine(channelName || '');
  if (ch && YICAI_CHANNEL_EXACT_RE.test(ch)) return true;
  if (ch && YICAI_NON_COMMENT_CHANNEL_RE.test(ch)) return false;
  if (text && YICAI_COMMENT_TEXT_RE.test(text)) return true;
  return false;
}

function normalizeYicaiRows(
  rawData: unknown,
  defaultOrigin = 'https://www.yicai.com'
): YicaiRowCandidate[] {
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
      : `${defaultOrigin}${rawUrl.startsWith('/') ? rawUrl : `/news/${id}.html`}`;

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

    if (!isYear2025OrLater(pubDate, fullUrl, title)) continue;

    out.push({
      id,
      title,
      notes: cleanSingleLine(String(r.newsnotes ?? r.NewsNotes ?? r.desc ?? '')),
      author: cleanSingleLine(String(r.creatername ?? r.Author ?? r.author ?? '')),
      channelName: cleanSingleLine(
        String(
          r.ChannelName ??
            r.channelname ??
            r.channelName ??
            r.ColumnName ??
            r.columnname ??
            r.columnName ??
            ''
        )
      ),
      publishedAt: pubDate,
      url: fullUrl,
    });
  }
  return out;
}

function stripYicaiNavNoise(html: string): string {
  return html
    .replace(/<(header|nav|footer|aside)\b[^>]*>[\s\S]*?<\/\1>/gi, '\n')
    .replace(/<(div|section|ul)\b[^>]*class=["'][^"']*(?:hot|rank|top-list|sidebar|m-hot|right)[^"']*["'][^>]*>[\s\S]*?<\/\1>/gi, '\n');
}

async function scrapeYicai(
  yicaiPage = 2,
  ts = Date.now(),
  knownUrlKeys?: Set<string>
): Promise<OpinionArticle[]> {
  const allRows: YicaiRowCandidate[] = [];
  const seenUrl = new Set<string>();
  const seenTitle = new Set<string>();

  const pushRow = (row: YicaiRowCandidate) => {
    const uKey = normalizeSourceUrlKey(row.url);
    const tKey = normalizeTitleKey(row.title);
    if (seenUrl.has(uKey) || (tKey && seenTitle.has(tKey))) return;
    seenUrl.add(uKey);
    if (tKey) seenTitle.add(tKey);
    allRows.push(row);
  };

  // Pull page=1 (latest) + page=${yicaiPage} (historical pagination) concurrently
  const histPage = Math.max(2, Math.floor(yicaiPage));
  const pagePair = [1, histPage];

  const commentHtmlUrl = appendCacheBust('https://www.yicai.com/comment/', ts);
  const cid102Urls = pagePair.map(
    (p) => `https://www.yicai.com/api/ajax/getlistbycid?cid=102&type=1&page=${p}&pagesize=25&_t=${ts}`
  );
  const latestUrls = pagePair.map(
    (p) => `https://www.yicai.com/api/ajax/getlatest?page=${p}&pagesize=40&_t=${ts}`
  );
  const dtUrls = pagePair.map(
    (p) => `https://dt.yicai.com/api/getNewsList?page=${p}&pagesize=30&_t=${ts}`
  );

  const [commentHtmlSettled, cid102Settled, latestSettled, dtSettled] = await Promise.all([
    nativeFetchText(commentHtmlUrl, {
      referer: 'https://www.yicai.com/',
      origin: 'https://www.yicai.com',
      userAgent: DESKTOP_NATIVE_UA,
      timeoutMs: 11000,
    }).then(
      (v) => ({ ok: true as const, value: v }),
      () => ({ ok: false as const, value: '' })
    ),
    Promise.allSettled(
      cid102Urls.map((u) =>
        nativeFetchText(u, {
          referer: 'https://www.yicai.com/comment/',
          origin: 'https://www.yicai.com',
          accept: 'application/json,text/plain,*/*',
          userAgent: DESKTOP_NATIVE_UA,
          timeoutMs: 11000,
        })
      )
    ),
    Promise.allSettled(
      latestUrls.map((u) =>
        nativeFetchText(u, {
          referer: 'https://www.yicai.com/',
          origin: 'https://www.yicai.com',
          accept: 'application/json,text/plain,*/*',
          userAgent: DESKTOP_NATIVE_UA,
          timeoutMs: 11000,
        })
      )
    ),
    Promise.allSettled(
      dtUrls.map((u) =>
        nativeFetchText(u, {
          referer: 'https://www.yicai.com/comment/',
          origin: 'https://www.yicai.com',
          accept: 'application/json,text/plain,*/*',
          userAgent: DESKTOP_NATIVE_UA,
          timeoutMs: 10000,
        })
      )
    ),
  ]);

  if (commentHtmlSettled.ok && commentHtmlSettled.value) {
    const cleanedListHtml = stripYicaiNavNoise(commentHtmlSettled.value);
    const links = extractAnchorLinks(cleanedListHtml, 'https://www.yicai.com/comment/', {
      matchRe: /\/news\/\d+\.html/i,
      excludeRe: /\/202[0-5]/i,
      preferRe: /商业评论|一财社论|编者按|评论员|评论/i,
    });
    links.forEach((lk) => {
      const mId = lk.url.match(/\/news\/(\d+)\.html/i);
      pushRow({
        id: mId?.[1] || stableArticleId('yicai', lk.url),
        title: lk.title,
        publishedAt: lk.publishedAt,
        url: lk.url,
        fromCommentChannelPage: true,
      });
    });
  }

  for (const res of cid102Settled) {
    if (res.status !== 'fulfilled' || !res.value) continue;
    const text = res.value.trim();
    if (!text.startsWith('{') && !text.startsWith('[')) continue;
    try {
      const rows = normalizeYicaiRows(JSON.parse(text), 'https://www.yicai.com');
      rows
        .filter((r) => !YICAI_NON_COMMENT_CHANNEL_RE.test(cleanSingleLine(r.channelName || '')))
        .forEach((r) => pushRow({ ...r, fromCid102: true }));
    } catch {}
  }

  for (const res of latestSettled) {
    if (res.status !== 'fulfilled' || !res.value) continue;
    const text = res.value.trim();
    if (!text.startsWith('{') && !text.startsWith('[')) continue;
    try {
      const rows = normalizeYicaiRows(JSON.parse(text), 'https://www.yicai.com');
      rows
        .filter((r) => isYicaiStrictCommentMeta(r.channelName, `${r.title} ${r.notes || ''}`))
        .forEach(pushRow);
    } catch {}
  }

  for (const res of dtSettled) {
    if (res.status !== 'fulfilled' || !res.value) continue;
    const text = res.value.trim();
    if (!text.startsWith('{') && !text.startsWith('[')) continue;
    try {
      const rows = normalizeYicaiRows(JSON.parse(text), 'https://dt.yicai.com');
      rows
        .filter((r) => isYicaiStrictCommentMeta(r.channelName, `${r.title} ${r.notes || ''}`))
        .forEach(pushRow);
    } catch {}
  }

  if (allRows.length === 0) {
    return [];
  }

  const freshRows = knownUrlKeys?.size
    ? allRows.filter((r) => !knownUrlKeys.has(normalizeSourceUrlKey(r.url)))
    : allRows;

  // Fetch complete bodies for up to 24 fresh commentary articles across page 1 + yicaiPage
  const picked = freshRows.slice(0, 24);
  const articles = await mapWithConcurrency(picked, 5, async (row) => {
    try {
      const html = await nativeFetchText(row.url, {
        referer: 'https://www.yicai.com/comment/',
        origin: 'https://www.yicai.com',
        userAgent: DESKTOP_NATIVE_UA,
        timeoutMs: 11000,
      });
      const parsed = extractDenoisedParagraphs(html, 'yicai');
      const finalTitle = row.title || parsed.extractedTitle || '第一财经评论';
      const finalDate = parsed.extractedDate || row.publishedAt;
      if (!isYear2025OrLater(finalDate, row.url, finalTitle)) {
        return null;
      }
      if (parsed.paragraphs.length < 2) return null;

      // Strict commentary check across ChannelName/channelname, page breadcrumb, title, notes, and body opening
      const bodyStart = (parsed.rawBodyHead || parsed.paragraphs.slice(0, 3).join(' ')).slice(0, 600);
      const leafCrumb = (parsed.channelHint || '').replace(/^.*>\s*/, '').trim();
      if (leafCrumb && YICAI_NON_COMMENT_CHANNEL_RE.test(leafCrumb)) {
        return null;
      }
      const passedStrictCheck =
        isYicaiStrictCommentMeta(row.channelName, `${finalTitle} ${row.notes || ''} ${bodyStart}`) ||
        Boolean(leafCrumb && YICAI_CHANNEL_EXACT_RE.test(leafCrumb)) ||
        (parsed.channelHint ? /商业评论|一财评论|评论频道/.test(parsed.channelHint) : false) ||
        Boolean(row.fromCid102 && !leafCrumb);

      if (!passedStrictCheck) {
        return null;
      }

      return buildArticleRecord({
        id: `yc-${row.id}`,
        sourceId: 'yicai',
        title: finalTitle,
        url: row.url,
        publishedAt: finalDate,
        column:
          row.channelName && YICAI_CHANNEL_EXACT_RE.test(row.channelName)
            ? row.channelName
            : '商业评论 · 评论',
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
  ).slice(0, MAX_PER_SOURCE_ARTICLES);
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
  qiushiCatalogMeta?: {
    scannedCatalogKeys: string[];
    didResetCatalogs: boolean;
  };
}

export interface ScrapeAllOpinionsOptions {
  page?: number;
  sourcePages?: Partial<Record<OpinionSourceId, number>>;
  zjxcPage?: number;
  yicaiPage?: number;
  scannedQiushiCatalogs?: string[];
  knownUrlKeys?: Set<string>;
  timestamp?: number;
  includeLifeweekJinaFallback?: boolean;
}

/**
 * Concurrently scrapes the 4 domestic outlets (`qiushi`, `zjxc`, `liaowang`, `yicai`) directly
 * on-device via `nativeFetchText`, WITHOUT directly hitting `zaobao.com` or `lifeweek.com.cn`.
 * Optionally runs `r.jina.ai/https://www.lifeweek.com.cn/column` only when Cloud JSON lacks `lifeweek`.
 */
export async function scrapeAllOpinionsConcurrent(
  options: ScrapeAllOpinionsOptions = {}
): Promise<NativeScrapeAllResult> {
  const defaultPage = Math.max(1, options.page ?? 1);
  const getPage = (id: OpinionSourceId) => Math.max(1, options.sourcePages?.[id] ?? defaultPage);
  const zjxcPage = Math.min(30, Math.max(2, options.zjxcPage ?? 2));
  const yicaiPage = Math.max(2, options.yicaiPage ?? 2);
  const scannedQiushiCatalogs = options.scannedQiushiCatalogs || [];
  const knownUrlKeys = options.knownUrlKeys;
  const ts = options.timestamp ?? Date.now();

  let qiushiCatalogMeta: NativeScrapeAllResult['qiushiCatalogMeta'];

  const jobs: Array<{ id: OpinionSourceId; run: () => Promise<OpinionArticle[]> }> = [
    {
      id: 'qiushi',
      run: async () => {
        const res = await scrapeQiushi(scannedQiushiCatalogs, ts, knownUrlKeys);
        qiushiCatalogMeta = {
          scannedCatalogKeys: res.scannedCatalogKeys,
          didResetCatalogs: res.didResetCatalogs,
        };
        return res.articles;
      },
    },
    { id: 'zjxc', run: () => scrapeZjxc(zjxcPage, ts, knownUrlKeys) },
    { id: 'liaowang', run: () => scrapeLiaowang(getPage('liaowang'), ts) },
    { id: 'yicai', run: () => scrapeYicai(yicaiPage, ts, knownUrlKeys) },
    ...(options.includeLifeweekJinaFallback
      ? [{ id: 'lifeweek' as OpinionSourceId, run: () => scrapeLifeweekJinaFallback(knownUrlKeys) }]
      : []),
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
    ...(qiushiCatalogMeta ? { qiushiCatalogMeta } : {}),
  };
}

/**
 * Dynamically fetches & denoises a single domestic article's full text on card click.
 * Never directly hits `zaobao.com` or `lifeweek.com.cn` (uses `r.jina.ai` only for lifeweek fallback).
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

  if (article.sourceId === 'zaobao') {
    return null;
  }

  if (article.sourceId === 'lifeweek') {
    const idMatch = article.sourceUrl.match(/\/article\/(\d+)/i);
    if (idMatch?.[1]) {
      const detail = await fetchLifeweekArticleDetailViaJina(idMatch[1], {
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
    return null;
  }

  const refererMap: Record<'qiushi' | 'zjxc' | 'liaowang' | 'yicai', string> = {
    qiushi: 'https://www.qstheory.cn/',
    zjxc: 'https://zjnews.zjol.com.cn/zjxc/',
    liaowang: 'https://lw.news.cn/',
    yicai: 'https://www.yicai.com/',
  };

  try {
    const html = await nativeFetchText(article.sourceUrl, {
      referer: refererMap[article.sourceId],
      origin: new URL(refererMap[article.sourceId]).origin,
      userAgent: DESKTOP_NATIVE_UA,
      timeoutMs: 12000,
    });
    const parsed = extractDenoisedParagraphs(html, article.sourceId);
    if (parsed.paragraphs.length >= 2) {
      return {
        paragraphs: parsed.paragraphs,
        cleanHtml: parsed.cleanHtml,
        ...(parsed.extractedDate && isYear2025OrLater(parsed.extractedDate)
          ? { publishedAt: parsed.extractedDate }
          : {}),
        ...(parsed.extractedAuthor ? { author: parsed.extractedAuthor } : {}),
      };
    }
  } catch {}

  return null;
}
