import fs from 'node:fs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function fetchJson(url, referer) {
  const headers = { 'User-Agent': UA, Accept: 'application/json, text/plain, */*' };
  if (referer) headers.Referer = referer;
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return await res.json();
}

async function fetchText(url, referer) {
  const headers = { 'User-Agent': UA, Accept: 'text/html,application/xml,text/plain,*/*' };
  if (referer) headers.Referer = referer;
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return await res.text();
}

function parseFredCsv(csvText) {
  const lines = String(csvText || '').trim().split(/\r?\n/).slice(1);
  const map = new Map();
  for (const line of lines) {
    const parts = line.split(',');
    if (parts.length >= 2 && parts[1] !== '.') {
      const ym = parts[0].slice(0, 7);
      const val = Number(parts[1]);
      if (!Number.isNaN(val)) map.set(ym, val);
    }
  }
  return map;
}

async function fetchInternationalMacro() {
  const series = {};
  const sourcesUsed = new Array();

  const fredSeries = new Array(
    new Array('cn_cpi_yoy', 'CPALTT01CNM659N', 'CPI同比'),
    new Array('cn_m2_yoy', 'MYAGM2CNM189S', 'M2广义货币'),
    new Array('cn_10y_yield', 'IRLTLT01CNM156N', '10年期国债'),
    new Array('cn_export_val', 'XTEXVA01CNM667S', '出口额基准'),
    new Array('cn_import_val', 'XTIMVA01CNM667S', '进口额基准')
  );

  for (const [key, fredId] of fredSeries) {
    try {
      const csv = await fetchText('https://stlouisfed.org' + fredId, 'https://stlouisfed.org');
      const parsed = parseFredCsv(csv);
      if (parsed.size > 0) {
        const entries = Array.from(parsed.entries()).slice(-18);
        const obj = {};
        for (const [k, v] of entries) obj[k] = v;
        series[key] = obj;
      }
    } catch {}
  }
  if (Object.keys(series).length > 0) sourcesUsed.push('FRED/OECD');

  const headlines = new Array();
  const rssList = new Array(
    new Array('Reuters', 'https://google.com'),
    new Array('Bloomberg', 'https://google.com'),
    new Array('WSJ', 'https://dj.com')
  );

  for (const [mediaName, rssUrl] of rssList) {
    try {
      const xml = await fetchText(rssUrl, 'https://google.com');
      const itemRe = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
      let m;
      let count = 0;
      while ((m = itemRe.exec(xml)) && count < 4) {
        const titleMatch = m[1].match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
        const dateMatch = m[1].match(/<pubDate\b[^>]*>([\s\S]*?)<\/pubDate>/i);
        const rawTitle = (titleMatch ? titleMatch[1] : '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, '').trim();
        if (rawTitle) {
          count++;
          headlines.push({
            media: mediaName,
            title: rawTitle,
            pubDate: dateMatch ? new Date(dateMatch[1]).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10),
          });
        }
      }
      if (count > 0) sourcesUsed.push(mediaName);
    } catch {}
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
  let prev = { ok: false, series: {}, headlines: [] };
  try {
    prev = JSON.parse(fs.readFileSync('macro.json', 'utf8'));
  } catch {}

  const fresh = await fetchInternationalMacro();
  const mergedSeries = Object.assign({}, prev.series || {}, fresh.series || {});
  const finalData = {
    ok: Object.keys(mergedSeries).length > 0 || fresh.headlines.length > 0,
    syncedAt: Date.now(),
    sourcesUsed: fresh.sourcesUsed.length > 0 ? fresh.sourcesUsed : (prev.sourcesUsed || []),
    series: mergedSeries,
    headlines: fresh.headlines.length > 0 ? fresh.headlines : (prev.headlines || []),
  };

  fs.writeFileSync('macro.json', JSON.stringify(finalData, null, 2));
  console.log('Macro synced. Sources:', finalData.sourcesUsed.join(', '), 'Headlines:', finalData.headlines.length);
}

main().catch((e) => {
  console.error('Macro scrape error:', e);
});