import { describe, expect, it } from 'vitest';
import { buildHyperliquidLiquidationMap, resolveLiquidationPrice } from '../../src/server/hyperliquid/aggregate';
import type { HyperliquidIndexedPosition, HyperliquidPositionSnapshot } from '../../src/shared/types';

function position(overrides: Partial<HyperliquidIndexedPosition> = {}): HyperliquidIndexedPosition {
  return {
    address: '0x0000000000000000000000000000000000000001',
    side: 'long',
    size: 1,
    entryPrice: 60_000,
    leverage: 10,
    isCross: false,
    marginUsed: 6_000,
    maintenanceMargin: 300,
    markPrice: 60_000,
    positionValue: 60_000,
    liquidationPrice: null,
    ...overrides,
  };
}

function snapshot(positions: HyperliquidIndexedPosition[], overrides: Partial<HyperliquidPositionSnapshot> = {}): HyperliquidPositionSnapshot {
  return {
    coin: 'BTC',
    markPx: 60_000,
    asOf: 1_800_000_000_000,
    blockNumber: 1,
    providerId: 'fixture',
    providerLabel: 'Fixture',
    providerKind: 'fixture',
    fetchedAt: 1_800_000_000_000,
    positions,
    ...overrides,
  };
}

describe('Hyperliquid liquidation aggregation', () => {
  it('prefers provider liquidation prices and otherwise estimates isolated-margin levels', () => {
    const exact = resolveLiquidationPrice(position({ liquidationPrice: 57_000 }));
    expect(exact).toEqual({ price: 57_000, exact: true });

    const estimated = resolveLiquidationPrice(position());
    expect(estimated?.exact).toBe(false);
    expect(estimated?.price).toBeCloseTo(54_300, 6);

    const short = resolveLiquidationPrice(position({ side: 'short' }));
    expect(short?.price).toBeCloseTo(65_700, 6);
  });

  it('aggregates long and short notional into price bands and key levels', () => {
    const map = buildHyperliquidLiquidationMap(snapshot([
      position({ address: '0x1', side: 'long', positionValue: 100_000, entryPrice: 60_000 }),
      position({ address: '0x2', side: 'long', positionValue: 50_000, entryPrice: 58_000 }),
      position({ address: '0x3', side: 'short', positionValue: 80_000, entryPrice: 62_000 }),
    ]), { now: 1_800_000_000_000, staleAfterMs: 60_000 });

    expect(map.longNotional).toBe(150_000);
    expect(map.shortNotional).toBe(80_000);
    expect(map.positionCount).toBe(3);
    expect(map.addressCount).toBe(3);
    expect(map.levelBasis).toBe('estimated');
    expect(map.bands.length).toBeGreaterThan(0);
    expect(map.keyLevels.long[0]?.notionalUsd).toBe(100_000);
    expect(map.keyLevels.short[0]?.notionalUsd).toBe(80_000);
    expect(map.range.min).toBe(30_000);
    expect(map.range.max).toBe(90_000);
    expect(map.stale).toBe(false);
  });

  it('marks stale snapshots and warns about cross-margin approximations', () => {
    const map = buildHyperliquidLiquidationMap(snapshot([
      position({ isCross: true }),
    ]), { now: 1_800_000_100_000, staleAfterMs: 60_000 });
    expect(map.stale).toBe(true);
    expect(map.warnings.some((warning) => warning.includes('全仓'))).toBe(true);
    expect(map.warnings.some((warning) => warning.includes('Fixture'))).toBe(true);
  });

  it('reports provider basis when all positions have exact liquidation prices', () => {
    const map = buildHyperliquidLiquidationMap(snapshot([
      position({ liquidationPrice: 55_000 }),
      position({ address: '0x2', side: 'short', liquidationPrice: 65_000 }),
    ]), { now: 1_800_000_000_000 });
    expect(map.levelBasis).toBe('provider');
    expect(map.keyLevels.long).toHaveLength(1);
    expect(map.keyLevels.short).toHaveLength(1);
  });

  it('handles an empty provider snapshot without fabricating data', () => {
    const map = buildHyperliquidLiquidationMap(snapshot([]), { now: 1_800_000_000_000 });
    expect(map.positionCount).toBe(0);
    expect(map.bands).toEqual([]);
    expect(map.warnings).toContain('Provider 未返回任何仓位。');
  });
});
