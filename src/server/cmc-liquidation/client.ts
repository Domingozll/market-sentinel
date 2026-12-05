import type {
  CmcLiquidationBucket,
  CmcLiquidationKeyLevel,
  CmcLiquidationMap,
} from '../../shared/types';
import type { NetworkContext } from '../network';

export const CMC_LIQUIDATION_BASE_URL = 'https://api.coinmarketcap.com';
export const CMC_HYPERLIQUID_EXCHANGE_ID = 8112;
export const CMC_USD_CONVERT_ID = 2781;
export const CMC_BASE_IDS: Record<string, number> = { BTC: 1, ETH: 1027, SOL: 5426 };
const REQUEST_TIMEOUT_MS = 25_000;

export class CmcLiquidationError extends Error {
  constructor(message: string, readonly statusCode = 502) {
    super(message);
    this.name = 'CmcLiquidationError';
  }
}

export interface CmcLiquidationTransport {
  fetch(url: string, init: RequestInit): Promise<Response>;
}

export interface CmcLiquidationClientOptions {
  network: NetworkContext;
  getProxy: () => string;
  transport?: CmcLiquidationTransport;
  baseUrl?: string;
}

function num(value: unknown, fallback = 0): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function nullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeBucket(raw: unknown): CmcLiquidationBucket | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  const price = num(item.price, NaN);
  const endPrice = num(item.endPrice, NaN);
  if (!Number.isFinite(price) || !Number.isFinite(endPrice)) return null;
  return {
    price,
    endPrice,
    amount: Math.max(0, num(item.amount, 0)),
    leverage: Math.max(0, Math.trunc(num(item.leverage, 0))),
    cumulative: Math.max(0, num(item.cumulative, 0)),
  };
}

function normalizeKeyLevel(raw: unknown): CmcLiquidationKeyLevel | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  const level = num(item.level, NaN);
  const notional = num(item.notional, NaN);
  if (!Number.isFinite(level) || !Number.isFinite(notional)) return null;
  return {
    level,
    distancePct: num(item.distancePct, 0),
    notional: Math.max(0, notional),
  };
}

export class CmcLiquidationClient {
  private network: NetworkContext;
  private getProxy: () => string;
  private transport: CmcLiquidationTransport;
  private baseUrl: string;

  constructor(options: CmcLiquidationClientOptions) {
    this.network = options.network;
    this.getProxy = options.getProxy;
    this.baseUrl = (options.baseUrl ?? CMC_LIQUIDATION_BASE_URL).replace(/\/$/, '');
    this.transport = options.transport ?? {
      fetch: (url, init) => this.network.fetch(url, init),
    };
  }

  supports(coin: string): boolean {
    return Boolean(CMC_BASE_IDS[coin.toUpperCase()]);
  }

  async fetchMap(coin: string): Promise<CmcLiquidationMap> {
    const normalized = coin.trim().toUpperCase();
    const baseId = CMC_BASE_IDS[normalized];
    if (!baseId) {
      throw new CmcLiquidationError(`CMC 清算地图暂不支持 ${normalized || '空'}，当前支持 BTC、ETH、SOL`, 400);
    }
    const fetchedAt = Date.now();
    const url = new URL('/data-api/v3/liquidations/map/latest', this.baseUrl);
    url.searchParams.set('exchangeId', String(CMC_HYPERLIQUID_EXCHANGE_ID));
    url.searchParams.set('baseId', String(baseId));
    url.searchParams.set('scope', 'token');
    url.searchParams.set('convertId', String(CMC_USD_CONVERT_ID));
    this.network.updateProxy(this.getProxy());
    let response: Response;
    try {
      response = await this.transport.fetch(url.toString(), {
        headers: {
          accept: 'application/json',
          'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
          referer: 'https://coinmarketcap.com/charts/liquidation-map/',
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      throw new CmcLiquidationError(`CMC 清算地图请求失败：${error instanceof Error ? error.message : String(error)}`);
    }
    if (!response.ok) {
      throw new CmcLiquidationError(`CMC 清算地图接口返回 HTTP ${response.status}`);
    }
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new CmcLiquidationError('CMC 清算地图返回了无效 JSON');
    }
    if (!body || typeof body !== 'object') throw new CmcLiquidationError('CMC 清算地图返回格式不合法');
    const payload = body as Record<string, unknown>;
    const data = payload.data;
    if (!data || typeof data !== 'object') throw new CmcLiquidationError('CMC 清算地图没有 data 字段');
    const object = data as Record<string, unknown>;
    const longBuckets = (Array.isArray(object.longBuckets) ? object.longBuckets : [])
      .map(normalizeBucket).filter((bucket): bucket is CmcLiquidationBucket => Boolean(bucket))
      .sort((a, b) => a.price - b.price);
    const shortBuckets = (Array.isArray(object.shortBuckets) ? object.shortBuckets : [])
      .map(normalizeBucket).filter((bucket): bucket is CmcLiquidationBucket => Boolean(bucket))
      .sort((a, b) => a.price - b.price);
    if (!longBuckets.length && !shortBuckets.length) {
      throw new CmcLiquidationError('CMC 没有返回可用的清算地图价格桶');
    }
    const coinInfo = object.coin && typeof object.coin === 'object' ? object.coin as Record<string, unknown> : {};
    const mark = num(object.mark, NaN);
    const asOf = num(object.asOf, NaN);
    if (!Number.isFinite(mark) || !Number.isFinite(asOf)) {
      throw new CmcLiquidationError('CMC 清算地图缺少 mark 或 asOf');
    }
    const cards = object.cards && typeof object.cards === 'object' ? object.cards as Record<string, unknown> : {};
    const priceCard = cards.price && typeof cards.price === 'object' ? cards.price as Record<string, unknown> : {};
    const keyLevels = cards.keyLevels && typeof cards.keyLevels === 'object' ? cards.keyLevels as Record<string, unknown> : {};
    const magnet = cards.largestMagnetZone && typeof cards.largestMagnetZone === 'object'
      ? cards.largestMagnetZone as Record<string, unknown>
      : null;
    const aboveBelow = cards.liquidityAboveBelow && typeof cards.liquidityAboveBelow === 'object'
      ? cards.liquidityAboveBelow as Record<string, unknown>
      : {};
    const side = magnet?.side === 'long' || magnet?.side === 'short' ? magnet.side : null;
    return {
      coin: normalized,
      symbol: typeof coinInfo.symbol === 'string' ? coinInfo.symbol : normalized,
      name: typeof coinInfo.name === 'string' ? coinInfo.name : normalized,
      mark,
      asOf,
      fetchedAt,
      change24h: nullableNumber(priceCard.change24h),
      price: num(priceCard.price, mark),
      longBuckets,
      shortBuckets,
      keyLevels: {
        shorts: normalizeKeyLevel(keyLevels.shorts),
        longs: normalizeKeyLevel(keyLevels.longs),
      },
      largestMagnetZone: magnet && side
        ? {
            side,
            level: num(magnet.level, 0),
            notional: Math.max(0, num(magnet.notional, 0)),
            chip: typeof magnet.chip === 'string' ? magnet.chip : '',
          }
        : null,
      liquidityAboveBelow: {
        above: Math.max(0, num(aboveBelow.above, 0)),
        below: Math.max(0, num(aboveBelow.below, 0)),
      },
      source: 'coinmarketcap',
      exact: true,
    };
  }
}
