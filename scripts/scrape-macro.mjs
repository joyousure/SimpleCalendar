import fs from 'node:fs';

const PROTO = 'https://';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function fetchText(url, referer) {
  const headers = {
    'User-Agent': UA,
    Accept: 'text/html,application/xml,text/csv,text/plain,*/*',
    'Accept-Language': 'en-US,en;q=0.9,zh-CN;q=0.8',
  };
  if (referer) headers.Referer = referer;
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return await res.text();
}

function parseFredCsv(csvText, computeYoY = false) {
  const lines = String(csvText || '').trim().split(/\r?\n/).slice(1);
  const rawMap = new Map();
  for (const line of lines) {
    const parts = line.split(',');
    const dateStr = parts.at(0);
    const valStr = parts.at(1);
    if (dateStr && valStr && valStr !== '.') {
      const ym = dateStr.slice(0, 7);
      const val = Number(valStr);
      if (!Number.isNaN(val)) rawMap.set(ym, val);
    }
  }
  if (!computeYoY) return rawMap;

  const yoyMap = new Map();
  for (const [ym, val] of rawMap.entries()) {
    const year = Number(ym.slice(0, 4));
    const monthPart = ym.slice(4);
    const prevYm = String(year - 1) + monthPart;
    const prevVal = rawMap.get(prevYm);
    if (prevVal && prevVal !== 0) {
      const yoy = Number((((val - prevVal) / Math.abs(prevVal)) * 100).toFixed(2));
      yoyMap.set(ym, yoy);
    }
  }
  return yoyMap;
}

function decodeXmlText(str) {
  return String(str || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

async function fetchInternationalMacro() {
  const series = {};
  const sourcesUsed = new Array();

  const fredHost = PROTO + 'fred.stlouisfed.org';
  const fredTasks = new Array(
    new Array('cn_cpi_yoy', 'CPALTT01CNM659N', false),
    new Array('cn_m2_yoy', 'MYAGM2CNM189S', false),
    new Array('cn_10y_yield', 'IRLTLT01CNM156N', false),
    new Array('cn_export_yoy', 'XTEXVA01CNM667S', true),
    new Array('cn_import_yoy', 'XTIMVA01CNM667S', true)
  );

  for (const [key, fredId, needYoY] of fredTasks) {
    try {
      const csvUrl = fredHost + '/graph/fredgraph.csv?id=' + fredId;
      const csv = await fetchText(csvUrl, fredHost + '/');
      const parsed = parseFredCsv(csv, needYoY);
      if (parsed.size > 0) {
        const entries = Array.from(parsed.entries()).slice(-24);
        const obj = {};
        for (const [k, v] of entries) obj[k] = v;
        series[key] = obj;
      }
    } catch (err) {
      console.warn('[FRED] skip ' + fredId + ':', err?.message || err);
    }
  }
  if (Object.keys(series).length > 0) sourcesUsed.push('FRED/OECD');

  const headlines = new Array();
  const seenTitles = new Set();
  const gnewsBase = PROTO + 'news.google.com/rss/search?q=';
  const gnewsSuffix = '&hl=en-US&gl=US&ceid=US:en';

  const rssTasks = new Array(
    new Array('Reuters', gnewsBase + encodeURIComponent('China economy PMI OR CPI OR PBOC when:7d') + gnewsSuffix),
    new Array('Bloomberg', gnewsBase + encodeURIComponent('China macro economy Bloomberg when:7d') + gnewsSuffix),
    new Array('WSJ', PROTO + 'feeds.a.dj.com/rss/RSSMarketsMain.xml')
  );

  for (const [mediaName, rssUrl] of rssTasks) {
    try {
      const xml = await fetchText(rssUrl, PROTO + 'news.google.com/');
      const itemRe = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
      let m;
      let count = 0;
      while ((m = itemRe.exec(xml)) && count < 5) {
        const block = m.at(1) || '';
        const titleMatch = block.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
        const dateMatch = block.match(/<pubDate\b[^>]*>([\s\S]*?)<\/pubDate>/i);
        const rawTitle = decodeXmlText(titleMatch ? titleMatch.at(1) : '');
        if (rawTitle && !seenTitles.has(rawTitle)) {
          seenTitles.add(rawTitle);
          count++;
          let pubDate = new Date().toISOString().slice(0, 10);
          if (dateMatch && dateMatch.at(1)) {
            const parsedD = new Date(dateMatch.at(1).trim());
            if (!Number.isNaN(parsedD.getTime())) pubDate = parsedD.toISOString().slice(0, 10);
          }
          headlines.push({
            media: mediaName,
            title: rawTitle,
            pubDate,
          });
        }
      }
      if (count > 0) sourcesUsed.push(mediaName);
    } catch (err) {
      console.warn('[RSS] skip ' + mediaName + ':', err?.message || err);
    }
  }

  return {
    ok: Object.keys(series).length > 0 || headlines.length > 0,
    syncedAt: Date.now(),
    sourcesUsed: Array.from(new Set(sourcesUsed)),
    series,
    headlines,
  };
}

async function main() {
  let prev = { ok: false, series: {}, headlines: new Array(), sourcesUsed: new Array() };
  try {
    const parsed = JSON.parse(fs.readFileSync('macro.json', 'utf8'));
    if (parsed && typeof parsed === 'object') prev = parsed;
  } catch {}

  const fresh = await fetchInternationalMacro();
  const mergedSeries = Object.assign({}, prev.series || {});
  for (const [k, v] of Object.entries(fresh.series || {})) {
    mergedSeries[k] = Object.assign({}, mergedSeries[k] || {}, v || {});
  }

  const finalData = {
    ok: Object.keys(mergedSeries).length > 0 || fresh.headlines.length > 0,
    syncedAt: Date.now(),
    sourcesUsed: fresh.sourcesUsed.length > 0 ? fresh.sourcesUsed : (prev.sourcesUsed || new Array()),
    series: mergedSeries,
    headlines: fresh.headlines.length > 0 ? fresh.headlines : (prev.headlines || new Array()),
  };

  fs.writeFileSync('macro.json', JSON.stringify(finalData, null, 2));
  console.log('Macro synced. Sources:', finalData.sourcesUsed.join(', '), 'Headlines:', finalData.headlines.length);
}

main().catch((e) => {
  console.error('Macro scrape error:', e);
  process.exitCode = 1;
});