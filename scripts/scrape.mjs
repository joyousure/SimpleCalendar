import fs from 'node:fs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36';
const HEAD_NOISE = /^(来源|作者|原标题|发表于|发布时间|责编|编辑|校对|排版|图源|图片来源|新华社发|视觉中国)[:：]?/i;
const TAIL_STOP = /(责任编辑|【纠错】|【责任编辑|此内容为第一财经原创|第一财经广告合作|新报业媒体有限公司版权所有|MDDI\s*\(P\)|早报俱乐部|延伸阅读|相关推荐|相关阅读|阅读下一篇|上一篇[:：]|下一篇[:：]|未经授权.*禁止转载|扫一扫.*关注)/i;

async function fetchText(url, referer) {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: '*/*', ...(referer ? { Referer: referer } : {}) },
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const head = buf.subarray(0, 2048).toString('ascii');
  const m = `${res.headers.get('content-type') || ''} ${head}`.match(/charset=["']?([a-z0-9_-]+)/i);
  return new TextDecoder(m && /gb/i.test(m[1]) ? 'gb18030' : 'utf-8').decode(buf);
}

function cleanHtmlToParagraphs(html) {
  const stripped = html
    .replace(/<(script|style|nav|header|footer|aside|noscript|iframe|svg|figure|figcaption)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n');
  const blocks = stripped.match(/<(p|h2|h3|blockquote)\b[^>]*>[\s\S]*?<\/\1>/gi) || [];
  const paragraphs = [];
  const seen = new Set();
  for (const b of blocks) {
    const t = b.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
    if (!t) continue;
    if (TAIL_STOP.test(t)) break;
    if (paragraphs.length < 3 && t.length < 45 && HEAD_NOISE.test(t)) continue;
    if (t.length >= 8 && !seen.has(t)) { seen.add(t); paragraphs.push(t); }
  }
  return paragraphs;
}

async function scanLinks(listUrl, sourceId, sourceName, column, author, matchRe, excludeRe, referer) {
  const html = await fetchText(listUrl, referer);
  const today = new Date().toISOString().slice(0, 10);
  const seen = new Set();
  const items = [];
  const re = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html)) && items.length < 8) {
    let fullUrl = '';
    try { fullUrl = new URL(m[1], listUrl).href; } catch {}
    const title = m[2].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').replace(/^(?:【?瞭望评】?|社论[:：])\s*/, '').trim();
    if (!fullUrl || (excludeRe && excludeRe.test(fullUrl)) || !matchRe.test(`${fullUrl} ${title}`)) continue;
    if (title.length < 8 || seen.has(fullUrl)) continue;
    seen.add(fullUrl);
    try {
      const detailHtml = await fetchText(fullUrl, referer || listUrl);
      const paragraphs = cleanHtmlToParagraphs(detailHtml);
      if (paragraphs.length >= 2) {
        items.push({
          id: `${sourceId}-${items.length}-${Date.now()}`,
          sourceId, sourceName, column, author, title,
          publishedAt: today, issueLabel: `${today} ${column}`,
          summary: paragraphs.join(' ').slice(0, 120),
          paragraphs, cleanHtml: paragraphs.map(p => `<p>${p}</p>`).join(''),
          sourceUrl: fullUrl,
        });
      }
    } catch {}
  }
  return items;
}

async function fetchLifeweek() {
  const html = await fetchText('https://lifeweek.com.cn', 'https://lifeweek.com.cn');
  const today = new Date().toISOString().slice(0, 10);
  const ids = [...new Set([...html.matchAll(/lifeweek\.com\.cn\/article\/(\d+)/gi)].map(m => m[1]))].slice(0, 8);
  const items = [];
  for (const id of ids) {
    try {
      const j = JSON.parse(await fetchText(`https://lifeweek.com.cnapi/article/${id}`, 'https://lifeweek.com.cn'));
      const mod = j.model || {};
      const paragraphs = cleanHtmlToParagraphs(mod.content || '');
      if (paragraphs.length >= 2 && mod.title) {
        items.push({
          id: `lw-${id}`, sourceId: 'lifeweek', sourceName: '《三联生活周刊》',
          column: mod.tagName || '卷首语 · 专栏', author: mod.aritcleAuthors || '三联生活周刊',
          title: mod.title.trim(), publishedAt: today, issueLabel: `${today} 三联生活周刊`,
          summary: paragraphs.join(' ').slice(0, 120),
          paragraphs, cleanHtml: paragraphs.map(p => `<p>${p}</p>`).join(''),
          sourceUrl: `https://lifeweek.com.cnarticle/${id}`,
        });
      }
    } catch {}
  }
  return items;
}

