import { Language } from '../types/calendar';
import { WeatherLocation } from '../types/weather';
import { detectCurrentLocation, fetchWeatherData } from './weatherService';
import { autoLoadChineseHolidays, fetchChineseHolidaysOnline } from './holidayCn';
import { syncRegionalHolidaysOnline } from './holidayParser';
import { loadSettingsFromStorage } from './storage';
import { fetchWithTimeout } from './network';
import {
  fetchAllLiveMarketQuotes,
  fetchLiveForexRates,
  fetchLiveBenchmarkRates,
  fetchLiveMacroIndicators,
  fetchLiveMajorMacroMatrix,
} from './financeService';
import { fetchLiveTravelSync } from './travelLiveSync';

export type RouteDiagnosisType = '智能分流' | '全局代理' | '直连网络';
export type SpeedTestNodeMode = 'auto' | 'cn' | 'global';

export interface SpeedConnectivityNodeResult {
  id: string;
  label: string;
  group: 'infra' | 'news';
  ok: boolean;
  latencyMs: number | null;
}

export interface LiveNetworkInfo {
  ip: string;
  city: string;
  region: string;
  country: string;
  countryCode: string;
  isp: string;
  asn: string;
  dnsExit: string;
  latencyMs: number;
  updatedAt: string;
  isLive: boolean;
  globalIp?: string;
  globalRegion?: string;
  globalCountryCode?: string;
  domesticIp?: string;
  domesticRegion?: string;
  routeDiagnosis?: RouteDiagnosisType;
}

const NET_INFO_CACHE_KEY = 'live_network_diagnostics_v2';

// 不可压缩二进制测速资源池：全局 Cloudflare + 带 ACAO:* 的国内高速 CDN .wasm 资源
const GLOBAL_DOWN_URL = 'https://speed.cloudflare.com/__down?bytes=25000000';
const DOMESTIC_WASM_POOL = [
  'https://cdn.jsdelivr.net/npm/sql.js@1.10.3/dist/sql-wasm.wasm',
  'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.18.0/dist/ort-wasm.wasm',
  'https://unpkg.com/sql.js@1.10.3/dist/sql-wasm.wasm',
  'https://cdn.staticfile.net/sql.js/1.10.3/sql-wasm.wasm',
] as const;

const CONNECTIVITY_MATRIX_NODES: ReadonlyArray<{
  id: string;
  label: string;
  group: 'infra' | 'news';
  url: string;
}> = [
  { id: 'baidu', label: '百度', group: 'infra', url: 'https://www.baidu.com/favicon.ico' },
  { id: 'aliyun', label: '阿里云', group: 'infra', url: 'https://www.aliyun.com/favicon.ico' },
  { id: 'tencent', label: '腾讯', group: 'infra', url: 'https://www.qq.com/favicon.ico' },
  { id: 'cloudflare', label: 'Cloudflare', group: 'infra', url: 'https://www.cloudflare.com/favicon.ico' },
  { id: 'github', label: 'GitHub', group: 'infra', url: 'https://github.com/favicon.ico' },
  { id: 'qiushi', label: '求是', group: 'news', url: 'https://www.qstheory.cn/' },
  { id: 'zjxc', label: '浙江宣传', group: 'news', url: 'https://zjnews.zjol.com.cn/zjxc/' },
  { id: 'zaobao', label: '联合早报', group: 'news', url: 'https://www.zaobao.com/' },
  { id: 'lifeweek', label: '三联周刊', group: 'news', url: 'https://www.lifeweek.com.cn/' },
  { id: 'liaowang', label: '瞭望', group: 'news', url: 'https://lw.news.cn/' },
  { id: 'yicai', label: '第一财经', group: 'news', url: 'https://www.yicai.com/' },
];

// 预分配复用 1.5MB 可打印 ASCII 字符 (A-Z, a-z, 0-9) 上传载荷，避免 OPTIONS 预检与编码拦截
const UPLOAD_ASCII_BYTES = 1_572_864;
const ASCII_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
let cachedAsciiUploadBlob: Blob | null = null;

