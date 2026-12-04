import fs from 'node:fs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const HEAD_NOISE = /^(来源|作者|原标题|发表于|发布时间|责编|编辑|校对|排版|图源|图片来源|新华社发|视觉中国|Title:|URL Source:|Published Time:|Markdown Content:)[:：]?/i;
const TAIL_STOP = /(责任编辑|【纠错】|【责任编辑|此内容为第一财经原创|第一财经广告合作|新报业媒体有限公司版权所有|MDDI\s*\(P\)|早报俱乐部|延伸阅读|相关推荐|相关阅读|阅读下一篇|上一篇[:：]|下一篇[:：]|未经授权.*禁止转载|扫一扫.*关注)/i;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchDirect(url, referer) {
  const headers = {
    'User-Agent': UA,
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,application/json,*/*;q=0.8',
    'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
  };
  if (referer) headers.Referer = referer;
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
  const res = await fetch('https://jina.ai' + url, {
    headers: { 'User-Agent': UA, 'X-Return-Format': 'markdown' },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error('Reader HTTP ' + res.status);
  return await res.text();
}

function cleanTextToParagraphs(raw, isMarkdown = false) {
  let text = String(raw || '');
  if (!isMarkdown) {
    text = text
      .replace(/<(script|style|nav|header|footer|aside|noscript|iframe|svg|figure|figcaption)\b[^>]*>[\s\S]*?<\/\1>/gi, '\n')
      .replace(/<\/(p|div|h1|h2|h3|h4|blockquote|li|tr)>/gi, '\n')
      .replace(/<br\s*\/?>/gi, '\n')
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
    const t = line.replace(/^[#>*\-\s]+/, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/\s+/g, ' ').trim();
    if (!t) continue;
    if (TAIL_STOP.test(t)) break;
    if (paragraphs.length < 3 && t.length < 45 && HEAD_NOISE.test(t)) continue;
    if (t.length >= 12 && !seen.has(t)) {
      seen.add(t);
      paragraphs.push(t);
    }
  }
  return paragraphs;
}

function extractLinks(content, baseUrl, matchRe, excludeRe) {
  const found = [];
  const seen = new Set();
  const push = (href, rawTitle) => {
    let fullUrl = '';
    try { fullUrl = new URL(href, baseUrl).href; } catch {}
    const title = String(rawTitle || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').replace(/^(?:【?瞭望评】?|社论[:：])\s*/, '').trim();
    if (!fullUrl || (excludeRe && excludeRe.test(fullUrl)) || !matchRe.test(fullUrl + ' ' + title)) return;
    if (title.length < 8 || title.length > 100 || seen.has(fullUrl)) return;
    seen.add(fullUrl);
    found.push({ url: fullUrl, title });
  };

  let m;
  const htmlRe = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  while ((m = htmlRe.exec(content))) push(m[1], m[2]);

  const mdRe = /\[([^\]]{8,100})\]\((https?:\/\/[^\s)]+)\)/g;
  while ((m = mdRe.exec(content))) push(m[2], m[1]);

  return found;
}

async function fetchDetailParagraphs(url, referer) {
  try {
    const html = await fetchDirect(url, referer);
    const ps = cleanTextToParagraphs(html, false);
    if (ps.length >= 3) return { paragraphs: ps, mode: 'direct' };
  } catch {}
  const md = await fetchViaReader(url);
  return { paragraphs: cleanTextToParagraphs(md, true), mode: 'reader' };
}

async function scanSource(listUrl, sourceId, sourceName, column, author, matchRe, excludeRe, referer) {
  let links = [];
  let listMode = 'direct';
  try {
    const html = await fetchDirect(listUrl, referer);
    links = extractLinks(html, listUrl, matchRe, excludeRe);
  } catch {}

  if (links.length === 0) {
    const md = await fetchViaReader(listUrl);
    links = extractLinks(md, listUrl, matchRe, excludeRe);
    listMode = 'reader';
  }

  const today = new Date().toISOString().slice(0, 10);
  const items = [];
  for (const lk of links.slice(0, 6)) {
    try {
      const { paragraphs } = await fetchDetailParagraphs(lk.url, referer || listUrl);
      if (paragraphs.length >= 2) {
        items.push({
          id: sourceId + '-' + items.length + '-' + Date.now(),
          sourceId,
          sourceName,
          column,
          author,
          title: lk.title,
          publishedAt: today,
          issueLabel: today + ' ' + column,
          summary: paragraphs.join(' ').slice(0, 120),
          paragraphs,
          cleanHtml: paragraphs.map((p) => '<p>' + p + '</p>').join(''),
          sourceUrl: lk.url,
        });
      }
    } catch {}
  }
  return { items, listMode, linkCount: links.length };
}

