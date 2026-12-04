import fs from 'node:fs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15';
const HEAD_NOISE = /^(来源|作者|原标题|发表于|发布时间|责编|编辑|校对|排版|图源|图片来源|新华社发|视觉中国|Title:|URL Source:|Published Time:|Markdown Content:)[:：]?/i;
const TAIL_STOP = /(责任编辑|【纠错】|【责任编辑|此内容为第一财经原创|第一财经广告合作|新报业媒体有限公司版权所有|新报业媒体|MDDI\s*\(P\)|早报俱乐部|订阅热线|成为早报订户|延伸阅读|版权声明|报社热线|新闻热线|读者热线|相关报道|热门文章|相关推荐|相关阅读|阅读下一篇|上一篇[:：]|下一篇[:：]|未经授权.*禁止转载|扫一扫.*关注|提醒：新加坡网络业者|在中国的用户请游览)/i;
const ZAOBAO_TAIL_STOP = /^(?:延伸阅读|相关阅读|相关新闻|热门|早报俱乐部|订阅热线|新报业媒体|MDDI\s*\(P\)|提醒：新加坡网络业者|在中国的用户请游览)[:：]?/i;
const ZAOBAO_TRAILING_TAG = /^(?:社论|早报社论|言论|标签[:：]?\s*社论|栏目[:：]?\s*社论)$/i;
const MIN_TARGET_YEAR = 2026;
const MAX_PER_SOURCE_ARTICLES = 300;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function normalizeUrlKey(rawUrl) {
  if (!rawUrl) return '';
  try {
    const u = new URL(rawUrl.trim());
    const host = u.hostname.toLowerCase().replace(/^www\./, '').replace(/zaobao\.com\.sg$/, 'zaobao.com');
    const path = u.pathname.replace(/\/+$/, '') || '/';
    return `${host}${path}`;
  } catch {
    return String(rawUrl).trim().toLowerCase();
  }
}

