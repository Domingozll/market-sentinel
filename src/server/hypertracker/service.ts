import type { HyperTrackerSnapshot, HyperTrackerStatus } from '../../shared/types';
import type { Store } from '../store';
import { HyperTrackerError, type HyperTrackerClient } from './client';

export class HyperTrackerService {
  private client: HyperTrackerClient;
  private store: Store;
  private coins: string[];
  private lastError: string | null = null;

  constructor(options: { client: HyperTrackerClient; store: Store; coins: string[] }) {
    this.client = options.client;
    this.store = options.store;
    this.coins = (options.coins.length ? options.coins : ['BTC', 'ETH'])
      .map((coin) => coin.toUpperCase())
      .filter((coin, index, all) => all.indexOf(coin) === index);
  }

  get configured(): boolean {
    return this.client.configured;
  }

  getCoins(): string[] {
    return [...this.coins];
  }

  getSnapshot(coin: string): HyperTrackerSnapshot | null {
    const normalized = this.normalizeCoin(coin);
    const snapshot = this.store.getHyperTrackerSnapshot(normalized);
    if (!snapshot) return null;
    // Snapshots written before the volume chart was added do not include this field.
    if (!snapshot.volumeHistory) {
      const from = snapshot.oiHistory?.from ?? snapshot.fetchedAt - 30 * 86_400_000;
      const to = snapshot.oiHistory?.to ?? snapshot.fetchedAt;
      return {
        ...snapshot,
        volumeHistory: { coin: normalized, interval: '1d', from, to, points: [] },
      };
    }
    return snapshot;
  }

  getStatus(coin?: string): HyperTrackerStatus {
    const snapshot = coin ? this.getSnapshot(coin) : this.coins
      .map((item) => this.store.getHyperTrackerSnapshot(item))
      .filter((item): item is HyperTrackerSnapshot => Boolean(item))
      .sort((a, b) => b.fetchedAt - a.fetchedAt)[0] ?? null;
    return {
      configured: this.configured,
      coins: [...this.coins],
      lastRefreshAt: snapshot?.fetchedAt ?? null,
      lastError: this.lastError,
      state: snapshot?.state ?? null,
      hasSnapshot: Boolean(snapshot),
    };
  }

  async refresh(coin: string): Promise<HyperTrackerSnapshot> {
    if (!this.configured) {
      throw new HyperTrackerError('HyperTracker API Key 未配置', 503);
    }
    const normalized = this.normalizeCoin(coin);
    this.lastError = null;
    try {
      const snapshot = await this.client.fetchSnapshot(normalized);
      this.store.saveHyperTrackerSnapshot(snapshot);
      return snapshot;
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error);
      throw error;
    }
  }

  private normalizeCoin(coin: string): string {
    const normalized = String(coin ?? '').trim().toUpperCase();
    if (!this.coins.includes(normalized)) {
      throw new HyperTrackerError(`不支持的 HyperTracker 品种：${normalized || '空'}`, 400);
    }
    return normalized;
  }
}
