import fs from 'node:fs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const HEAD_NOISE = /^(来源|作者|原标题|发表于|发布时间|发布|更新|责编|编辑|校对|排版|图源|图片来源|新华社发|视觉中国|字体大小|朗读|Title:|URL Source:|Published Time:|Markdown Content:|首页\s*>|言论\s*>|社论\s*>)[:：]?/i;
const TAIL_STOP = /^(?:责任编辑|【纠错】|【责任编辑|此内容为第一财经原创|第一财经广告合作|新报业媒体有限公司版权所有|MDDI\s*\(P\)|早报俱乐部|订阅热线|早报广告联系|新闻热线|提醒：新加坡网络业者|在中国的用户请游览|延伸阅读|相关推荐|相关阅读|相关新闻|热门|阅读下一篇|上一篇[:：]|下一篇[:：]|未经授权.*禁止转载|扫一扫.*关注|开通数字刊会员|下载三联中读)/i;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function normalizeUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || '').trim());
    u.protocol = 'https:';
    u.search = '';
    u.hash = '';
    return u.href.replace(/\/+$/, '');
  } catch {
    return String(rawUrl || '').trim();
  }
}

function decodeHtmlEntities(str) {
  const map = {
    '&nbsp;': ' ', '&quot;': '"', '&amp;': '&', '&lt;': '<', '&gt;': '>',
    '&ldquo;': '“', '&rdquo;': '”', '&lsquo;': '‘', '&rsquo;': '’',
    '&mdash;': '—', '&ndash;': '–', '&hellip;': '…', '&middot;': '·',
  };
  return String(str || '')
    .replace(/&(?:nbsp|quot|amp|lt|gt|ldquo|rdquo|lsquo|rsquo|mdash|ndash|hellip|middot);/gi, (m) => map[m.toLowerCase()] || ' ')
    .replace(/&#(\d+);/g, (_, dec) => { try { return String.fromCodePoint(Number(dec)); } catch { return ''; } })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => { try { return String.fromCodePoint(parseInt(hex, 16)); } catch { return ''; } });
}

function decodeBuffer(buf, contentType) {
  const head = buf.subarray(0, 2048).toString('ascii');
  const m = (String(contentType || '') + ' ' + head).match(/charset=["']?([a-z0-9_-]+)/i);
  const enc = m && /gb/i.test(m[1]) ? 'gb18030' : 'utf-8';
  try { return new TextDecoder(enc).decode(buf); } catch { return new TextDecoder('utf-8').decode(buf); }
}

function normalizeDate(rawVal, rawHtml, url) {
  if (rawVal !== undefined && rawVal !== null && rawVal !== '') {
    if (typeof rawVal === 'number' || /^\d{10,13}$/.test(String(rawVal))) {
      const ms = Number(rawVal) < 1e12 ? Number(rawVal) * 1000 : Number(rawVal);
      const d = new Date(ms);
      if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);
    }
    const strMatch = String(rawVal).match(/(\d{4}-\d{2}-\d{2})/);
    if (strMatch) return strMatch[1];
  }
  const metaMatch = String(rawHtml || '').match(/(?:article:published_time|pubdate|publishdate)["']?\s*content=["'](\d{4}-\d{2}-\d{2})/i);
  if (metaMatch) return metaMatch[1];
  const urlMatch = String(url || '').match(/story(\d{4})(\d{2})(\d{2})-/i) || String(url || '').match(/\/(\d{4})[-/](\d{2})[-/](\d{2})\//);
  if (urlMatch) return urlMatch[1] + '-' + urlMatch[2] + '-' + urlMatch[3];
  return new Date().toISOString().slice(0, 10);
}

async function fetchDirect(url, referer) {
  const headers = {
    'User-Agent': UA,
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,application/json,*/*;q=0.8',
    'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
  };
  if (referer) headers.Referer = referer;
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const buf = Buffer.from(await res.arrayBuffer());
  return decodeBuffer(buf, res.headers.get('content-type'));
}

async function fetchViaReader(url, retry = 1) {
  for (let attempt = 0; attempt <= retry; attempt++) {
    await sleep(attempt === 0 ? 3500 : 7000);
    try {
      const res = await fetch('https://jina.ai' + url, {
        headers: { 'User-Agent': UA, 'X-Return-Format': 'markdown' },
        signal: AbortSignal.timeout(25000),
      });
      if (res.status === 429 && attempt < retry) continue;
      if (!res.ok) throw new Error('Reader HTTP ' + res.status);
      return await res.text();
    } catch (e) {
      if (attempt === retry) throw e;
    }
  }
  return '';
}

function cleanTextToParagraphs(raw, isMarkdown = false) {
  let text = String(raw || '');
  if (!isMarkdown) {
    text = text
      .replace(/<(?:h[1-4]|div|section)[^>]*>\s*(?:延伸阅读|相关新闻|相关推荐|早报俱乐部|新报业媒体有限公司版权所有)[\s\S]*$/i, '')
      .replace(/<(script|style|nav|header|footer|aside|noscript|iframe|svg|figure|figcaption)\b[^>]*>[\s\S]*?<\/\1>/gi, '\n')
      .replace(/<\/(p|div|h1|h2|h3|h4|blockquote|li|tr)>/gi, '\n')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, '');
  }
  const lines = decodeHtmlEntities(text).split(/\r?\n/);
  const paragraphs = [];
  const seen = new Set();
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (/^[-*•]?\s*\[[^\]]+\]\(https?:\/\/[^)]+\)$/.test(trimmed)) break;
    if (/^#{1,3}\s*(?:延伸阅读|相关新闻|相关推荐|热门|最新|言论)/.test(trimmed)) break;
    const t = trimmed.replace(/^[#>*\-\s]+/, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/\s+/g, ' ').trim();
    if (!t) continue;
    if (TAIL_STOP.test(t)) break;
    if (paragraphs.length < 4 && t.length < 45 && HEAD_NOISE.test(t)) continue;
    if (t.length >= 12 && !seen.has(t)) { seen.add(t); paragraphs.push(t); }
  }
  return paragraphs;
}

async function fetchZaobaoCloud(prevMap) {
  const seen = new Set();
  const links = [];

  try {
    const html = await fetchDirect('https://zaobao.com', 'https://zaobao.com');
    const re = /<a\b[^>]*href=["']([^"']*\/forum\/editorial\/story[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    let m;
    while ((m = re.exec(html))) {
      let fullUrl = '';
      try { fullUrl = normalizeUrl(new URL(m[1], 'https://zaobao.com').href); } catch {}
      const h3Match = m[2].match(/<h3\b[^>]*>([\s\S]*?)<\/h3>/i);
      const title = decodeHtmlEntities(h3Match ? h3Match[1] : m[2]).replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').replace(/^社论[:：]\s*/, '').trim();
      if (fullUrl && title.length >= 8 && !seen.has(fullUrl)) { seen.add(fullUrl); links.push({ url: fullUrl, title }); }
    }
  } catch {}

  const extraPages = new Array(2, 3);
  for (const p of extraPages) {
    try {
      const apiText = await fetchDirect('https://zaobao.com' + p + '&limit=20', 'https://zaobao.com');
      const j = JSON.parse(apiText);
      const arr = j.data || j.articles || j.items || new Array();
      for (const item of arr) {
        const rawPath = item.url || item.path || item.link || '';
        if (!rawPath) continue;
        const fullUrl = normalizeUrl(rawPath.startsWith('http') ? rawPath : 'https://zaobao.com' + rawPath);
        const title = decodeHtmlEntities(item.title || '').replace(/^社论[:：]\s*/, '').trim();
        if (fullUrl.includes('/story') && title.length >= 8 && !seen.has(fullUrl)) {
          seen.add(fullUrl);
          links.push({ url: fullUrl, title });
        }
      }
    } catch {}
  }

  const items = new Array();
  const needFetch = new Array();
  for (const lk of links.slice(0, 45)) {
    const existing = prevMap.get(lk.url);
    if (existing && Array.isArray(existing.paragraphs) && existing.paragraphs.length >= 3) {
      items.push(existing);
    } else {
      needFetch.push(lk);
    }
  }

  let fetchedNew = 0;
  for (let i = 0; i < needFetch.length; i += 3) {
    const batch = needFetch.slice(i, i + 3);
    const batchResults = await Promise.all(
      batch.map(async (lk) => {
        try {
          const detailHtml = await fetchDirect(lk.url, 'https://zaobao.com');
          const paragraphs = cleanTextToParagraphs(detailHtml, false);
          const pubDate = normalizeDate(null, detailHtml, lk.url);
          const slugMatch = lk.url.match(/story(\d+-\d+)/i);
          const stableId = slugMatch ? 'zb-' + slugMatch[1] : 'zb-' + pubDate + '-' + Buffer.from(lk.url).toString('base64').slice(0, 10);
          if (paragraphs.length >= 3) {
            return {
              id: stableId,
              sourceId: 'zaobao', sourceName: '《联合早报》', column: '早报社论', author: '联合早报社论',
              title: lk.title, publishedAt: pubDate, issueLabel: pubDate + ' 早报社论',
              summary: paragraphs.join(' ').slice(0, 120),
              paragraphs, cleanHtml: paragraphs.map((p) => '<p>' + p + '</p>').join(''),
              sourceUrl: lk.url,
            };
          }
        } catch {}
        return null;
      })
    );
    for (const art of batchResults) {
      if (art) {
        fetchedNew++;
        items.push(art);
      }
    }
  }
  return { items, fetchedNew, mode: 'html+api', linksFound: links.length };
}

async function fetchLifeweekCloud(prevMap) {
  const seen = new Set();
  const links = new Array();

  for (const kw of new Array('卷首语', '专栏', '评论')) {
    try {
      const apiRes = await fetchDirect('https://lifeweek.com.cn' + encodeURIComponent(kw) + '&page=1&size=15', 'https://lifeweek.com.cn');
      const j = JSON.parse(apiRes);
      const list = j.model?.list || j.data?.list || j.list || new Array();
      for (const r of list) {
        const id = String(r.id || r.articleId || '');
        if (!id || seen.has(id)) continue;
        seen.add(id);
        links.push({ id, url: normalizeUrl('https://lifeweek.com.cn' + id), title: decodeHtmlEntities(r.title || '').trim() });
      }
    } catch {}
  }

  if (links.length < 5) {
    for (const entry of new Array('https://lifeweek.com.cn', 'https://lifeweek.com.cn')) {
      try {
        const md = await fetchViaReader(entry, 1);
        const re = /\[([^\]]{6,80})\]\((https?:\/\/(?:www\.|m\.)?lifeweek\.com\.cn\/article\/(\d+))\)/g;
        let m;
        while ((m = re.exec(md))) {
          const id = m[3];
          if (!seen.has(id)) {
            seen.add(id);
            links.push({ id, url: normalizeUrl('https://lifeweek.com.cn' + id), title: decodeHtmlEntities(m[1]).replace(/\s+/g, ' ').trim() });
          }
        }
      } catch {}
    }
  }

  const items = new Array();
let fetchedNew = 0;
for (const lk of links.slice(0, 20)) {
const existing = prevMap.get(lk.url);
if (existing && Array.isArray(existing.paragraphs) && existing.paragraphs.length >= 2) {
items.push(existing);
continue;
}
let success = false;
try {
const j = JSON.parse(await fetchDirect('lifeweek.com.cn' + lk.id, 'lifeweek.com.cn'));
const mod = j.model || {};
const paragraphs = cleanTextToParagraphs(mod.content || '', false);
const pubDate = normalizeDate(mod.publishTime, null, lk.url);
if (paragraphs.length >= 2) {
fetchedNew++;
success = true;
items.push({
id: 'lw-' + lk.id, sourceId: 'lifeweek', sourceName: '《三联生活周刊》',
column: mod.tagName || '卷首语 · 专栏', author: mod.aritcleAuthors || '三联生活周刊',
title: decodeHtmlEntities(mod.title || lk.title).trim(),
publishedAt: pubDate, issueLabel: pubDate + ' 三联生活周刊',
summary: paragraphs.join(' ').slice(0, 120),
paragraphs, cleanHtml: paragraphs.map((p) => '' + p + '').join(''),
sourceUrl: lk.url,
});
}
} catch {}
if (!success) {
try {
const articleMd = await fetchViaReader(lk.url, 1);
const paragraphs = cleanTextToParagraphs(articleMd, true);
const pubDate = normalizeDate(null, articleMd, lk.url);
if (paragraphs.length >= 2) {
fetchedNew++;
items.push({
id: 'lw-' + lk.id, sourceId: 'lifeweek', sourceName: '《三联生活周刊》',
column: '卷首语 · 专栏', author: '三联生活周刊',
title: lk.title || paragraphs[0].slice(0, 35),
publishedAt: pubDate, issueLabel: pubDate + ' 三联生活周刊',
summary: paragraphs.join(' ').slice(0, 120),
paragraphs, cleanHtml: paragraphs.map((p) => '' + p + '').join(''),
sourceUrl: lk.url,
});
}
} catch {}
}
}
return { items, fetchedNew, mode: 'search+reader+api', linksFound: links.length };
}
process.on('unhandledRejection', (err) => console.error('Unhandled rejection:', err));
async function main() {
let prevArticles = new Array();
try {
const parsed = JSON.parse(fs.readFileSync('opinions.json', 'utf8'));
if (Array.isArray(parsed?.articles)) {
prevArticles = parsed.articles.filter((a) => Array.isArray(a?.paragraphs) && a.paragraphs.length >= 2);
}
} catch {}
const tasks = new Array(
new Array('zaobao', 180, fetchZaobaoCloud),
new Array('lifeweek', 120, fetchLifeweekCloud)
);
const merged = new Array();
const channelStatuses = new Array();
for (const [sid, maxKeep, fn] of tasks) {
const t0 = Date.now();
const oldList = prevArticles.filter((a) => a.sourceId === sid);
const prevMap = new Map(oldList.map((a) => [normalizeUrl(a.sourceUrl), a]));
try {
const res = await fn(prevMap);
const fresh = Array.isArray(res?.items) ? res.items : new Array();
for (const item of fresh) prevMap.set(normalizeUrl(item.sourceUrl), item);
const combined = Array.from(prevMap.values())
.sort((a, b) => {
const cmp = String(b.publishedAt || '').localeCompare(String(a.publishedAt || ''));
return cmp !== 0 ? cmp : String(b.id || '').localeCompare(String(a.id || ''));
})
.slice(0, maxKeep);
merged.push(...combined);
channelStatuses.push({ sourceId: sid, ok: combined.length > 0, count: combined.length, freshCount: res?.fetchedNew || 0, durationMs: Date.now() - t0, mode: res?.mode });
console.log('[' + sid + '] found=' + (res?.linksFound || 0) + ', new=' + (res?.fetchedNew || 0) + ', total=' + combined.length);
} catch (err) {
merged.push(...oldList);
channelStatuses.push({ sourceId: sid, ok: oldList.length > 0, count: oldList.length, durationMs: Date.now() - t0, error: String(err?.message || err) });
console.error('[' + sid + '] failed:', err?.message || err);
}
}
const finalArticles = merged.length > 0 ? merged : prevArticles;
fs.writeFileSync('opinions.json', JSON.stringify({ ok: finalArticles.length > 0, syncedAt: Date.now(), channelStatuses, articles: finalArticles }, null, 2));
console.log('Total synced: ' + finalArticles.length);
}
main().catch((e) => { console.error('Fatal error:', e); process.exitCode = 1; });