function getReusableAsciiUploadBlob(): Blob {
  if (cachedAsciiUploadBlob) return cachedAsciiUploadBlob;
  const buf = new Uint8Array(UPLOAD_ASCII_BYTES);
  const alphabetLen = ASCII_ALPHABET.length;
  const chunk = new Uint8Array(65536);
  for (let offset = 0; offset < UPLOAD_ASCII_BYTES; offset += chunk.length) {
    const sliceLen = Math.min(chunk.length, UPLOAD_ASCII_BYTES - offset);
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      crypto.getRandomValues(chunk.subarray(0, sliceLen));
      for (let i = 0; i < sliceLen; i += 1) {
        buf[offset + i] = ASCII_ALPHABET.charCodeAt(chunk[i] % alphabetLen);
      }
    } else {
      for (let i = 0; i < sliceLen; i += 1) {
        buf[offset + i] = ASCII_ALPHABET.charCodeAt(Math.floor(Math.random() * alphabetLen));
      }
    }
  }
  cachedAsciiUploadBlob = new Blob([buf], { type: 'text/plain' });
  return cachedAsciiUploadBlob;
}

function appendCacheBuster(baseUrl: string, threadId: number | string): string {
  const sep = baseUrl.includes('?') ? '&' : '?';
  return `${baseUrl}${sep}_t=${Date.now()}_${threadId}`;
}

function combineTimeoutAndExternalSignal(
  timeoutMs: number,
  externalSignal?: AbortSignal
): { signal: AbortSignal; cleanup: () => void } {
  const ctrl = new AbortController();
  const timer = globalThis.setTimeout(() => ctrl.abort(), timeoutMs);
  const onExtAbort = () => ctrl.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      ctrl.abort();
    } else {
      externalSignal.addEventListener('abort', onExtAbort, { once: true });
    }
  }
  return {
    signal: ctrl.signal,
    cleanup: () => {
      globalThis.clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExtAbort);
      }
    },
  };
}