function normalizeTitleKey(rawTitle) {
  return String(rawTitle || '')
    .replace(/^(?:早报社论|社论|【?瞭望评】?|一财社论|编者按|浙江宣传)[:：\s]*/i, '')
    .replace(/[\s\-—:：·,，.。!！?？“”"‘’'《》()（）[\]【】、/]+/g, '')
    .trim()
    .toLowerCase();
}

function isYear2026OrLater(publishedAt, url, title) {
  const combined = `${publishedAt || ''} ${url || ''} ${title || ''}`;
  if (/(?:^|[^\d])(2020|2021|2022|2023|2024|2025)(?:[-_/年第.]|$)/.test(combined)) {
    return false;
  }
  if (publishedAt && /^\d{4}/.test(publishedAt) && Number(publishedAt.slice(0, 4)) < MIN_TARGET_YEAR) {
    return false;
  }
  return true;
}

function extractPublishedDate(url, rawText = '') {
  const match = `${url || ''} ${rawText.slice(0, 2000)}`.match(/(20\d{2})[-/年.](\d{1,2})[-/月.](\d{1,2})/);
  if (match) {
    return `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}`;
  }
  const compact = String(url || '').match(/(?:^|[^\d])(20\d{2})(\d{2})(\d{2})(?:[^\d]|$)/);
  if (compact) {
    return `${compact[1]}-${compact[2]}-${compact[3]}`;
  }
  return new Date().toISOString().slice(0, 10);
}

async function fetchDirect(url, referer, userAgent = UA) {
  const headers = {
    'User-Agent': userAgent,
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,application/json,*/*;q=0.8',
    'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
  };
  if (referer) {
    headers.Referer = referer;
    try {
      headers.Origin = new URL(referer).origin;
    } catch {}
  }
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(12000) });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const buf = Buffer.from(await res.arrayBuffer());
  const head = buf.subarray(0, 2048).toString('ascii');
  const ct = res.headers.get('content-type') || '';
  const m = (ct + ' ' + head).match(/charset=["']?([a-z0-9_-]+)/i);
  return new TextDecoder(m && /gb/i.test(m[1]) ? 'gb18030' : 'utf-8').decode(buf);
}

async function fetchViaReader(url) {
  await sleep(1200);
  const res = await fetch('https://r.jina.ai/' + url, {
    headers: { 'User-Agent': UA, 'X-Return-Format': 'markdown' },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error('Reader HTTP ' + res.status);
  return await res.text();
}

function cleanTextToParagraphs(raw, isMarkdown = false, sourceId = '') {
  let text = String(raw || '');
  if (!isMarkdown) {
    text = text
      .replace(/<(script|style|nav|header|footer|aside|noscript|iframe|svg|figure|figcaption)\b[^>]*>[\s\S]*?<\/\1>/gi, '\n')
      .replace(/<(div|section|ul|ol|p)\b[^>]*class=["'][^"']*(?:related-articles|article-related|recommend|hot-articles|article-footer|subscribe-banner|paywall-banner|membership-banner|social-share|article-share|article-tags|more-articles)[^"']*["'][^>]*>[\s\S]*?<\/\1>/gi, '\n');

    if (sourceId === 'zaobao') {
      text = text.replace(/<p\b[^>]*>([\s\S]*?)<\/p>/gi, (full, inner) => {
        const plain = inner.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
        if (ZAOBAO_TRAILING_TAG.test(plain)) return '\n';
        if (ZAOBAO_TAIL_STOP.test(plain)) return '\n__HARD_TAIL_STOP__\n';
        const anchorMatches = [...inner.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)];
        if (anchorMatches.length === 1 && plain.length > 0) {
          const aPlain = anchorMatches[0][1].replace(/<[^>]+>/g, '').replace(/\s+/g, '');
          const pPlain = plain.replace(/\s+/g, '');
          if (pPlain.length > 0 && aPlain.length / pPlain.length >= 0.8) {
            return '\n__HARD_TAIL_STOP__\n';
          }
        }
        return full;
      });
    }

    text = text
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|h1|h2|h3|h4|blockquote|li|tr|section|article)>/gi, '\n')
      .replace(/<(p|div|li)\b[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, '');
  }
  const lines = text
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .split(/\r?\n/);

  const paragraphs = [];
  const seen = new Set();
  for (const line of lines) {
    if (line.trim() === '__HARD_TAIL_STOP__') break;
    const t = line.replace(/^[#>*\-\s]+/, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/\s+/g, ' ').trim();
    if (!t) continue;
    if (sourceId === 'zaobao' && ZAOBAO_TAIL_STOP.test(t)) break;
    if (TAIL_STOP.test(t)) break;
    if (sourceId === 'zaobao' && ZAOBAO_TRAILING_TAG.test(t)) continue;
    if (paragraphs.length < 3 && t.length < 45 && HEAD_NOISE.test(t)) continue;
    if (t.length >= 10 && !seen.has(t)) {
      seen.add(t);
      paragraphs.push(t);
    }
  }
  return paragraphs;
}

function extractLinks(content, baseUrl, matchRe, excludeRe) {
  const found = [];
  const seenUrl = new Set();
  const seenTitle = new Set();
  const push = (href, rawTitle) => {
    let fullUrl = '';
    try { fullUrl = new URL(href, baseUrl).href; } catch {}
    const title = String(rawTitle || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').replace(/^(?:【?瞭望评】?|社论[:：]|早报社论[:：]?)\s*/, '').trim();
    if (!fullUrl || (excludeRe && excludeRe.test(fullUrl)) || !matchRe.test(fullUrl + ' ' + title)) return;
    if (!isYear2026OrLater(undefined, fullUrl, title)) return;
    const uKey = normalizeUrlKey(fullUrl);
    const tKey = normalizeTitleKey(title);
    if (title.length < 7 || title.length > 110 || seenUrl.has(uKey) || (tKey && seenTitle.has(tKey))) return;
    seenUrl.add(uKey);
    if (tKey) seenTitle.add(tKey);
    found.push({ url: fullUrl, title });
  };

  let m;
  const htmlRe = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  while ((m = htmlRe.exec(content))) push(m[1], m[2]);

  const mdRe = /\[([^\]]{8,110})\]\((https?:\/\/[^\s)]+)\)/g;
  while ((m = mdRe.exec(content))) push(m[2], m[1]);

  return found;
}

