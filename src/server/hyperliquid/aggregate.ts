import type {
  HyperliquidIndexedPosition,
  HyperliquidLevelBasis,
  HyperliquidLiquidationBand,
  HyperliquidLiquidationMap,
  HyperliquidPositionSnapshot,
} from '../../shared/types';

export interface HyperliquidMapOptions {
  bandPct?: number;
  rangePct?: number;
  staleAfterMs?: number;
  now?: number;
}

function finitePositive(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/**
 * Prefer the provider's liquidation price. When an indexer does not expose it,
 * derive an isolated-margin approximation from entry, leverage and maintenance
 * margin. Cross-margin levels are approximations by definition.
 */
export function resolveLiquidationPrice(position: HyperliquidIndexedPosition): { price: number; exact: boolean } | null {
  if (finitePositive(position.liquidationPrice)) {
    return { price: position.liquidationPrice, exact: true };
  }
  if (!finitePositive(position.entryPrice) || !finitePositive(position.leverage)) return null;
  const positionValue = finitePositive(position.positionValue)
    ? position.positionValue
    : finitePositive(position.size) ? position.size * Math.max(position.markPrice, 1) : 0;
  const mmr = positionValue > 0
    ? Math.min(0.5, Math.max(0, position.maintenanceMargin / positionValue))
    : 0;
  const move = 1 / position.leverage;
  const price = position.side === 'long'
    ? position.entryPrice * (1 - move + mmr)
    : position.entryPrice * (1 + move - mmr);
  return finitePositive(price) ? { price, exact: false } : null;
}

function resolveNotional(position: HyperliquidIndexedPosition, markPx: number): number {
  if (finitePositive(position.positionValue)) return position.positionValue;
  if (finitePositive(position.size)) return Math.abs(position.size) * markPx;
  return 0;
}

export function buildHyperliquidLiquidationMap(
  snapshot: HyperliquidPositionSnapshot,
  options: HyperliquidMapOptions = {},
): HyperliquidLiquidationMap {
  const now = options.now ?? Date.now();
  const markPx = finitePositive(snapshot.markPx) ? snapshot.markPx : 0;
  const bandPct = Math.min(2, Math.max(0.05, options.bandPct ?? 0.25));
  const rangePct = Math.min(0.9, Math.max(0.05, options.rangePct ?? 0.5));
  const staleAfterMs = options.staleAfterMs ?? 20 * 60_000;
  const bandSize = Math.max(markPx * (bandPct / 100), 0.000001);
  const range = {
    min: markPx > 0 ? Math.max(0.000001, markPx * (1 - rangePct)) : 0,
    max: markPx > 0 ? markPx * (1 + rangePct) : 0,
  };

  const bands = new Map<number, HyperliquidLiquidationBand>();
  let longNotional = 0;
  let shortNotional = 0;
  let exactCount = 0;
  let estimatedCount = 0;
  let crossCount = 0;
  let outsideRange = 0;
  const addresses = new Set<string>();

  for (const position of snapshot.positions) {
    if (!finitePositive(markPx) || !Number.isFinite(position.size) || position.size === 0) continue;
    addresses.add(position.address);
    const resolved = resolveLiquidationPrice(position);
    if (!resolved) continue;
    const notional = resolveNotional(position, markPx);
    if (!(notional > 0)) continue;
    if (resolved.exact) exactCount++;
    else estimatedCount++;
    if (position.isCross) crossCount++;
    if (position.side === 'long') longNotional += notional;
    else shortNotional += notional;

    if (resolved.price < range.min || resolved.price > range.max) {
      outsideRange++;
      continue;
    }
    const index = Math.round(resolved.price / bandSize);
    const price = index * bandSize;
    const band = bands.get(index) ?? { price, longNotional: 0, shortNotional: 0, totalNotional: 0 };
    if (position.side === 'long') band.longNotional += notional;
    else band.shortNotional += notional;
    band.totalNotional = band.longNotional + band.shortNotional;
    bands.set(index, band);
  }

  const sortedBands = [...bands.values()].sort((a, b) => a.price - b.price);
  const topLong = sortedBands
    .filter((band) => band.longNotional > 0)
    .sort((a, b) => b.longNotional - a.longNotional)
    .slice(0, 3)
    .map((band) => ({ side: 'long' as const, price: band.price, distancePct: ((band.price - markPx) / markPx) * 100, notionalUsd: band.longNotional }));
  const topShort = sortedBands
    .filter((band) => band.shortNotional > 0)
    .sort((a, b) => b.shortNotional - a.shortNotional)
    .slice(0, 3)
    .map((band) => ({ side: 'short' as const, price: band.price, distancePct: ((band.price - markPx) / markPx) * 100, notionalUsd: band.shortNotional }));

  const levelBasis: HyperliquidLevelBasis = exactCount > 0 && estimatedCount > 0
    ? 'mixed'
    : exactCount > 0 ? 'provider' : 'estimated';
  const ageMs = Math.max(0, now - snapshot.asOf);
  const stale = ageMs > staleAfterMs;
  const warnings: string[] = [];
  if (snapshot.providerKind === 'fixture') {
    warnings.push('Fixture/Demo 数据，仅用于验证 Provider 与图表，不代表真实 Hyperliquid 仓位。');
  }
  if (estimatedCount > 0) {
    warnings.push('未提供逐仓清算价的仓位使用入场价、杠杆和维持保证金近似计算；全仓仓位的强平还受账户其他仓位影响。');
  }
  if (crossCount > 0) {
    warnings.push(`${crossCount} 个仓位为全仓模式，单仓清算价仅为近似值。`);
  }
  if (outsideRange > 0) {
    warnings.push(`${outsideRange} 个仓位在显示范围 ±${(rangePct * 100).toFixed(0)}% 之外，未绘入地图。`);
  }
  if (!snapshot.positions.length) warnings.push('Provider 未返回任何仓位。');
  if (stale) warnings.push(`仓位快照已过期：${Math.round(ageMs / 60_000)} 分钟未更新。`);

  return {
    coin: snapshot.coin,
    markPx,
    asOf: snapshot.asOf,
    fetchedAt: snapshot.fetchedAt,
    blockNumber: snapshot.blockNumber,
    providerId: snapshot.providerId,
    providerLabel: snapshot.providerLabel,
    providerKind: snapshot.providerKind,
    positionCount: snapshot.positions.length,
    addressCount: addresses.size,
    longNotional,
    shortNotional,
    levelBasis,
    bandPct,
    range,
    bands: sortedBands,
    keyLevels: { long: topLong, short: topShort },
    stale,
    ageMs,
    warnings,
  };
}