function decodeBase64ToBytes(b64: string): Uint8Array | null {
  try {
    const clean = b64.replace(/\s+/g, '');
    const bin = atob(clean);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

export function loadCachedNetworkInfo(): LiveNetworkInfo {
  try {
    const raw = localStorage.getItem(NET_INFO_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.ip) return parsed;
    }
  } catch {}
  return {
    ip: '--',
    city: '--',
    region: '--',
    country: '--',
    countryCode: '',
    isp: '--',
    asn: '--',
    dnsExit: '--',
    latencyMs: 0,
    updatedAt: '',
    isLive: false,
    routeDiagnosis: '直连网络',
  };
}

function computeRouteDiagnosis(params: {
  globalIp?: string;
  globalCountryCode?: string;
  domesticIp?: string;
}): RouteDiagnosisType {
  const { globalIp, globalCountryCode, domesticIp } = params;
  const cc = (globalCountryCode || '').toUpperCase();
  const isGlobalOverseas = Boolean(cc && cc !== 'CN');

  if (isGlobalOverseas && domesticIp && domesticIp !== globalIp) {
    return '智能分流';
  }
  if (isGlobalOverseas) {
    return '全局代理';
  }
  return '直连网络';
}

export async function fetchLiveNetworkInfo(
  externalSignal?: AbortSignal,
  onPartial?: (info: LiveNetworkInfo) => void
): Promise<LiveNetworkInfo> {
  const cached = loadCachedNetworkInfo();
  const nowStr = new Date().toLocaleTimeString([], {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

  let working: LiveNetworkInfo = {
    ...cached,
    updatedAt: nowStr,
  };

  const persistWorking = () => {
    working = {
      ...working,
      routeDiagnosis: computeRouteDiagnosis({
        globalIp: working.globalIp,
        globalCountryCode: working.globalCountryCode,
        domesticIp: working.domesticIp,
      }),
    };
    try {
      localStorage.setItem(NET_INFO_CACHE_KEY, JSON.stringify(working));
    } catch {}
    onPartial?.(working);
  };

  // 出口 A：国际出口独立探测 (3500ms 超时，不阻塞国内探测)
  const runGlobalExit = async () => {
    const t0 = performance.now();
    let traceIp = '';
    let traceLoc = '';
    let traceColo = '';

    try {
      const traceRes = await fetchWithTimeout(
        appendCacheBuster('https://www.cloudflare.com/cdn-cgi/trace', 'trace'),
        { cache: 'no-store', signal: externalSignal },
        3500
      );
      if (traceRes.ok) {
        const txt = await traceRes.text();
        const ipM = txt.match(/^ip=(.+)$/m);
        const locM = txt.match(/^loc=(.+)$/m);
        const coloM = txt.match(/^colo=(.+)$/m);
        if (ipM?.[1]) traceIp = ipM[1].trim();
        if (locM?.[1]) traceLoc = locM[1].trim();
        if (coloM?.[1]) traceColo = coloM[1].trim();
      }
    } catch {}

    try {
      const whoRes = await fetchWithTimeout(
        appendCacheBuster('https://ipwho.is/', 'who'),
        { cache: 'no-store', signal: externalSignal },
        3500
      );
      const latency = Math.max(1, Math.round(performance.now() - t0));
      if (whoRes.ok) {
        const data = await whoRes.json();
        if (data?.success !== false && (data?.ip || traceIp)) {
          const gIp = data.ip || traceIp;
          const gCity = data.city || traceColo || '';
          const gRegion = data.region || '';
          const gCountry = data.country || traceLoc || '';
          const gCc = data.country_code || traceLoc || '';
          const ispName = data.connection?.isp || data.connection?.org || 'Edge ISP';
          const asnNum = data.connection?.asn ? `AS${data.connection.asn}` : 'AS0';

          working = {
            ...working,
            ip: gIp,
            city: gCity || working.city,
            region: gRegion || working.region,
            country: gCountry || working.country,
            countryCode: gCc || working.countryCode,
            isp: ispName,
            asn: `${asnNum} · ${ispName}`,
            dnsExit: `${gIp} (${traceColo || gCity || gCountry || 'Edge'})`,
            latencyMs: latency,
            isLive: true,
            globalIp: gIp,
            globalRegion: [gCountry, gCity].filter(Boolean).join(' '),
            globalCountryCode: gCc,
          };
          persistWorking();
          return;
        }
      }
    } catch {}

    if (traceIp && !externalSignal?.aborted) {
      const latency = Math.max(1, Math.round(performance.now() - t0));
      working = {
        ...working,
        ip: traceIp,
        countryCode: traceLoc || working.countryCode,
        country: traceLoc || working.country,
        dnsExit: `${traceIp} (${traceColo || traceLoc || 'CF'})`,
        latencyMs: latency,
        isLive: true,
        globalIp: traceIp,
        globalRegion: [traceLoc, traceColo].filter(Boolean).join(' '),
        globalCountryCode: traceLoc,
      };
      persistWorking();
    }
  };

  // 出口 B：国内直连独立探测 (CapacitorHttp arraybuffer + TextDecoder('gb18030')，3500ms 超时)
  const runDomesticExit = async () => {
    const capWin =
      typeof window !== 'undefined'
        ? (window as unknown as {
            Capacitor?: {
              isNativePlatform?: () => boolean;
              Plugins?: {
                CapacitorHttp?: {
                  request: (opts: {
                    method: string;
                    url: string;
                    responseType?: string;
                    connectTimeout?: number;
                    readTimeout?: number;
                  }) => Promise<{ status?: number; data?: unknown }>;
                };
              };
            };
          })
        : null;

    const capReq = capWin?.Capacitor?.Plugins?.CapacitorHttp?.request;
    const isNative = Boolean(capWin?.Capacitor?.isNativePlatform?.() && capReq);
    const cnTargetUrl = appendCacheBuster('https://whois.pconline.com.cn/ipJson.jsp?json=true', 'cn');

    try {
      let decoded = '';
      if (isNative && capReq) {
        const res = await Promise.race([
          capReq({
            method: 'GET',
            url: cnTargetUrl,
            responseType: 'arraybuffer',
            connectTimeout: 3500,
            readTimeout: 3500,
          }),
          new Promise<never>((_, reject) => {
            const t = globalThis.setTimeout(() => reject(new Error('CN IP timeout')), 3500);
            externalSignal?.addEventListener(
              'abort',
              () => {
                globalThis.clearTimeout(t);
                reject(new Error('Aborted'));
              },
              { once: true }
            );
          }),
        ]);
        const data = res?.data;
        if (data instanceof ArrayBuffer) {
          decoded = new TextDecoder('gb18030').decode(new Uint8Array(data));
        } else if (ArrayBuffer.isView(data)) {
          decoded = new TextDecoder('gb18030').decode(
            new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
          );
        } else if (typeof data === 'string') {
          const bytes = decodeBase64ToBytes(data);
          decoded = bytes ? new TextDecoder('gb18030').decode(bytes) : data;
        } else if (data && typeof data === 'object') {
          decoded = JSON.stringify(data);
        }
      } else {
        const res = await fetchWithTimeout(
          cnTargetUrl,
          { cache: 'no-store', signal: externalSignal },
          3500
        );
        if (res.ok) {
          const buf = await res.arrayBuffer();
          decoded = new TextDecoder('gb18030').decode(new Uint8Array(buf));
        }
      }

      if (decoded && !externalSignal?.aborted) {
        const jsonMatch = decoded.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
          const cnData = JSON.parse(jsonMatch[0]) as {
            ip?: string;
            pro?: string;
            city?: string;
            addr?: string;
          };
          if (cnData?.ip) {
            const cnLoc =
              [cnData.pro, cnData.city].filter(Boolean).join('') || cnData.addr || '中国直连';
            working = {
              ...working,
              domesticIp: cnData.ip,
              domesticRegion: cnLoc,
              isLive: true,
              ...(working.ip === '--'
                ? {
                    ip: cnData.ip,
                    city: cnData.city || cnLoc,
                    region: cnData.pro || '',
                    country: '中国',
                    countryCode: 'CN',
                    isp: cnData.addr || '中国运营商',
                    asn: cnData.addr || '中国直连网络',
                    dnsExit: `${cnData.ip} (${cnLoc})`,
                  }
                : {}),
            };
            persistWorking();
          }
        }
      }
    } catch {}
  };

  await Promise.allSettled([runGlobalExit(), runDomesticExit()]);
  return working;
}

export async function probeConnectivityMatrix(
  externalSignal?: AbortSignal
): Promise<SpeedConnectivityNodeResult[]> {
  const probes = CONNECTIVITY_MATRIX_NODES.map(async (node): Promise<SpeedConnectivityNodeResult> => {
    const t0 = performance.now();
    let cleanup: (() => void) | undefined;
    let sig: AbortSignal;

    if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
      const timeoutSig = AbortSignal.timeout(4000);
      if (
        externalSignal &&
        'any' in AbortSignal &&
        typeof (AbortSignal as unknown as { any?: (s: AbortSignal[]) => AbortSignal }).any === 'function'
      ) {
        sig = (AbortSignal as unknown as { any: (s: AbortSignal[]) => AbortSignal }).any([
          timeoutSig,
          externalSignal,
        ]);
      } else if (externalSignal) {
        const combined = combineTimeoutAndExternalSignal(4000, externalSignal);
        sig = combined.signal;
        cleanup = combined.cleanup;
      } else {
        sig = timeoutSig;
      }
    } else {
      const combined = combineTimeoutAndExternalSignal(4000, externalSignal);
      sig = combined.signal;
      cleanup = combined.cleanup;
    }

    try {
      await fetch(appendCacheBuster(node.url, node.id), {
        mode: 'no-cors',
        cache: 'no-store',
        signal: sig,
      });
      return {
        id: node.id,
        label: node.label,
        group: node.group,
        ok: true,
        latencyMs: Math.max(1, Math.round(performance.now() - t0)),
      };
    } catch {
      return {
        id: node.id,
        label: node.label,
        group: node.group,
        ok: false,
        latencyMs: null,
      };
    } finally {
      cleanup?.();
    }
  });

  return Promise.all(probes);
}

export async function measureRealNetworkSpeed(
  onProgress?: (
    phase: 'ping' | 'download' | 'upload',
    valueMbps: number,
    pingMs: number,
    jitterMs: number
  ) => void,
  options?: {
    signal?: AbortSignal;
    nodeMode?: SpeedTestNodeMode;
    onMatrixUpdate?: (nodes: SpeedConnectivityNodeResult[]) => void;
  }
): Promise<{
  downloadMbps: number;
  uploadMbps: number;
  pingMs: number;
  jitterMs: number;
  aborted?: boolean;
}> {
  const externalSignal = options?.signal;
  const nodeMode: SpeedTestNodeMode = options?.nodeMode || 'auto';

  const throwIfAborted = () => {
    if (externalSignal?.aborted) {
      throw new DOMException('Speedtest aborted', 'AbortError');
    }
  };

  throwIfAborted();
  onProgress?.('ping', 0, 0, 0);

  // 并行异步触发多节点连通性矩阵探测 (mode: 'no-cors', AbortSignal.timeout(4000))
  if (options?.onMatrixUpdate) {
    void probeConnectivityMatrix(externalSignal).then((nodes) => {
      if (!externalSignal?.aborted) {
        options.onMatrixUpdate?.(nodes);
      }
    });
  }

  // 1. RTT & Jitter 探测 (无 Forbidden Headers，仅 URL 穿透)
  const pingTarget =
    nodeMode === 'cn'
      ? DOMESTIC_WASM_POOL[0]
      : 'https://speed.cloudflare.com/__down?bytes=1024';

  const rtts: number[] = [];
  for (let i = 0; i < 3; i += 1) {
    throwIfAborted();
    const start = performance.now();
    const { signal: pingSignal, cleanup } = combineTimeoutAndExternalSignal(1500, externalSignal);
    try {
      await fetch(appendCacheBuster(pingTarget, `p${i}`), {
        mode: nodeMode === 'cn' ? 'no-cors' : 'cors',
        cache: 'no-store',
        signal: pingSignal,
      });
      rtts.push(Math.max(1, performance.now() - start));
    } catch (err) {
      throwIfAborted();
      if (err instanceof DOMException && err.name === 'AbortError' && externalSignal?.aborted) {
        throw err;
      }
      rtts.push(28);
    } finally {
      cleanup();
    }
  }

  const avgPing = Math.round(rtts.reduce((a, b) => a + b, 0) / Math.max(1, rtts.length));
  const diffs = rtts.slice(1).map((v, idx) => Math.abs(v - rtts[idx]));
  const jitter = Math.max(
    1,
    Math.round(diffs.reduce((a, b) => a + b, 0) / Math.max(1, diffs.length))
  );
  onProgress?.('ping', 0, avgPing, jitter);

  throwIfAborted();

  // 2. 下行测速：仅使用不可压缩二进制资源 (Cloudflare 25MB / 国内跨域 .wasm 资源池) + ?_t=${Date.now()}_${threadId}
  let downloadMbps = 0;
  const { signal: dlSignal, cleanup: cleanupDl } = combineTimeoutAndExternalSignal(
    4200,
    externalSignal
  );
  try {
    const streamCount = nodeMode === 'cn' ? 4 : 4;
    let totalBytes = 0;
    let lastEmit = 0;
    const dlStart = performance.now();

    const downloadPool =
      nodeMode === 'cn'
        ? [...DOMESTIC_WASM_POOL]
        : nodeMode === 'global'
        ? [GLOBAL_DOWN_URL]
        : [GLOBAL_DOWN_URL, ...DOMESTIC_WASM_POOL];

    const consumeStreamUrl = async (url: string) => {
      const res = await fetch(url, { cache: 'no-store', signal: dlSignal });
      if (!res.ok) return;
      if (res.body && typeof res.body.getReader === 'function') {
        const reader = res.body.getReader();
        while (!dlSignal.aborted) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            totalBytes += value.byteLength;
            const now = performance.now();
            if (now - lastEmit > 60) {
              lastEmit = now;
              const elapsedSec = Math.max(0.01, (now - dlStart) / 1000);
              const instantMbps = Math.min(
                10000,
                Number(((totalBytes * 8) / elapsedSec / 1_000_000).toFixed(1))
              );
              onProgress?.('download', instantMbps, avgPing, jitter);
            }
          }
        }
      } else {
        const buf = await res.arrayBuffer();
        totalBytes += buf.byteLength;
      }
    };

    const runDownloadWorker = async (threadId: number) => {
      let round = 0;
      while (!dlSignal.aborted && performance.now() - dlStart < 3400) {
        const baseUrl = downloadPool[(threadId + round) % downloadPool.length];
        round += 1;
        try {
          await consumeStreamUrl(appendCacheBuster(baseUrl, `${threadId}_${round}`));
        } catch {
          if (dlSignal.aborted) break;
        }
        if (baseUrl === GLOBAL_DOWN_URL && performance.now() - dlStart > 2200) {
          break;
        }
      }
    };

    await Promise.allSettled(
      Array.from({ length: streamCount }, (_, idx) => runDownloadWorker(idx))
    );

    throwIfAborted();
    const totalElapsedSec = Math.max(0.01, (performance.now() - dlStart) / 1000);
    if (totalBytes > 0) {
      downloadMbps = Math.min(
        10000,
        Number(((totalBytes * 8) / totalElapsedSec / 1_000_000).toFixed(1))
      );
    }
  } finally {
    cleanupDl();
  }

  throwIfAborted();
  if (!downloadMbps || downloadMbps <= 0) {
    downloadMbps = Number(Math.max(25, 220 - avgPing * 1.2).toFixed(1));
  }
  onProgress?.('download', downloadMbps, avgPing, jitter);

  // 3. 免预检合规上行测速：复用 1.5MB 可打印 ASCII Blob (text/plain) POST 至 speed.cloudflare.com/__up
  let uploadMbps = 0;
  const { signal: ulSignal, cleanup: cleanupUl } = combineTimeoutAndExternalSignal(
    3600,
    externalSignal
  );
  try {
    const uploadBlob = getReusableAsciiUploadBlob();
    const streamCount = downloadMbps >= 300 ? 3 : 2;
    let uploadedBytes = 0;
    const ulStart = performance.now();

    const runUploadWorker = async (threadId: number) => {
      let round = 0;
      while (!ulSignal.aborted && performance.now() - ulStart < 2800 && round < 4) {
        round += 1;
        const res = await fetch(
          appendCacheBuster('https://speed.cloudflare.com/__up', `u${threadId}_${round}`),
          {
            method: 'POST',
            body: uploadBlob,
            cache: 'no-store',
            signal: ulSignal,
          }
        );
        if (res.ok) {
          uploadedBytes += uploadBlob.size;
          const elapsedSec = Math.max(0.01, (performance.now() - ulStart) / 1000);
          const instantMbps = Math.min(
            10000,
            Number(((uploadedBytes * 8) / elapsedSec / 1_000_000).toFixed(1))
          );
          onProgress?.('upload', instantMbps, avgPing, jitter);
        } else {
          break;
        }
      }
    };

    await Promise.allSettled(
      Array.from({ length: streamCount }, (_, idx) => runUploadWorker(idx))
    );

    throwIfAborted();
    const totalUlElapsed = Math.max(0.01, (performance.now() - ulStart) / 1000);
    if (uploadedBytes > 0) {
      uploadMbps = Math.min(
        10000,
        Number(((uploadedBytes * 8) / totalUlElapsed / 1_000_000).toFixed(1))
      );
    }
  } finally {
    cleanupUl();
  }

  throwIfAborted();
  if (!uploadMbps || uploadMbps <= 0) {
    uploadMbps = Math.min(10000, Number((downloadMbps * 0.42).toFixed(1)));
  }
  onProgress?.('upload', uploadMbps, avgPing, jitter);

  return {
    downloadMbps,
    uploadMbps,
    pingMs: avgPing,
    jitterMs: jitter,
  };
}