async function fetchYicai() {
  const today = new Date().toISOString().slice(0, 10);
  let rows = [];
  try {
    const j1 = JSON.parse(await fetchText('https://yicai.com'));
    rows = (j1.data?.data || []).map(r => ({ id: r.newsid, title: r.newstitle, notes: r.newsnotes, author: r.creatername, url: `https://yicai.com{r.newsid}.html` }));
  } catch {}
  if (!rows.length) {
    const j2 = JSON.parse(await fetchText('https://yicai.com'));
    rows = (Array.isArray(j2) ? j2 : j2.data || []).map(r => ({ id: r.NewsID, title: r.NewsTitle, notes: r.NewsNotes, author: r.Author, url: (r.url || '').startsWith('http') ? r.url : `https://yicai.com${r.url || `/news/${r.NewsID}.html`}` }));
  }
  const picked = rows.filter(r => /编者按|社论|评论/.test(`${r.title || ''} ${r.notes || ''}`));
  const items = [];
  for (const r of (picked.length ? picked : rows).slice(0, 8)) {
    try {
      const paragraphs = cleanHtmlToParagraphs(await fetchText(r.url));
      if (paragraphs.length >= 2) {
        items.push({
          id: `yc-${r.id}`, sourceId: 'yicai', sourceName: '《第一财经》',
          column: '编者按 · 评论', author: r.author || '第一财经', title: r.title,
          publishedAt: today, issueLabel: `${today} 第一财经`,
          summary: (r.notes || paragraphs.join(' ')).slice(0, 120),
          paragraphs, cleanHtml: paragraphs.map(p => `<p>${p}</p>`).join(''),
          sourceUrl: r.url,
        });
      }
    } catch {}
  }
  return items;
}

let prev = { articles: [] };
try { prev = JSON.parse(fs.readFileSync('opinions.json', 'utf8')); } catch {}

const tasks = [
  ['qiushi', () => scanLinks('https://qstheory.cn', 'qiushi', '《求是》', '本刊编辑部', '本刊编辑部', /dukan\/qs\/.*c_\d+\.htm|dukan|yaowen/i)],
  ['zjxc', () => scanLinks('https://zjol.com.cn', 'zjxc', '浙江宣传', '浙江宣传', '浙江宣传', /浙江宣传|zjol\.com\.cn.*\/\d+\.html/i)],
  ['zaobao', () => scanLinks('https://zaobao.com', 'zaobao', '《联合早报》', '早报社论', '联合早报社论', /zaobao\.com\/forum\/editorial\/story/i, /\/forum\/editorial\/?$/, 'https://zaobao.com')],
  ['lifeweek', fetchLifeweek],
  ['liaowang', () => scanLinks('https://news.cn', 'liaowang', '《瞭望》', '瞭望评', '瞭望周刊社', /lw\.news\.cn.*\/c\.htm|lw\.xinhuanet\.com|瞭望评/i)],
  ['yicai', fetchYicai],
];

const results = await Promise.allSettled(tasks.map(([, fn]) => fn()));
const merged = [];
results.forEach((res, idx) => {
  const sid = tasks[idx][0];
  const fresh = res.status === 'fulfilled' && res.value.length > 0 ? res.value : [];
  merged.push(...(fresh.length ? fresh : prev.articles.filter(a => a.sourceId === sid)));
});

fs.writeFileSync('opinions.json', JSON.stringify({ ok: merged.length > 0, syncedAt: Date.now(), articles: merged }, null, 2));
console.log(`Synced ${merged.length} articles.`);