async function fetchLifeweek() {
  let content = '';
  try { content = await fetchDirect('https://lifeweek.com.cn', 'https://lifeweek.com.cn'); } catch {}
  if (!content.includes('/article/')) content = await fetchViaReader('https://lifeweek.com.cn');
  const today = new Date().toISOString().slice(0, 10);
  const ids = [...new Set([...content.matchAll(/lifeweek\.com\.cn\/article\/(\d+)/gi)].map((m) => m[1]))].slice(0, 6);
  const items = [];
  for (const id of ids) {
    try {
      const j = JSON.parse(await fetchDirect('https://lifeweek.com.cnapi/article/' + id, 'https://lifeweek.com.cn'));
      const mod = j.model || {};
      const paragraphs = cleanTextToParagraphs(mod.content || '', false);
      if (paragraphs.length >= 2 && mod.title) {
        items.push({
          id: 'lw-' + id,
          sourceId: 'lifeweek',
          sourceName: '《三联生活周刊》',
          column: mod.tagName || '卷首语 · 专栏',
          author: mod.aritcleAuthors || '三联生活周刊',
          title: mod.title.trim(),
          publishedAt: today,
          issueLabel: today + ' 三联生活周刊',
          summary: paragraphs.join(' ').slice(0, 120),
          paragraphs,
          cleanHtml: paragraphs.map((p) => '<p>' + p + '</p>').join(''),
          sourceUrl: 'https://lifeweek.com.cnarticle/' + id,
        });
        continue;
      }
    } catch {}
    try {
      const url = 'https://lifeweek.com.cnarticle/' + id;
      const { paragraphs } = await fetchDetailParagraphs(url, 'https://lifeweek.com.cn');
      if (paragraphs.length >= 2) {
        items.push({
          id: 'lw-' + id,
          sourceId: 'lifeweek',
          sourceName: '《三联生活周刊》',
          column: '卷首语 · 专栏',
          author: '三联生活周刊',
          title: paragraphs[0].slice(0, 40),
          publishedAt: today,
          issueLabel: today + ' 三联生活周刊',
          summary: paragraphs.join(' ').slice(0, 120),
          paragraphs,
          cleanHtml: paragraphs.map((p) => '<p>' + p + '</p>').join(''),
          sourceUrl: url,
        });
      }
    } catch {}
  }
  return { items, listMode: 'hybrid', linkCount: ids.length };
}

async function fetchYicai() {
  const today = new Date().toISOString().slice(0, 10);
  let rows = [];
  try {
    const j1 = JSON.parse(await fetchDirect('https://yicai.com'));
    rows = (j1.data?.data || []).map((r) => ({ id: r.newsid, title: r.newstitle, notes: r.newsnotes, author: r.creatername, url: 'https://yicai.com' + r.newsid + '.html' }));
  } catch {}
  if (!rows.length) {
    try {
      const j2 = JSON.parse(await fetchDirect('https://yicai.com'));
      rows = (Array.isArray(j2) ? j2 : j2.data || []).map((r) => ({ id: r.NewsID, title: r.NewsTitle, notes: r.NewsNotes, author: r.Author, url: (r.url || '').startsWith('http') ? r.url : 'https://yicai.com' + (r.url || '/news/' + r.NewsID + '.html') }));
    } catch {}
  }
  const picked = rows.filter((r) => /编者按|社论|评论/.test((r.title || '') + ' ' + (r.notes || '')));
  const items = [];
  for (const r of (picked.length ? picked : rows).slice(0, 6)) {
    try {
      const { paragraphs } = await fetchDetailParagraphs(r.url);
      if (paragraphs.length >= 2) {
        items.push({
          id: 'yc-' + r.id,
          sourceId: 'yicai',
          sourceName: '《第一财经》',
          column: '编者按 · 评论',
          author: r.author || '第一财经',
          title: r.title,
          publishedAt: today,
          issueLabel: today + ' 第一财经',
          summary: (r.notes || paragraphs.join(' ')).slice(0, 120),
          paragraphs,
          cleanHtml: paragraphs.map((p) => '<p>' + p + '</p>').join(''),
          sourceUrl: r.url,
        });
      }
    } catch {}
  }
  return { items, listMode: 'api+reader', linkCount: rows.length };
}

async function main() {
  let prevArticles = [];
  try {
    const parsed = JSON.parse(fs.readFileSync('opinions.json', 'utf8'));
    if (Array.isArray(parsed?.articles)) prevArticles = parsed.articles;
  } catch {}

  const tasks = [
    ['qiushi', () => scanSource('https://qstheory.cn', 'qiushi', '《求是》', '本刊编辑部', '本刊编辑部', /dukan\/qs\/.*c_\d+\.htm|dukan|yaowen/i)],
    ['zjxc', () => scanSource('https://zjol.com.cn', 'zjxc', '浙江宣传', '浙江宣传', '浙江宣传', /浙江宣传|zjol\.com\.cn.*\/\d+\.html/i)],
    ['zaobao', () => scanSource('https://zaobao.com', 'zaobao', '《联合早报》', '早报社论', '联合早报社论', /zaobao\.com\/forum\/editorial\/story/i, /\/forum\/editorial\/?$/, 'https://zaobao.com')],
    ['lifeweek', fetchLifeweek],
    ['liaowang', () => scanSource('https://news.cn', 'liaowang', '《瞭望》', '瞭望评', '瞭望周刊社', /lw\.news\.cn.*\/c\.htm|lw\.xinhuanet\.com|瞭望评/i)],
    ['yicai', fetchYicai],
  ];

  const merged = [];
  const channelStatuses = [];

  for (const [sid, fn] of tasks) {
    try {
      const res = await fn();
      const fresh = Array.isArray(res?.items) ? res.items : [];
const finalItems = fresh.length ? fresh : prevArticles.filter((a) => a.sourceId === sid);
merged.push(...finalItems);
channelStatuses.push({ sourceId: sid, ok: finalItems.length > 0, count: finalItems.length, mode: res?.listMode || 'unknown', linksFound: res?.linkCount || 0 });
console.log('[' + sid + '] links=' + (res?.linkCount || 0) + ', fetched=' + fresh.length + ', mode=' + res?.listMode);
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