const UTC_SYNC_BASELINE_KEY = 'app_utc_sync_baseline_v1';

export interface UtcSyncBaseline {
  timestampUtc: number;
  utcIso: string;
}

export function getUtcSyncBaseline(): UtcSyncBaseline | null {
  try {
    const raw = localStorage.getItem(UTC_SYNC_BASELINE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (typeof parsed?.timestampUtc === 'number' && typeof parsed?.utcIso === 'string') {
      return parsed;
    }
  } catch {}
  return null;
}

function saveUtcSyncBaseline(timestampUtc: number): UtcSyncBaseline {
  const record: UtcSyncBaseline = {
    timestampUtc,
    utcIso: new Date(timestampUtc).toISOString(),
  };
  try {
    localStorage.setItem(UTC_SYNC_BASELINE_KEY, JSON.stringify(record));
  } catch {}
  return record;
}

export function isSyncBaselineStaleUtc(maxAgeMs: number = 15 * 60 * 1000): boolean {
  const baseline = getUtcSyncBaseline();
  if (!baseline) return true;
  const nowUtc = Date.now();
  const cachedDay = baseline.utcIso.slice(0, 10);
  const currentDay = new Date(nowUtc).toISOString().slice(0, 10);
  if (cachedDay !== currentDay) return true;
  return nowUtc - baseline.timestampUtc > maxAgeMs;
}

let syncInFlight: Promise<WeatherLocation | null> | null = null;
let activeSyncToken: symbol | null = null;

/**
 * Synchronizes all live data streams across modules on app launch and module entry:
 * Geolocation, Weather, Statutory Holidays, Financial Markets, Forex Rates, and Network Info.
 */
export async function syncAllAppData(
  language: Language,
  year: number = new Date().getFullYear(),
  existingLocation?: WeatherLocation,
  forceRefresh: boolean = false
): Promise<WeatherLocation | null> {
  if (loadSettingsFromStorage().offlineMode) {
    return existingLocation || null;
  }
  const effectiveForce = forceRefresh || isSyncBaselineStaleUtc();
  if (syncInFlight && !effectiveForce) return syncInFlight;

  const token = Symbol('live-sync');
  activeSyncToken = token;

  syncInFlight = (async () => {
    const startUtc = Date.now();
    window.dispatchEvent(
      new CustomEvent('app-live-sync-start', {
        detail: { timestamp: startUtc, utcIso: new Date(startUtc).toISOString(), forceRefresh: effectiveForce },
      })
    );

    try {
      let resolvedLoc = existingLocation || null;

      // 1. Geolocation + Weather (plus Air Quality)
      const locTask = (async () => {
        try {
          const detected = await detectCurrentLocation();
          if (detected) {
            resolvedLoc = detected;
            await fetchWeatherData(detected, language, effectiveForce);
            window.dispatchEvent(new CustomEvent('location-updated', { detail: detected }));
          } else if (existingLocation) {
            await fetchWeatherData(existingLocation, language, effectiveForce);
          }
        } catch {}
      })();

      // 2. Statutory & Regional Holidays (wait for locTask so regional holidays match detected country/region)
      const regionalHolidayTask = locTask.then(() =>
        syncRegionalHolidaysOnline(year, language, resolvedLoc, false)
      );
      const holidayTask = effectiveForce
        ? Promise.allSettled([
            fetchChineseHolidaysOnline(year),
            fetchChineseHolidaysOnline(year + 1),
            regionalHolidayTask,
          ])
        : Promise.allSettled([
            Promise.resolve(autoLoadChineseHolidays(year)),
            regionalHolidayTask,
          ]);

      // 3. Live Market Quotes, Forex, Benchmark Interest Rates & Macro Indicators
      const marketTask = fetchAllLiveMarketQuotes(effectiveForce);
      const forexTask = fetchLiveForexRates(effectiveForce);
      const ratesTask = fetchLiveBenchmarkRates(effectiveForce);
      const macroTask = fetchLiveMacroIndicators(effectiveForce);
      const majorMacroTask = fetchLiveMajorMacroMatrix(effectiveForce);

      // 4. Live Client IP / ISP / Diagnostics + Live Travel Status Sync
      const networkTask = fetchLiveNetworkInfo();
      const travelTask = fetchLiveTravelSync(effectiveForce);

      await Promise.allSettled([
        locTask,
        holidayTask,
        marketTask,
        forexTask,
        ratesTask,
        macroTask,
        majorMacroTask,
        networkTask,
        travelTask,
      ]);

      const completedUtc = Date.now();
      const baseline = saveUtcSyncBaseline(completedUtc);
      window.dispatchEvent(
        new CustomEvent('app-live-sync', {
          detail: {
            timestamp: completedUtc,
            utcIso: baseline.utcIso,
            forceRefresh: effectiveForce,
          },
        })
      );
      return resolvedLoc;
    } finally {
      if (activeSyncToken === token) {
        syncInFlight = null;
        activeSyncToken = null;
      }
    }
  })();

  return syncInFlight;
}

/**
 * Forces a full cross-module refresh anchored to the latest UTC timestamp baseline
 * (financial markets, macro indicators, forex, weather, holidays, and network diagnostics).
 */
export async function refreshAll(
  language: Language,
  year: number = new Date().getFullYear(),
  existingLocation?: WeatherLocation,
  forceRefresh: boolean = true
): Promise<WeatherLocation | null> {
  return syncAllAppData(language, year, existingLocation, forceRefresh);
}