async function fetchDetailParagraphs(url, referer, sourceId = '') {
  try {
    const html = await fetchDirect(url, referer);
    const ps = cleanTextToParagraphs(html, false, sourceId);
    if (ps.length >= 3) return { paragraphs: ps, mode: 'direct', raw: html };
  } catch {}
  const md = await fetchViaReader(url);
  return { paragraphs: cleanTextToParagraphs(md, true, sourceId), mode: 'reader', raw: md };
}

async function scanSource(listUrl, sourceId, sourceName, column, author, matchRe, excludeRe, referer, maxItems = MAX_PER_SOURCE_ARTICLES) {
  const entryUrls = Array.isArray(listUrl) ? listUrl : [listUrl];
  const links = [];
  const seenUrl = new Set();
  const seenTitle = new Set();
  let listMode = 'direct';

  for (const url of entryUrls) {
    let found = [];
    try {
      const html = await fetchDirect(url, referer);
      found = extractLinks(html, url, matchRe, excludeRe);
    } catch {}
    if (found.length === 0) {
      try {
        const md = await fetchViaReader(url);
        found = extractLinks(md, url, matchRe, excludeRe);
        listMode = 'reader';
      } catch {}
    }
    for (const lk of found) {
      const uKey = normalizeUrlKey(lk.url);
      const tKey = normalizeTitleKey(lk.title);
      if (seenUrl.has(uKey) || (tKey && seenTitle.has(tKey))) continue;
      seenUrl.add(uKey);
      if (tKey) seenTitle.add(tKey);
      links.push(lk);
    }
  }

  const items = [];
  for (const lk of links.slice(0, maxItems + 4)) {
    try {
      const { paragraphs, raw } = await fetchDetailParagraphs(lk.url, referer || entryUrls[0], sourceId);
      const publishedAt = extractPublishedDate(lk.url, raw);
      if (!isYear2026OrLater(publishedAt, lk.url, lk.title)) continue;
      if (paragraphs.length >= 2) {
        items.push({
          id: sourceId + '-' + items.length + '-' + Date.now(),
          sourceId,
          sourceName,
          column,
          author,
          title: lk.title,
          publishedAt,
          issueLabel: publishedAt + ' ' + column,
          summary: paragraphs.join(' ').slice(0, 120),
          paragraphs,
          cleanHtml: paragraphs.map((p) => '<p>' + escapeHtml(p) + '</p>').join(''),
          sourceUrl: lk.url,
        });
        if (items.length >= maxItems) break;
      }
    } catch {}
  }
  return { items, listMode, linkCount: links.length };
}

const QIUSHI_STRICT_BYLINE_RE = /(?:《求是》杂志编辑部|《求是》杂志评论员|本刊编辑部|本刊评论员)/;

