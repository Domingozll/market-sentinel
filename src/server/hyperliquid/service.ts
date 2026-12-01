import { EventEmitter } from 'node:events';
import type {
  HyperliquidIndexStatus,
  HyperliquidLiquidationMap,
  HyperliquidPositionSnapshot,
} from '../../shared/types';
import { buildHyperliquidLiquidationMap } from './aggregate';
import { HyperliquidProviderError, type HyperliquidPositionProvider } from './provider';

export class HyperliquidIndexError extends Error {
  constructor(message: string, readonly statusCode = 503) {
    super(message);
    this.name = 'HyperliquidIndexError';
  }
}

export interface HyperliquidIndexOptions {
  provider: HyperliquidPositionProvider;
  coins?: string[];
  refreshIntervalMs?: number;
  staleAfterMs?: number;
}

interface CoinState {
  snapshot: HyperliquidPositionSnapshot | null;
  map: HyperliquidLiquidationMap | null;
  lastError: string | null;
  inflight: Promise<HyperliquidLiquidationMap> | null;
}

export class HyperliquidIndexService extends EventEmitter {
  private provider: HyperliquidPositionProvider;
  private coins: string[];
  private refreshIntervalMs: number;
  private staleAfterMs: number;
  private states = new Map<string, CoinState>();
  private timer: NodeJS.Timeout | null = null;
  private started = false;
  private refreshing: Promise<void> | null = null;
  private lastAttemptAt: number | null = null;
  private lastSuccessAt: number | null = null;
  private lastError: string | null = null;

  constructor(options: HyperliquidIndexOptions) {
    super();
    this.provider = options.provider;
    this.coins = (options.coins?.length ? options.coins : options.provider.coins)
      .map((coin) => coin.toUpperCase())
      .filter((coin, index, all) => all.indexOf(coin) === index);
    const refreshIntervalMs = Number.isFinite(options.refreshIntervalMs)
      ? Number(options.refreshIntervalMs)
      : 60_000;
    const staleAfterMs = Number.isFinite(options.staleAfterMs)
      ? Number(options.staleAfterMs)
      : 20 * 60_000;
    this.refreshIntervalMs = Math.max(10_000, refreshIntervalMs);
    this.staleAfterMs = Math.max(this.refreshIntervalMs, staleAfterMs);
    for (const coin of this.coins) {
      this.states.set(coin, { snapshot: null, map: null, lastError: null, inflight: null });
    }
  }

  get available(): boolean {
    return this.provider.available;
  }

  get providerInfo(): { id: string; label: string; kind: HyperliquidPositionProvider['kind'] } {
    return { id: this.provider.id, label: this.provider.label, kind: this.provider.kind };
  }

  getCoins(): string[] {
    return [...this.coins];
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    if (!this.available) return;
    void this.refreshAll().catch(() => undefined);
    this.timer = setInterval(() => {
      void this.refreshAll().catch(() => undefined);
    }, this.refreshIntervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    this.started = false;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async refreshAll(): Promise<void> {
    if (!this.available || this.refreshing) return this.refreshing ?? undefined;
    this.refreshing = (async () => {
      for (const coin of this.coins) {
        try {
          await this.fetchCoin(coin);
        } catch {
          // The per-coin state records the error; keep other coins fresh.
        }
      }
    })().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  async refresh(coin: string): Promise<HyperliquidLiquidationMap> {
    if (!this.available) {
      throw new HyperliquidIndexError('Hyperliquid 全量仓位索引 Provider 未配置');
    }
    const normalized = this.normalizeCoin(coin);
    return this.fetchCoin(normalized);
  }

  async getMap(coin: string): Promise<HyperliquidLiquidationMap> {
    if (!this.available) {
      throw new HyperliquidIndexError('Hyperliquid 全量仓位索引 Provider 未配置');
    }
    const normalized = this.normalizeCoin(coin);
    const state = this.states.get(normalized)!;
    if (state.map) return state.map;
    return this.fetchCoin(normalized);
  }

  getStatus(coin?: string): HyperliquidIndexStatus {
    const normalized = coin?.toUpperCase();
    const selected = normalized ? this.states.get(normalized) : undefined;
    const latestSnapshot = [...this.states.values()]
      .map((state) => state.snapshot)
      .filter((snapshot): snapshot is HyperliquidPositionSnapshot => Boolean(snapshot))
      .sort((a, b) => b.asOf - a.asOf)[0] ?? null;
    const snapshot = normalized ? (selected?.snapshot ?? null) : latestSnapshot;
    const now = Date.now();
    const age = snapshot ? Math.max(0, now - snapshot.asOf) : null;
    return {
      configured: this.available,
      providerId: this.provider.id,
      providerLabel: this.provider.label,
      providerKind: this.provider.kind,
      coins: [...this.coins],
      refreshIntervalMs: this.refreshIntervalMs,
      staleAfterMs: this.staleAfterMs,
      lastAttemptAt: this.lastAttemptAt,
      lastSuccessAt: this.lastSuccessAt,
      lastError: selected?.lastError ?? this.lastError,
      snapshotAsOf: snapshot?.asOf ?? null,
      snapshotAgeMs: age,
      stale: Boolean(snapshot && age !== null && age > this.staleAfterMs),
      nextRefreshAt: this.lastAttemptAt ? this.lastAttemptAt + this.refreshIntervalMs : null,
    };
  }

  private normalizeCoin(coin: string): string {
    const normalized = String(coin ?? '').trim().toUpperCase();
    if (!this.coins.includes(normalized)) {
      throw new HyperliquidIndexError(`不支持的 Hyperliquid 清算地图品种：${normalized || '空'}`, 400);
    }
    return normalized;
  }

  private async fetchCoin(coin: string): Promise<HyperliquidLiquidationMap> {
    const state = this.states.get(coin)!;
    if (state.inflight) return state.inflight;
    const request = (async () => {
      this.lastAttemptAt = Date.now();
      state.lastError = null;
      try {
        const snapshot = await this.provider.fetchSnapshot(coin, AbortSignal.timeout(45_000));
        if (snapshot.coin !== coin) {
          throw new HyperliquidProviderError(`Provider 返回了错误的品种：${snapshot.coin}`);
        }
        const map = buildHyperliquidLiquidationMap(snapshot, {
          now: Date.now(),
          staleAfterMs: this.staleAfterMs,
        });
        state.snapshot = snapshot;
        state.map = map;
        this.lastSuccessAt = Date.now();
        this.lastError = null;
        this.emit('updated', { coin, map });
        return map;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        state.lastError = message;
        this.lastError = message;
        this.emit('indexError', { coin, error });
        throw new HyperliquidIndexError(
          `Hyperliquid 全量索引更新失败：${message}`,
          error instanceof HyperliquidProviderError && error.code === 'unavailable' ? 503 : 502,
        );
      } finally {
        state.inflight = null;
      }
    })();
    state.inflight = request;
    return request;
  }
}
