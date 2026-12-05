import type {
  HyperTrackerHeatmap,
  HyperTrackerHeatmapBin,
  HyperTrackerOiCoin,
  HyperTrackerOiHistory,
  HyperTrackerOiHistoryPoint,
  HyperTrackerOiSnapshot,
  HyperTrackerSnapshot,
  HyperTrackerVolumeHistory,
  HyperTrackerVolumePoint,
  HyperTrackerState,
} from '../../shared/types';
import type { NetworkContext } from '../network';

export const HYPERTRACKER_BASE_URL = 'https://ht-api.coinmarketman.com';
export const HYPERLIQUID_INFO_URL = 'https://api.hyperliquid.xyz/info';
const HISTORY_DAYS = 30;
const HEATMAP_TIMEOUT_MS = 30_000;
const MAX_HISTORY_PAGES = 5;

export class HyperTrackerError extends Error {
  constructor(message: string, readonly statusCode = 502) {
    super(message);
    this.name = 'HyperTrackerError';
  }
}

export interface HyperTrackerTransport {
  fetch(url: string, init: RequestInit): Promise<Response>;
}

export interface HyperTrackerClientOptions {
  apiKey: string;
  baseUrl?: string;
  network: NetworkContext;
  getProxy: () => string;
  transport?: HyperTrackerTransport;
}

function num(value: unknown, fallback = 0): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function isoOrNull(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null;
}

function timeFrom(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function safeMessage(value: unknown): string {
  return (value instanceof Error ? value.message : String(value)).slice(0, 500);
}

function normalizeHeatmapBin(raw: unknown): HyperTrackerHeatmapBin | null {
  if (!raw || typeof raw !== 'object') return null;
  const bin = raw as Record<string, unknown>;
  const start = num(bin.priceBinStart, NaN);
  const end = num(bin.priceBinEnd, NaN);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
  return {
    priceBinIndex: Math.trunc(num(bin.priceBinIndex, 0)),
    priceBinStart: start,
    priceBinEnd: end,
    liquidationValue: Math.max(0, num(bin.liquidationValue, 0)),
    positionsCount: Math.max(0, Math.trunc(num(bin.positionsCount, 0))),
    mostImpactedSegment: bin.mostImpactedSegment === null || bin.mostImpactedSegment === undefined
      ? null
      : Math.trunc(num(bin.mostImpactedSegment, 0)),
  };
}

function normalizeOiCoin(raw: unknown): HyperTrackerOiCoin | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  const coin = typeof item.coin === 'string' ? item.coin.trim().toUpperCase() : '';
  if (!coin) return null;
  return {
    coin,
    totalValue: Math.max(0, num(item.totalValue, 0)),
    totalValueLong: Math.max(0, num(item.totalValueLong, 0)),
    totalValueShort: Math.max(0, num(item.totalValueShort, 0)),
    count: Math.max(0, Math.trunc(num(item.count, 0))),
    countLong: Math.max(0, Math.trunc(num(item.countLong, 0))),
    countShort: Math.max(0, Math.trunc(num(item.countShort, 0))),
  };
}

function normalizeOiPoint(raw: unknown): HyperTrackerOiHistoryPoint | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  const time = timeFrom(item.createdAt);
  if (time === null) return null;
  return {
    time,
    totalPositionValue: Math.max(0, num(item.totalPositionValue, 0)),
    totalPositionValueLong: Math.max(0, num(item.totalPositionValueLong, 0)),
    positionCount: Math.max(0, Math.trunc(num(item.positionCount, 0))),
  };
}

function extractHeatmapBins(body: unknown): unknown[] {
  if (Array.isArray(body)) return body;
  if (!body || typeof body !== 'object') return [];
  const object = body as Record<string, unknown>;
  if (Array.isArray(object.heatmap)) return object.heatmap;
  const data = object.data;
  if (Array.isArray(data)) return data;
  if (data && typeof data === 'object' && Array.isArray((data as Record<string, unknown>).heatmap)) {
    return (data as Record<string, unknown>).heatmap as unknown[];
  }
  return [];
}