function stripHtmlForBodyHead(rawHtml) {
  return String(rawHtml || '')
    .replace(/<(script|style|nav|header|footer|aside|noscript|iframe|svg)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function fetchQiushi() {
  const ts = Date.now();
  const catalogUrls = [];
  const entries = [
    `https://www.qstheory.cn/?_t=${ts}`,
    `https://www.qstheory.cn/dukan/qs/qs.htm?_t=${ts}`,
    `https://www.qstheory.cn/dukan/qs/index.htm?_t=${ts}`,
  ];

  const collectedLinks = [];
  const seenUrl = new Set();
  const seenTitle = new Set();

  for (const entryUrl of entries) {
    try {
      const html = await fetchDirect(entryUrl, 'https://www.qstheory.cn/');
      for (const m of html.matchAll(/href=["']([^"']*dukan\/qs\/\d{4}-\d{2}\/\d{2}\/c_\d+\.htm)["']/gi)) {
        try {
          const abs = new URL(m[1], entryUrl).href;
          if (isYear2026OrLater(undefined, abs) && !catalogUrls.includes(abs)) {
            catalogUrls.push(abs);
          }
        } catch {}
      }
      for (const lk of extractLinks(html, entryUrl, /dukan|yaowen|c_\d+\.htm|\/c\.html|\d{4}[-/]\d{2}.*\.htm/i, /\/202[0-5]|index\.htm|qs\.htm/i)) {
        const uKey = normalizeUrlKey(lk.url);
        const tKey = normalizeTitleKey(lk.title);
        if (catalogUrls.some((cu) => normalizeUrlKey(cu) === uKey)) continue;
        if (seenUrl.has(uKey) || (tKey && seenTitle.has(tKey))) continue;
        seenUrl.add(uKey);
        if (tKey) seenTitle.add(tKey);
        collectedLinks.push(lk);
      }
    } catch {}
  }

  for (const catUrl of catalogUrls.slice(0, 3)) {
    try {
      const html = await fetchDirect(catUrl, 'https://www.qstheory.cn/dukan/qs/qs.htm');
      for (const lk of extractLinks(html, catUrl, /c_\d+\.htm|\/c\.html|dukan\/qs/i, /\/202[0-5]|index\.htm|qs\.htm/i)) {
        const uKey = normalizeUrlKey(lk.url);
        const tKey = normalizeTitleKey(lk.title);
        if (seenUrl.has(uKey) || (tKey && seenTitle.has(tKey))) continue;
        seenUrl.add(uKey);
        if (tKey) seenTitle.add(tKey);
        collectedLinks.push(lk);
      }
    } catch {}
  }

  collectedLinks.sort((a, b) => {
    const score = (lk) => (QIUSHI_STRICT_BYLINE_RE.test(lk.title) ? 8 : /评论|社论|dukan\/qs/.test(lk.title + lk.url) ? 3 : 1);
    return score(b) - score(a);
  });

  const items = [];
  for (const lk of collectedLinks.slice(0, 25)) {
    try {
      const { paragraphs, raw } = await fetchDetailParagraphs(lk.url, 'https://www.qstheory.cn/', 'qiushi');
      const publishedAt = extractPublishedDate(lk.url, raw);
      if (!isYear2026OrLater(publishedAt, lk.url, lk.title)) continue;
      if (paragraphs.length < 2) continue;
      const bodyHead800 = (stripHtmlForBodyHead(raw) + ' ' + paragraphs.join(' ')).slice(0, 800);
      const bylineMatch = `${lk.title} ${bodyHead800}`.match(QIUSHI_STRICT_BYLINE_RE);
      if (!bylineMatch) continue;

      items.push({
        id: 'qiushi-' + items.length + '-' + Date.now(),
        sourceId: 'qiushi',
        sourceName: '《求是》',
        column: bylineMatch[0],
        author: bylineMatch[0],
        title: lk.title,
        publishedAt,
        issueLabel: publishedAt + ' ' + bylineMatch[0],
        summary: paragraphs.join(' ').slice(0, 120),
        paragraphs,
        cleanHtml: paragraphs.map((p) => '<p>' + escapeHtml(p) + '</p>').join(''),
        sourceUrl: lk.url,
      });
    } catch {}
  }
  return { items, listMode: 'qiushi-strict-byline', linkCount: collectedLinks.length };
}

async function fetchLifeweek() {
  const ts = Date.now();
  const candMap = new Map();
  const proxyUrls = [
    'https://www.lifeweek.com.cn/',
    'https://www.lifeweek.com.cn/column',
  ];

  const settled = await Promise.allSettled(proxyUrls.map((u) => fetchViaReader(u)));
  for (const res of settled) {
    if (res.status !== 'fulfilled' || !res.value) continue;
    const raw = res.value;
    for (const mm of raw.matchAll(/\[([^\]]{2,260})\]\((https?:\/\/(?:www\.)?lifeweek\.com\.cn\/article\/(\d+)(?:[^)\s]*))\)/gi)) {
      const id = mm[3];
      const title = mm[1].replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/^[#>*\-\s]+/, '').replace(/\s+/g, ' ').trim();
      const snippet = raw.slice(Math.max(0, mm.index - 120), mm.index + mm[0].length + 120);
      const priority = /卷首语|专栏|评论|声音/.test(`${title} ${snippet}`) ? 3 : 1;
      if (!candMap.has(id) || priority > (candMap.get(id).priority || 1)) {
        candMap.set(id, { id, url: `https://www.lifeweek.com.cn/article/${id}`, title, priority });
      }
    }
    for (const um of raw.matchAll(/https?:\/\/www\.lifeweek\.com\.cn\/article\/(\d+)/gi)) {
      const id = um[1];
      if (!candMap.has(id)) {
        const snippet = raw.slice(Math.max(0, um.index - 120), um.index + 140);
        const priority = /卷首语|专栏|评论|声音/.test(snippet) ? 3 : 1;
        candMap.set(id, { id, url: `https://www.lifeweek.com.cn/article/${id}`, title: '', priority });
      }
    }
  }

  const candidates = [...candMap.values()].sort((a, b) => (b.priority || 1) - (a.priority || 1)).slice(0, MAX_PER_SOURCE_ARTICLES);
  const items = [];
  for (const cand of candidates) {
    const id = cand.id;
    const articleUrl = cand.url;
    let pushed = false;
    try {
      const j = JSON.parse(await fetchDirect(`https://www.lifeweek.com.cn/api/article/${id}?_t=${ts}`, 'https://www.lifeweek.com.cn/'));
      const mod = j.data?.model || j.model || j.data || {};
      const publishedAt = extractPublishedDate(articleUrl, String(mod.publishTime || mod.createTime || ''));
      const finalTitle = String(mod.title || cand.title || '').trim();
      if (finalTitle && isYear2026OrLater(publishedAt, articleUrl, finalTitle)) {
        const paragraphs = cleanTextToParagraphs(mod.content || mod.articleContent || '', false, 'lifeweek');
        if (paragraphs.length >= 2) {
          items.push({
            id: 'lw-' + id,
            sourceId: 'lifeweek',
            sourceName: '《三联生活周刊》',
            column: mod.tagName || mod.columnName || '卷首语 · 专栏',
            author: mod.aritcleAuthors || mod.articleAuthors || mod.author || '三联生活周刊',
            title: finalTitle,
            publishedAt,
            issueLabel: publishedAt + ' 三联生活周刊',
            summary: paragraphs.join(' ').slice(0, 120),
            paragraphs,
            cleanHtml: paragraphs.map((p) => '<p>' + escapeHtml(p) + '</p>').join(''),
            sourceUrl: articleUrl,
          });
          pushed = true;
        }
      }
    } catch {}

    if (!pushed) {
      try {
        const md = await fetchViaReader(articleUrl);
        const titleMatch = md.match(/^Title:\s*(.+)$/m);
        const finalTitle = cand.title || (titleMatch ? titleMatch[1].replace(/\s*[-_|｜]\s*三联生活周刊.*$/i, '').trim() : '');
        const publishedAt = extractPublishedDate(articleUrl, md);
        if (finalTitle && isYear2026OrLater(publishedAt, articleUrl, finalTitle)) {
          const contentIdx = md.indexOf('Markdown Content:');
          const paragraphs = cleanTextToParagraphs(contentIdx >= 0 ? md.slice(contentIdx + 17) : md, true, 'lifeweek');
          if (paragraphs.length >= 2) {
            items.push({
              id: 'lw-' + id,
              sourceId: 'lifeweek',
              sourceName: '《三联生活周刊》',
              column: '卷首语 · 专栏',
              author: '三联生活周刊',
              title: finalTitle,
              publishedAt,
              issueLabel: publishedAt + ' 三联生活周刊',
              summary: paragraphs.join(' ').slice(0, 120),
              paragraphs,
              cleanHtml: paragraphs.map((p) => '<p>' + escapeHtml(p) + '</p>').join(''),
              sourceUrl: articleUrl,
            });
          }
        }
      } catch {}
    }
  }
  return { items, listMode: 'jina-headless+api-fallback', linkCount: candMap.size };
}

function parseJsonOrJsonp(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  try {
    return JSON.parse(s);
  } catch {}
  const m = s.match(/^[a-zA-Z0-9_$.]+\(([\s\S]+)\);?$/);
  if (m) {
    try {
      return JSON.parse(m[1]);
    } catch {}
  }
  return null;
}

async function fetchLiaowang() {
  const ts = Date.now();
  const baseRes = await scanSource(
    [
      `https://lw.news.cn/?_t=${ts}`,
      `https://lw.news.cn/lwp.htm?_t=${ts}`,
      `https://lw.xinhuanet.com/?_t=${ts}`,
      `https://www.news.cn/comments/index.html?_t=${ts}`,
    ],
    'liaowang',
    '《瞭望》',
    '瞭望评',
    '瞭望周刊社',
    /lw\.(?:news\.cn|xinhuanet\.com).*\.htm|www\.news\.cn\/comments\/202[6-9].*\.htm|瞭望评|新华网评/i,
    /\/202[0-5]|lwp\.htm/i,
    'https://lw.news.cn/',
    MAX_PER_SOURCE_ARTICLES
  );

  const items = [...baseRes.items];
  const seenUrl = new Set(items.map((a) => normalizeUrlKey(a.sourceUrl)));
  const seenTitle = new Set(items.map((a) => normalizeTitleKey(a.title)));

  if (items.length < MAX_PER_SOURCE_ARTICLES) {
    const rollUrls = [
      `https://qc.wa.news.cn/nodeart/list?nid=11215499&pgnum=1&cnt=20&_t=${ts}`,
      `http://qc.wa.news.cn/nodeart/list?nid=11215499&pgnum=1&cnt=20&_t=${ts}`,
      `https://qc.wa.news.cn/nodeart/list?nid=11147664&pgnum=1&cnt=20&tp=1&orderby=1&_t=${ts}`,
    ];
    for (const rUrl of rollUrls) {
      if (items.length >= MAX_PER_SOURCE_ARTICLES) break;
      try {
        const raw = await fetchDirect(rUrl, 'https://lw.news.cn/');
        const parsed = parseJsonOrJsonp(raw);
        const list = Array.isArray(parsed?.data?.list) ? parsed.data.list : [];
        for (const row of list) {
          if (items.length >= MAX_PER_SOURCE_ARTICLES) break;
          const title = String(row.Title || '').replace(/<[^>]+>/g, '').trim();
          const url = String(row.LinkUrl || '').trim();
          const pub = extractPublishedDate(url, String(row.PubTime || ''));
          if (!title || !/^https?:\/\//i.test(url) || !isYear2026OrLater(pub, url, title)) continue;
          const uKey = normalizeUrlKey(url);
          const tKey = normalizeTitleKey(title);
          if (seenUrl.has(uKey) || (tKey && seenTitle.has(tKey))) continue;
          try {
            const { paragraphs } = await fetchDetailParagraphs(url, 'https://lw.news.cn/', 'liaowang');
            if (paragraphs.length < 2) continue;
            seenUrl.add(uKey);
            if (tKey) seenTitle.add(tKey);
            items.push({
              id: 'liaowang-roll-' + items.length + '-' + Date.now(),
              sourceId: 'liaowang',
              sourceName: '《瞭望》',
              column: '瞭望评 · 新华时评',
              author: row.Author || '瞭望 / 新华社评论',
              title,
              publishedAt: pub,
              issueLabel: pub + ' 瞭望评',
              summary: (row.Abstract || paragraphs.join(' ')).slice(0, 120),
              paragraphs,
              cleanHtml: paragraphs.map((p) => '<p>' + escapeHtml(p) + '</p>').join(''),
              sourceUrl: url,
            });
          } catch {}
        }
        if (list.length > 0) break;
      } catch {}
    }
  }

  return { items, listMode: 'lwp+rolling-json', linkCount: Math.max(baseRes.linkCount, items.length) };
}

const YICAI_CHANNEL_EXACT_RE = /^(?:商业评论|评论)$/;
const YICAI_COMMENT_TEXT_RE = /(?:商业评论|一财社论|编者按|评论员)/;

async function fetchYicai() {
  const rows = [];
  const seenUrl = new Set();
  const pushRow = (r) => {
    const uKey = normalizeUrlKey(r.url);
    if (seenUrl.has(uKey)) return;
    seenUrl.add(uKey);
    rows.push(r);
  };

  try {
    const commentHtml = await fetchDirect('https://www.yicai.com/comment/', 'https://www.yicai.com/');
    const cleaned = commentHtml.replace(/<(header|nav|footer|aside)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');
    for (const lk of extractLinks(cleaned, 'https://www.yicai.com/comment/', /\/news\/\d+\.html/i, /\/202[0-5]/i)) {
      const mId = lk.url.match(/\/news\/(\d+)\.html/i);
      pushRow({ id: mId?.[1] || lk.url, title: lk.title, notes: '', channelName: '', author: '第一财经', pub: '', url: lk.url });
    }
  } catch {}

  try {
    const parsedDt = JSON.parse(await fetchDirect('https://dt.yicai.com/api/getNewsList?page=1&pagesize=20', 'https://www.yicai.com/comment/'));
    const arrDt = Array.isArray(parsedDt) ? parsedDt : parsedDt.data?.data || parsedDt.data || [];
    for (const r of arrDt) {
      const id = r.newsid || r.NewsID || r.id;
      const title = r.newstitle || r.NewsTitle || r.title;
      const notes = r.newsnotes || r.NewsNotes || r.desc || '';
      const ch = String(r.ChannelName || r.channelname || r.channelName || r.ColumnName || '').trim();
      if (!id || !title) continue;
      if (!YICAI_CHANNEL_EXACT_RE.test(ch) && !YICAI_COMMENT_TEXT_RE.test(`${title} ${notes}`)) continue;
      pushRow({
        id,
        title,
        notes,
        channelName: ch,
        author: r.creatername || r.Author || '第一财经',
        pub: r.CreationDate || r.CreateDate || '',
        url: (r.url || '').startsWith('http') ? r.url : 'https://dt.yicai.com' + (r.url || '/news/' + id + '.html'),
      });
    }
  } catch {}

  try {
    const parsedLatest = JSON.parse(await fetchDirect('https://www.yicai.com/api/ajax/getlatest?page=1&pagesize=30', 'https://www.yicai.com/'));
    const arrLatest = Array.isArray(parsedLatest) ? parsedLatest : parsedLatest.data?.data || parsedLatest.data || [];
    for (const r of arrLatest) {
      const id = r.newsid || r.NewsID || r.id;
      const title = r.newstitle || r.NewsTitle || r.title;
      const notes = r.newsnotes || r.NewsNotes || r.desc || '';
      const ch = String(r.ChannelName || r.channelname || r.channelName || r.ColumnName || '').trim();
      if (!id || !title) continue;
      if (!YICAI_CHANNEL_EXACT_RE.test(ch) && !YICAI_COMMENT_TEXT_RE.test(`${title} ${notes}`)) continue;
      pushRow({
        id,
        title,
        notes,
        channelName: ch,
        author: r.creatername || r.Author || '第一财经',
        pub: r.CreationDate || r.CreateDate || '',
        url: (r.url || '').startsWith('http') ? r.url : 'https://www.yicai.com' + (r.url || '/news/' + id + '.html'),
      });
    }
  } catch {}

  if (rows.length === 0) {
    return { items: [], listMode: 'yicai-strict-empty', linkCount: 0 };
  }

  const items = [];
  for (const r of rows.slice(0, MAX_PER_SOURCE_ARTICLES)) {
    if (!isYear2026OrLater(r.pub, r.url, r.title)) continue;
    try {
      const { paragraphs, raw } = await fetchDetailParagraphs(r.url, 'https://www.yicai.com/comment/', 'yicai');
      const publishedAt = extractPublishedDate(r.url, r.pub || raw);
      if (!isYear2026OrLater(publishedAt, r.url, r.title)) continue;
      if (paragraphs.length < 2) continue;
      const bodyHead = paragraphs.slice(0, 3).join(' ').slice(0, 600);
      const isStrict =
        YICAI_CHANNEL_EXACT_RE.test(r.channelName || '') ||
        YICAI_COMMENT_TEXT_RE.test(`${r.title} ${r.notes || ''} ${bodyHead}`) ||
        /\/comment\/|商业评论|频道[:：]\s*(?:商业)?评论/.test(raw);
      if (!isStrict) continue;

      items.push({
        id: 'yc-' + r.id,
        sourceId: 'yicai',
        sourceName: '《第一财经》',
        column: YICAI_CHANNEL_EXACT_RE.test(r.channelName || '') ? r.channelName : '商业评论 · 评论',
        author: r.author || '第一财经',
        title: r.title,
        publishedAt,
        issueLabel: publishedAt + ' 第一财经',
        summary: (r.notes || paragraphs.join(' ')).slice(0, 120),
        paragraphs,
        cleanHtml: paragraphs.map((p) => '<p>' + escapeHtml(p) + '</p>').join(''),
        sourceUrl: r.url,
      });
      if (items.length >= MAX_PER_SOURCE_ARTICLES) break;
    } catch {}
  }
  return { items, listMode: 'yicai-3channel-strict', linkCount: rows.length };
}

async function main() {
  let prevArticles = [];
  try {
    const parsed = JSON.parse(fs.readFileSync('opinions.json', 'utf8'));
    if (Array.isArray(parsed?.articles)) {
      prevArticles = parsed.articles.filter((a) => isYear2026OrLater(a.publishedAt, a.sourceUrl, a.title));
    }
  } catch {}

  const ts = Date.now();
  const tasks = [
    ['qiushi', fetchQiushi],
    ['zjxc', () => scanSource(`https://zjnews.zjol.com.cn/zjxc/index.shtml?_t=${ts}`, 'zjxc', '浙江宣传', '浙江宣传', '浙江宣传', /浙江宣传|zjol\.com\.cn.*\/2026.*\.(?:s?html)/i, /\/202[0-5]/i, 'https://zjnews.zjol.com.cn/', MAX_PER_SOURCE_ARTICLES)],
    ['zaobao', () => scanSource([`https://www.zaobao.com/forum/editorial/page/1`, `https://www.zaobao.com/forum/editorial?page=1`, `https://www.zaobao.com/forum/editorial/page/2`, `https://www.zaobao.com/forum/editorial?page=2`], 'zaobao', '《联合早报》', '早报社论', '联合早报社论', /zaobao\.com(?:\.sg)?\/forum\/editorial\/story/i, /\/forum\/editorial\/?$|\/202[0-5]/i, 'https://www.zaobao.com/forum/editorial', MAX_PER_SOURCE_ARTICLES)],
    ['lifeweek', fetchLifeweek],
    ['liaowang', fetchLiaowang],
    ['yicai', fetchYicai],
  ];

  const merged = [];
  const seenUrl = new Set();
  const seenTitle = new Set();
  const channelStatuses = [];

  for (const [sid, fn] of tasks) {
    try {
      const res = await fn();
      const fresh = Array.isArray(res?.items) ? res.items : [];
      const candidateItems = fresh.length ? fresh : prevArticles.filter((a) => a.sourceId === sid);
      const uniqueItems = [];
      for (const art of candidateItems) {
        const uKey = normalizeUrlKey(art.sourceUrl);
        const tKey = normalizeTitleKey(art.title);
        if ((uKey && seenUrl.has(uKey)) || (tKey && seenTitle.has(tKey))) continue;
        if (uKey) seenUrl.add(uKey);
        if (tKey) seenTitle.add(tKey);
        uniqueItems.push(art);
      }
      merged.push(...uniqueItems);
      channelStatuses.push({ sourceId: sid, ok: uniqueItems.length > 0, count: uniqueItems.length, mode: res?.listMode || 'unknown', linksFound: res?.linkCount || 0 });
      console.log('[' + sid + '] links=' + (res?.linkCount || 0) + ', fetched=' + uniqueItems.length + ', mode=' + res?.listMode);
    } catch (err) {
      const fallback = prevArticles.filter((a) => a.sourceId === sid);
      merged.push(...fallback);
      channelStatuses.push({ sourceId: sid, ok: fallback.length > 0, count: fallback.length, error: String(err?.message || err) });
      console.error('[' + sid + '] failed:', err?.message || err);
    }
  }
  fs.writeFileSync('opinions.json', JSON.stringify({ ok: merged.length > 0, syncedAt: Date.now(), channelStatuses, articles: merged }, null, 2));
  console.log('Total synced: ' + merged.length);
}

main().catch((e) => {
  console.error('Fatal error:', e);
  fs.writeFileSync('opinions.json', JSON.stringify({ ok: false, syncedAt: Date.now(), error: String(e), articles: [] }, null, 2));
});