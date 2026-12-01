import type {
  HyperliquidIndexedPosition,
  HyperliquidIndexKind,
  HyperliquidPositionSnapshot,
} from '../../shared/types';

export class HyperliquidProviderError extends Error {
  constructor(message: string, readonly code: 'unavailable' | 'unsupported' | 'fetch-failed' = 'fetch-failed') {
    super(message);
    this.name = 'HyperliquidProviderError';
  }
}

export interface HyperliquidPositionProvider {
  readonly id: string;
  readonly label: string;
  readonly kind: HyperliquidIndexKind;
  readonly available: boolean;
  readonly coins: string[];
  fetchSnapshot(coin: string, signal: AbortSignal): Promise<HyperliquidPositionSnapshot>;
}

export class UnavailableHyperliquidProvider implements HyperliquidPositionProvider {
  readonly id = 'unconfigured';
  readonly label = '未配置全量索引 Provider';
  readonly kind = 'unconfigured' as const;
  readonly available = false;

  constructor(readonly coins: string[] = ['BTC', 'ETH']) {}

  async fetchSnapshot(): Promise<HyperliquidPositionSnapshot> {
    throw new HyperliquidProviderError(
      'Hyperliquid 全量仓位索引 Provider 未配置。请接入 Bitquery、Hyperliquid 节点或其他全量索引实现。',
      'unavailable',
    );
  }
}

interface FixtureSpec {
  side: 'long' | 'short';
  entry: number;
  leverage: number;
  value: number;
}

const FIXTURE_MARKS: Record<string, number> = {
  BTC: 60_000,
  ETH: 3_000,
  SOL: 150,
};

const FIXTURE_SPECS: Record<string, FixtureSpec[]> = {
  BTC: [
    { side: 'long', entry: 61_000, leverage: 10, value: 30_000 },
    { side: 'long', entry: 62_500, leverage: 25, value: 72_000 },
    { side: 'long', entry: 58_000, leverage: 50, value: 120_000 },
    { side: 'long', entry: 56_500, leverage: 100, value: 45_000 },
    { side: 'long', entry: 59_500, leverage: 5, value: 95_000 },
    { side: 'short', entry: 59_000, leverage: 5, value: 24_000 },
    { side: 'short', entry: 62_000, leverage: 25, value: 62_000 },
    { side: 'short', entry: 65_000, leverage: 50, value: 52_000 },
    { side: 'short', entry: 67_000, leverage: 100, value: 28_000 },
    { side: 'short', entry: 61_500, leverage: 10, value: 80_000 },
  ],
  ETH: [
    { side: 'long', entry: 3_100, leverage: 10, value: 28_000 },
    { side: 'long', entry: 3_250, leverage: 25, value: 64_000 },
    { side: 'long', entry: 2_850, leverage: 50, value: 88_000 },
    { side: 'long', entry: 2_750, leverage: 100, value: 52_000 },
    { side: 'short', entry: 3_050, leverage: 5, value: 36_000 },
    { side: 'short', entry: 3_250, leverage: 25, value: 58_000 },
    { side: 'short', entry: 3_400, leverage: 50, value: 41_000 },
    { side: 'short', entry: 3_600, leverage: 100, value: 22_000 },
  ],
  SOL: [
    { side: 'long', entry: 158, leverage: 10, value: 18_000 },
    { side: 'long', entry: 165, leverage: 25, value: 42_000 },
    { side: 'long', entry: 144, leverage: 50, value: 31_000 },
    { side: 'short', entry: 155, leverage: 5, value: 22_000 },
    { side: 'short', entry: 162, leverage: 25, value: 37_000 },
    { side: 'short', entry: 173, leverage: 50, value: 26_000 },
  ],
};

function fixturePositions(coin: string, markPx: number): HyperliquidIndexedPosition[] {
  const specs = FIXTURE_SPECS[coin];
  if (!specs) return [];
  return specs.map((spec, index) => {
    const size = spec.value / markPx;
    return {
      address: `0x${String(index + 1).padStart(40, '0')}`,
      side: spec.side,
      size,
      entryPrice: spec.entry,
      leverage: spec.leverage,
      isCross: false,
      marginUsed: spec.value / spec.leverage,
      maintenanceMargin: spec.value * 0.005,
      markPrice: markPx,
      positionValue: spec.value,
      liquidationPrice: null,
    };
  });
}

/**
 * Deterministic demo provider. It makes the API and UI testable before a real
 * full-market index source is connected; it must never be presented as live data.
 */
export class FixtureHyperliquidProvider implements HyperliquidPositionProvider {
  readonly id = 'fixture';
  readonly label = 'Hyperliquid 全量索引 Fixture';
  readonly kind = 'fixture' as const;
  readonly available = true;
  readonly coins: string[];

  constructor(coins: string[] = ['BTC', 'ETH', 'SOL']) {
    this.coins = coins.filter((coin) => Boolean(FIXTURE_SPECS[coin]));
  }

  async fetchSnapshot(coin: string): Promise<HyperliquidPositionSnapshot> {
    const normalized = coin.toUpperCase();
    const markPx = FIXTURE_MARKS[normalized];
    if (!markPx) {
      throw new HyperliquidProviderError(`Fixture Provider 不支持 ${coin}`, 'unsupported');
    }
    const now = Date.now();
    return {
      coin: normalized,
      markPx,
      asOf: now,
      blockNumber: 1_000_000 + Math.floor(now / 60_000),
      providerId: this.id,
      providerLabel: this.label,
      providerKind: this.kind,
      fetchedAt: now,
      positions: fixturePositions(normalized, markPx),
    };
  }
}

export function createHyperliquidProvider(kind: string | undefined, coins: string[]): HyperliquidPositionProvider {
  if (kind === 'fixture') return new FixtureHyperliquidProvider(coins);
  return new UnavailableHyperliquidProvider(coins);
}
