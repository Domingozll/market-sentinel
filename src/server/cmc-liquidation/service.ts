import type { CmcLiquidationMap, CmcLiquidationStatus } from '../../shared/types';
import type { Store } from '../store';
import { CMC_BASE_IDS, CmcLiquidationError, type CmcLiquidationClient } from './client';

export class CmcLiquidationService {
  private client: CmcLiquidationClient;
  private store: Store;
  private coins: string[];
  private lastError: string | null = null;
  private inflight = new Map<string, Promise<CmcLiquidationMap>>();

  constructor(options: { client: CmcLiquidationClient; store: Store; coins: string[] }) {
    this.client = options.client;
    this.store = options.store;
    this.coins = (options.coins.length ? options.coins : ['ETH', 'SOL', 'BTC'])
      .map((coin) => coin.toUpperCase())
      .filter((coin, index, all) => all.indexOf(coin) === index);
  }

  getCoins(): string[] {
    return [...this.coins];
  }

  getSnapshot(coin: string): CmcLiquidationMap | null {
    const normalized = this.normalizeCoin(coin, false);
    return this.store.getCmcLiquidationSnapshot(normalized);
  }

  getStatus(coin?: string): CmcLiquidationStatus {
    const normalized = coin ? this.normalizeCoin(coin, false) : null;
    const snapshot = normalized
      ? this.store.getCmcLiquidationSnapshot(normalized)
      : this.coins.map((item) => this.store.getCmcLiquidationSnapshot(item))
        .filter((item): item is CmcLiquidationMap => Boolean(item))
        .sort((a, b) => b.fetchedAt - a.fetchedAt)[0] ?? null;
    return {
      supported: normalized ? Boolean(CMC_BASE_IDS[normalized]) : true,
      coins: [...this.coins],
      hasSnapshot: Boolean(snapshot),
      lastRefreshAt: snapshot?.fetchedAt ?? null,
      lastError: this.lastError,
    };
  }

  refresh(coin: string): Promise<CmcLiquidationMap> {
    const normalized = this.normalizeCoin(coin, true);
    const current = this.inflight.get(normalized);
    if (current) return current;
    const promise = this.client.fetchMap(normalized)
      .then((snapshot) => {
        this.store.saveCmcLiquidationSnapshot(snapshot);
        this.lastError = null;
        return snapshot;
      })
      .catch((error: unknown) => {
        this.lastError = error instanceof Error ? error.message : String(error);
        throw error;
      })
      .finally(() => { this.inflight.delete(normalized); });
    this.inflight.set(normalized, promise);
    return promise;
  }

  private normalizeCoin(coin: string, strict: boolean): string {
    const normalized = String(coin ?? '').trim().toUpperCase();
    if (!this.coins.includes(normalized) || (strict && !CMC_BASE_IDS[normalized])) {
      if (strict) {
        throw new CmcLiquidationError(`CMC 清算地图暂不支持 ${normalized || '空'}，当前支持 BTC、ETH、SOL`, 400);
      }
    }
    return normalized;
  }
}
