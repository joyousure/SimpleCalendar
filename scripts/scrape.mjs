import fs from 'node:fs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const HEAD_NOISE = /^(来源|作者|原标题|发表于|发布时间|责编|编辑|校对|排版|图源|图片来源|新华社发|视觉中国|Title:|URL Source:|Published Time:|Markdown Content:)[:：]?/i;
const TAIL_STOP = /(责任编辑|【纠错】|【责任编辑|此内容为第一财经原创|第一财经广告合作|新报业媒体有限公司版权所有|MDDI\s*\(P\)|早报俱乐部|订阅热线|提醒：新加坡网络业者|在中国的用户请游览|延伸阅读|相关推荐|相关阅读|相关新闻|热门|阅读下一篇|上一篇[:：]|下一篇[:：]|未经授权.*禁止转载|扫一扫.*关注)/i;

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
  await sleep(3200);
  const res = await fetch('https://jina.ai' + url, {
    headers: { 'User-Agent': UA, 'X-Return-Format': 'markdown' },
    signal: AbortSignal.timeout(22000),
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
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (/^\[[^\]]+\]\(https?:\/\/[^)]+\)$/.test(trimmed)) break;
    const t = trimmed.replace(/^[#>*\-\s]+/, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/\s+/g, ' ').trim();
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

async function fetchZaobaoCloud() {
  const html = await fetchDirect('https://zaobao.com', 'https://zaobao.com');
  const today = new Date().toISOString().slice(0, 10);
  const seen = new Set();
  const links = [];
  const re = /<a\b[^>]*href=["']([^"']*\/forum\/editorial\/story[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html))) {
    let fullUrl = '';
    try { fullUrl = new URL(m[1], 'https://zaobao.com').href; } catch {}
    const title = m[2].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').replace(/^社论[:：]\s*/, '').trim();
    if (fullUrl && title.length >= 8 && !seen.has(fullUrl)) {
      seen.add(fullUrl);
      links.push({ url: fullUrl, title });
    }
  }

  const items = [];
  for (const lk of links.slice(0, 12)) {
    try {
      const detailHtml = await fetchDirect(lk.url, 'https://zaobao.com');
      const paragraphs = cleanTextToParagraphs(detailHtml, false);
      if (paragraphs.length >= 3) {
        items.push({
          id: 'zb-' + items.length + '-' + Date.now(),
          sourceId: 'zaobao',
          sourceName: '《联合早报》',
          column: '早报社论',
          author: '联合早报社论',
          title: lk.title,
          publishedAt: today,
          issueLabel: today + ' 早报社论',
          summary: paragraphs.join(' ').slice(0, 120),
          paragraphs,
          cleanHtml: paragraphs.map((p) => '<p>' + p + '</p>').join(''),
          sourceUrl: lk.url,
        });
      }
    } catch {}
  }
  return { items, mode: 'direct', linksFound: links.length };
}

async function fetchLifeweekCloud() {
  const md = await fetchViaReader('https://lifeweek.com.cn');
  const today = new Date().toISOString().slice(0, 10);
  const seen = new Set();
  const links = [];
  const re = /\[([^\]]{8,80})\]\((https?:\/\/www\.lifeweek\.com\.cn\/article\/(\d+))\)/g;
  let m;
  while ((m = re.exec(md))) {
    const title = m[1].replace(/\s+/g, ' ').trim();
    const url = m[2];
    const id = m[3];
    if (!seen.has(id)) {
      seen.add(id);
      links.push({ id, url, title });
    }
  }

  const items = [];
  for (const lk of links.slice(0, 8)) {
    try {
      const j = JSON.parse(await fetchDirect('https://lifeweek.com.cn' + lk.id, 'https://lifeweek.com.cn'));
      const mod = j.model || {};
      const paragraphs = cleanTextToParagraphs(mod.content || '', false);
      if (paragraphs.length >= 2) {
        items.push({
          id: 'lw-' + lk.id,
          sourceId: 'lifeweek',
          sourceName: '《三联生活周刊》',
          column: mod.tagName || '卷首语 · 专栏',
          author: mod.aritcleAuthors || '三联生活周刊',
          title: (mod.title || lk.title).trim(),
          publishedAt: today,
          issueLabel: today + ' 三联生活周刊',
          summary: paragraphs.join(' ').slice(0, 120),
          paragraphs,
          cleanHtml: paragraphs.map((p) => '<p>' + p + '</p>').join(''),
          sourceUrl: lk.url,
        });
        continue;
      }
    } catch {}
    try {
      const articleMd = await fetchViaReader(lk.url);
      const paragraphs = cleanTextToParagraphs(articleMd, true);
      if (paragraphs.length >= 2) {
        items.push({
          id: 'lw-' + lk.id,
          sourceId: 'lifeweek',
          sourceName: '《三联生活周刊》',
          column: '卷首语 · 专栏',
          author: '三联生活周刊',
          title: lk.title,
          publishedAt: today,
          issueLabel: today + ' 三联生活周刊',
          summary: paragraphs.join(' ').slice(0, 120),
          paragraphs,
          cleanHtml: paragraphs.map((p) => '<p>' + p + '</p>').join(''),
          sourceUrl: lk.url,
        });
      }
    } catch {}
  }
  return { items, mode: 'reader+api', linksFound: links.length };
}

async function main() {
  let prevArticles = [];
  try {
    const parsed = JSON.parse(fs.readFileSync('opinions.json', 'utf8'));
    if (Array.isArray(parsed?.articles)) prevArticles = parsed.articles;
  } catch {}

  const tasks = [
    ['zaobao', fetchZaobaoCloud],
    ['lifeweek', fetchLifeweekCloud],
  ];

  const merged = [];
  const channelStatuses = [];

  for (const [sid, fn] of tasks) {
    try {
      const res = await fn();
      const fresh = Array.isArray(res?.items) ? res.items : [];
      const oldMap = new Map(prevArticles.filter((a) => a.sourceId === sid).map((a) => [a.sourceUrl, a]));
      for (const item of fresh) oldMap.set(item.sourceUrl, item);
      const combined = Array.from(oldMap.values()).slice(0, 60);
      merged.push(...combined);
      channelStatuses.push({ sourceId: sid, ok: combined.length > 0, count: combined.length, freshCount: fresh.length, mode: res.mode });
      console.log('[' + sid + '] fresh=' + fresh.length + ', total=' + combined.length);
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