function extractDownloadUrl(body: unknown): string | null {
  if (typeof body === 'string' && /^https:\/\//i.test(body)) return body;
  if (!body || typeof body !== 'object') return null;
  const object = body as Record<string, unknown>;
  for (const key of ['downloadUrl', 'url', 'signedUrl']) {
    if (typeof object[key] === 'string') return object[key] as string;
  }
  const data = object.data;
  if (typeof data === 'string' && /^https:\/\//i.test(data)) return data;
  return null;
}

export class HyperTrackerClient {
  private apiKey: string;
  private baseUrl: string;
  private network: NetworkContext;
  private getProxy: () => string;
  private transport: HyperTrackerTransport;

  constructor(options: HyperTrackerClientOptions) {
    this.apiKey = options.apiKey.trim();
    this.baseUrl = (options.baseUrl || HYPERTRACKER_BASE_URL).replace(/\/$/, '');
    this.network = options.network;
    this.getProxy = options.getProxy;
    this.transport = options.transport ?? {
      fetch: (url, init) => this.network.fetch(url, init),
    };
  }

  get configured(): boolean {
    return Boolean(this.apiKey);
  }

  async fetchSnapshot(coin: string): Promise<HyperTrackerSnapshot> {
    if (!this.configured) throw new HyperTrackerError('HyperTracker API Key 未配置', 503);
    const normalized = coin.toUpperCase();
    const fetchedAt = Date.now();
    const [state, markPx] = await Promise.all([
      this.fetchState(),
      this.fetchMarkPrice(normalized),
    ]);
    const [heatmap, oiOverview, oiHistory, volumeHistory] = await Promise.all([
      this.fetchHeatmap(normalized, markPx, fetchedAt, state),
      this.fetchOiOverview(fetchedAt),
      this.fetchOiHistory(normalized, fetchedAt),
      this.fetchVolumeHistory(normalized, fetchedAt),
    ]);
    const warnings: string[] = [
      'HyperTracker 清算热力图是估算数据，快照约每 25–30 分钟更新一次。',
      '热力图价格桶没有直接提供多空方向；页面按当前标记价将下方桶归为多头、上方桶归为空头。',
    ];
    if (!oiHistory.points.length) warnings.push('选定币种没有可用的 OI 历史快照。');
    if (!volumeHistory.points.length) warnings.push('Hyperliquid 没有返回可用的日交易量历史。');
    return {
      coin: normalized,
      fetchedAt,
      state,
      heatmap,
      oiOverview,
      oiHistory,
      volumeHistory,
      warnings,
    };
  }

  private async fetchState(): Promise<HyperTrackerState> {
    try {
      const body = await this.getJson('/api/external/hypertracker/state/status');
      if (!body || typeof body !== 'object') return { lastUpdate: null, nextUpdate: null, nextUpdateThreshold: null };
      const object = body as Record<string, unknown>;
      return {
        lastUpdate: isoOrNull(object.lastUpdate),
        nextUpdate: isoOrNull(object.nextUpdate),
        nextUpdateThreshold: isoOrNull(object.nextUpdateThreshold),
      };
    } catch {
      return { lastUpdate: null, nextUpdate: null, nextUpdateThreshold: null };
    }
  }

  private async fetchMarkPrice(coin: string): Promise<number> {
    this.network.updateProxy(this.getProxy());
    const response = await this.transport.fetch(HYPERLIQUID_INFO_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'allMids' }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new HyperTrackerError(`Hyperliquid 标记价格请求失败（HTTP ${response.status}）`);
    const body = (await response.json()) as Record<string, unknown>;
    const value = num(body[coin], NaN);
    if (!Number.isFinite(value) || value <= 0) {
      throw new HyperTrackerError(`Hyperliquid 没有返回 ${coin} 的标记价格`);
    }
    return value;
  }

  private async fetchHeatmap(
    coin: string,
    markPx: number,
    fetchedAt: number,
    state: HyperTrackerState,
  ): Promise<HyperTrackerHeatmap> {
    let body = await this.getJson(`/api/external/exports/coins/${encodeURIComponent(coin)}/liquidation-heatmap`);
    const downloadUrl = extractDownloadUrl(body);
    if (downloadUrl) {
      if (!/^https:\/\//i.test(downloadUrl)) {
        throw new HyperTrackerError('HyperTracker 返回了不安全的下载地址');
      }
      const response = await this.transport.fetch(downloadUrl, {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(HEATMAP_TIMEOUT_MS),
      });
      if (!response.ok) throw new HyperTrackerError(`HyperTracker 热力图下载失败（HTTP ${response.status}）`);
      body = await response.json();
    }
    const bins = extractHeatmapBins(body)
      .map(normalizeHeatmapBin)
      .filter((bin): bin is HyperTrackerHeatmapBin => Boolean(bin))
      .sort((a, b) => a.priceBinStart - b.priceBinStart);
    if (!bins.length) {
      throw new HyperTrackerError('HyperTracker 没有返回可用的清算热力图数据');
    }
    const raw = body && typeof body === 'object' ? body as Record<string, unknown> : {};
    const asOf = timeFrom(raw.createdAt)
      ?? timeFrom(state.lastUpdate)
      ?? fetchedAt;
    return {
      coin,
      markPx,
      asOf,
      fetchedAt,
      bins,
      totalLiquidationValue: bins.reduce((sum, bin) => sum + bin.liquidationValue, 0),
      totalPositions: bins.reduce((sum, bin) => sum + bin.positionsCount, 0),
      source: 'hypertracker',
      estimated: true,
      sideInferred: true,
    };
  }

  private async fetchOiOverview(fetchedAt: number): Promise<HyperTrackerOiSnapshot> {
    const body = await this.getJson('/api/external/positions/coins');
    const rows = Array.isArray(body)
      ? body
      : body && typeof body === 'object' && Array.isArray((body as Record<string, unknown>).data)
        ? (body as Record<string, unknown>).data as unknown[]
        : null;
    if (!rows) throw new HyperTrackerError('HyperTracker OI 快照格式不合法');
    const coins = rows
      .map(normalizeOiCoin)
      .filter((coin): coin is HyperTrackerOiCoin => Boolean(coin))
      .sort((a, b) => b.totalValue - a.totalValue);
    return {
      asOf: fetchedAt,
      fetchedAt,
      totalValue: coins.reduce((sum, coin) => sum + coin.totalValue, 0),
      coins,
    };
  }

  private async fetchOiHistory(coin: string, now: number): Promise<HyperTrackerOiHistory> {
    const from = now - HISTORY_DAYS * 86_400_000;
    const points: HyperTrackerOiHistoryPoint[] = [];
    const seen = new Set<number>();
    let cursor: string | null = null;
    for (let page = 0; page < MAX_HISTORY_PAGES; page++) {
      const params = new URLSearchParams({
        start: new Date(from).toISOString(),
        end: new Date(now).toISOString(),
        limit: '1000',
      });
      if (cursor) params.set('nextCursor', cursor);
      const body = await this.getJson(`/api/external/position-metrics/coin/${encodeURIComponent(coin)}?${params.toString()}`);
      if (!body || typeof body !== 'object') break;
      const object = body as Record<string, unknown>;
      const nested = object.data && typeof object.data === 'object' ? object.data as Record<string, unknown> : null;
      const metrics = Array.isArray(object.metrics)
        ? object.metrics
        : nested && Array.isArray(nested.metrics) ? nested.metrics : [];
      for (const metric of metrics) {
        const point = normalizeOiPoint(metric);
        if (point && !seen.has(point.time)) {
          seen.add(point.time);
          points.push(point);
        }
      }
      cursor = typeof object.nextCursor === 'string'
        ? object.nextCursor
        : nested && typeof nested.nextCursor === 'string' ? nested.nextCursor : null;
      if (!cursor) break;
    }
    points.sort((a, b) => a.time - b.time);
    return { coin, from, to: now, points };
  }

  private async fetchVolumeHistory(coin: string, now: number): Promise<HyperTrackerVolumeHistory> {
    const from = now - HISTORY_DAYS * 86_400_000;
    try {
      this.network.updateProxy(this.getProxy());
      const response = await this.transport.fetch(HYPERLIQUID_INFO_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          type: 'candleSnapshot',
          req: { coin, interval: '1d', startTime: from, endTime: now },
        }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const body = await response.json();
      const rows = Array.isArray(body) ? body : [];
      const points: HyperTrackerVolumePoint[] = rows
        .map((raw) => {
          if (!raw || typeof raw !== 'object') return null;
          const item = raw as Record<string, unknown>;
          const time = num(item.t, NaN);
          const close = num(item.c, NaN);
          const baseVolume = num(item.v, 0);
          if (!Number.isFinite(time) || !Number.isFinite(close) || !(baseVolume >= 0)) return null;
          return {
            time,
            volumeQuote: Math.max(0, baseVolume * close),
            tradeCount: Math.max(0, Math.trunc(num(item.n, 0))),
          };
        })
        .filter((point): point is HyperTrackerVolumePoint => Boolean(point))
        .sort((a, b) => a.time - b.time);
      return { coin, interval: '1d', from, to: now, points };
    } catch {
      return { coin, interval: '1d', from, to: now, points: [] };
    }
  }

  private async getJson(path: string, attempt = 0): Promise<unknown> {
    this.network.updateProxy(this.getProxy());
    let response: Response;
    try {
      response = await this.transport.fetch(`${this.baseUrl}${path}`, {
        headers: {
          accept: 'application/json',
          authorization: `Bearer ${this.apiKey}`,
        },
        redirect: 'follow',
        signal: AbortSignal.timeout(HEATMAP_TIMEOUT_MS),
      });
    } catch (error) {
      if (attempt < 2) {
        await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
        return this.getJson(path, attempt + 1);
      }
      throw new HyperTrackerError(`HyperTracker 请求失败：${safeMessage(error)}`);
    }
    if (response.status === 429 && attempt < 2) {
      const retryAfter = Number(response.headers.get('retry-after'));
      await new Promise((resolve) => setTimeout(resolve, (Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : 1) * 1000));
      return this.getJson(path, attempt + 1);
    }
    if (!response.ok) {
      throw new HyperTrackerError(`HyperTracker 请求失败（HTTP ${response.status}）`, response.status === 401 || response.status === 403 ? 503 : 502);
    }
    try {
      return await response.json();
    } catch (error) {
      throw new HyperTrackerError(`HyperTracker 返回内容不是 JSON：${safeMessage(error)}`);
    }
  }
}
