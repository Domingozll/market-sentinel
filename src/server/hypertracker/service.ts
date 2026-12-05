import type {
  HyperTrackerHeatmap,
  HyperTrackerOiHistory,
  HyperTrackerRefreshResult,
  HyperTrackerRefreshSection,
  HyperTrackerSnapshot,
  HyperTrackerState,
  HyperTrackerStatus,
  HyperTrackerVolumeHistory,
} from '../../shared/types';
import type { Store } from '../store';
import { HyperTrackerError, type HyperTrackerClient } from './client';

const HISTORY_DAYS = 30;
const VOLUME_TTL_MS = 10 * 60_000;

interface RefreshOutcome {
  snapshot: HyperTrackerSnapshot;
  result: HyperTrackerRefreshResult;
}

export class HyperTrackerService {
  private client: HyperTrackerClient;
  private store: Store;
  private coins: string[];
  private lastError: string | null = null;
  private inflight = new Map<string, Promise<RefreshOutcome>>();

  constructor(options: { client: HyperTrackerClient; store: Store; coins: string[] }) {
    this.client = options.client;
    this.store = options.store;
    this.coins = (options.coins.length ? options.coins : ['ETH', 'SOL', 'BTC'])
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
    const stored = this.store.getHyperTrackerSnapshot(normalized);
    if (!stored) return null;
    return this.normalizeSnapshot(normalized, stored);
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

  refresh(coin: string, section: HyperTrackerRefreshSection): Promise<RefreshOutcome> {
    if (!this.configured) {
      return Promise.reject(new HyperTrackerError('HyperTracker API Key 未配置', 503));
    }
    const normalized = this.normalizeCoin(coin);
    const key = `${normalized}:${section}`;
    const current = this.inflight.get(key);
    if (current) return current;
    const promise = this.refreshSection(normalized, section)
      .then((outcome) => {
        this.lastError = null;
        return outcome;
      })
      .catch((error: unknown) => {
        this.lastError = error instanceof Error ? error.message : String(error);
        throw error;
      })
      .finally(() => { this.inflight.delete(key); });
    this.inflight.set(key, promise);
    return promise;
  }

  private async refreshSection(normalized: string, section: HyperTrackerRefreshSection): Promise<RefreshOutcome> {
    const now = Date.now();
    const base = this.getSnapshot(normalized) ?? this.emptySnapshot(normalized, now);
    let apiCalls = 0;
    let dataChanged = false;
    const notes: string[] = [];

    const stateResult = await this.resolveState(base, now);
    apiCalls += stateResult.calls;
    const state = stateResult.state;
    const stateChanged = state.lastUpdate !== base.state.lastUpdate;
    const stateUpdatedAt = state.lastUpdate ? Date.parse(state.lastUpdate) : NaN;

    const next: HyperTrackerSnapshot = {
      ...base,
      state,
      stateCheckedAt: stateResult.checked ? now : base.stateCheckedAt,
    };

    if (section === 'heatmap') {
      const fresh = base.heatmap.bins.length > 0
        && !stateChanged
        && (!Number.isFinite(stateUpdatedAt) || base.heatmap.fetchedAt >= stateUpdatedAt);
      if (fresh) {
        notes.push('HyperTracker 云端未刷新，热力图复用缓存');
      } else {
        const markPx = await this.client.fetchMarkPrice(normalized);
        apiCalls++;
        next.heatmap = await this.client.fetchHeatmap(normalized, markPx, now, state);
        apiCalls++;
        dataChanged = true;
      }
    } else {
      const oiFresh = base.oiHistory.points.length > 0
        && !stateChanged
        && (!Number.isFinite(stateUpdatedAt) || base.oiHistory.fetchedAt >= stateUpdatedAt);
      if (oiFresh) {
        notes.push('HyperTracker 云端未刷新，OI 复用缓存');
      } else {
        next.oiHistory = await this.client.fetchOiHistory(normalized, now);
        apiCalls++;
        dataChanged = true;
      }
      const volumeFresh = base.volumeHistory.points.length > 0
        && base.volumeHistory.fetchedAt > 0
        && now - base.volumeHistory.fetchedAt < VOLUME_TTL_MS;
      if (volumeFresh) {
        notes.push('日交易量仍在 10 分钟缓存内');
      } else {
        next.volumeHistory = await this.client.fetchVolumeHistory(normalized, now);
        apiCalls++;
        dataChanged = true;
      }
    }

    next.warnings = this.warnings(next);
    if (dataChanged) next.fetchedAt = now;
    if (apiCalls > 0) {
      this.store.saveHyperTrackerSnapshot(next);
      this.lastError = null;
    }
    return {
      snapshot: next,
      result: {
        section,
        apiCalls,
        skipped: !dataChanged,
        reason: notes.join('；') || (dataChanged ? '已更新最新数据' : '云端未刷新，复用缓存'),
      },
    };
  }

  private async resolveState(
    base: HyperTrackerSnapshot,
    now: number,
  ): Promise<{ state: HyperTrackerState; calls: number; checked: boolean }> {
    const nextUpdate = base.state.nextUpdate ? Date.parse(base.state.nextUpdate) : NaN;
    if (base.state.lastUpdate && Number.isFinite(nextUpdate) && nextUpdate > now) {
      return { state: base.state, calls: 0, checked: false };
    }
    return { state: await this.client.fetchState(), calls: 1, checked: true };
  }

  private normalizeSnapshot(coin: string, stored: HyperTrackerSnapshot): HyperTrackerSnapshot {
    const fallback = this.emptySnapshot(coin, stored.fetchedAt || Date.now());
    return {
      ...fallback,
      ...stored,
      coin,
      state: stored.state ?? fallback.state,
      stateCheckedAt: stored.stateCheckedAt ?? null,
      heatmap: { ...fallback.heatmap, ...(stored.heatmap ?? {}) },
      oiHistory: {
        ...fallback.oiHistory,
        ...(stored.oiHistory ?? {}),
        fetchedAt: stored.oiHistory?.fetchedAt ?? 0,
      },
      volumeHistory: {
        ...fallback.volumeHistory,
        ...(stored.volumeHistory ?? {}),
        fetchedAt: stored.volumeHistory?.fetchedAt ?? 0,
      },
      warnings: Array.isArray(stored.warnings) ? stored.warnings : fallback.warnings,
    };
  }

  private emptySnapshot(coin: string, now: number): HyperTrackerSnapshot {
    const from = now - HISTORY_DAYS * 86_400_000;
    return {
      coin,
      fetchedAt: now,
      state: { lastUpdate: null, nextUpdate: null, nextUpdateThreshold: null },
      stateCheckedAt: null,
      heatmap: {
        coin,
        markPx: 0,
        asOf: 0,
        fetchedAt: 0,
        bins: [],
        totalLiquidationValue: 0,
        totalPositions: 0,
        source: 'hypertracker',
        estimated: true,
        sideInferred: true,
      },
      oiHistory: { coin, from, to: now, fetchedAt: 0, points: [] },
      volumeHistory: { coin, interval: '1d', from, to: now, fetchedAt: 0, points: [] },
      warnings: [],
    };
  }

  private warnings(snapshot: HyperTrackerSnapshot): string[] {
    const warnings = [
      'HyperTracker 清算热力图是估算数据，快照约每 25–30 分钟更新一次。',
      '热力图价格桶没有直接提供多空方向；页面按当前标记价将下方桶归为多头、上方桶归为空头。',
    ];
    if (!snapshot.oiHistory.points.length) warnings.push('选定币种没有可用的 OI 历史快照。');
    if (!snapshot.volumeHistory.points.length) warnings.push('Hyperliquid 没有返回可用的日交易量历史。');
    return warnings;
  }

  private normalizeCoin(coin: string): string {
    const normalized = String(coin ?? '').trim().toUpperCase();
    if (!this.coins.includes(normalized)) {
      throw new HyperTrackerError(`不支持的 HyperTracker 品种：${normalized || '空'}`, 400);
    }
    return normalized;
  }
}
