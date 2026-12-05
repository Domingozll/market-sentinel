import { afterEach, describe, expect, it } from 'vitest';
import type { CmcLiquidationTransport } from '../../src/server/cmc-liquidation/client';
import { buildTestRuntime, jsonRequest, type TestRuntime } from '../helpers/test-runtime';

let runtime: TestRuntime | null = null;
let calls = 0;

const transport: CmcLiquidationTransport = {
  async fetch(url) {
    calls++;
    const baseId = new URL(url).searchParams.get('baseId');
    if (baseId !== '1027') return new Response('not found', { status: 404 });
    return Response.json({
      data: {
        baseId: 1027,
        coin: { name: 'Ethereum', slug: 'ethereum', symbol: 'ETH' },
        mark: 1393.25,
        asOf: '1796463600000',
        longBuckets: [
          { price: 1383, endPrice: 1384, amount: 12_500_000, leverage: 38, cumulative: 12_500_000 },
          { price: 1171, endPrice: 1172, amount: 36_600_000, leverage: 6, cumulative: 249_200_000 },
        ],
        shortBuckets: [
          { price: 1411, endPrice: 1412, amount: 183_000, leverage: 30, cumulative: 183_000 },
          { price: 1704, endPrice: 1706, amount: 49_500_000, leverage: 4, cumulative: 60_400_000 },
        ],
        cards: {
          price: { price: 1390.71, change24h: -10.3 },
          keyLevels: {
            shorts: { level: 1705, distancePct: 22.47, notional: 49_532_010 },
            longs: { level: 1339.5, distancePct: -3.79, notional: 39_864_719 },
          },
          largestMagnetZone: { side: 'short', level: 1705, notional: 49_532_010, chip: 'Above' },
          liquidityAboveBelow: { above: 179_948_263, below: 489_419_558 },
        },
      },
      status: { error_code: '0' },
    });
  },
};

afterEach(async () => {
  await runtime?.cleanup();
  runtime = null;
  calls = 0;
});

describe('CMC liquidation map module', () => {
  it('loads from cache without network, refreshes on demand, and persists the map', async () => {
    runtime = await buildTestRuntime({ cmcLiquidationTransport: transport });
    const initial = await jsonRequest(runtime.runtime, {
      method: 'GET',
      url: '/api/cmc-liquidation/snapshot?coin=ETH',
    });
    expect(initial.statusCode).toBe(200);
    expect(initial.body.snapshot).toBeNull();
    expect(initial.body.status).toMatchObject({ supported: true, hasSnapshot: false, coins: ['ETH', 'SOL', 'BTC'] });
    expect(calls).toBe(0);

    const refreshed = await jsonRequest(runtime.runtime, {
      method: 'POST',
      url: '/api/cmc-liquidation/refresh',
      payload: { coin: 'ETH' },
    });
    expect(refreshed.statusCode).toBe(200);
    expect(refreshed.body.snapshot.coin).toBe('ETH');
    expect(refreshed.body.snapshot.symbol).toBe('ETH');
    expect(refreshed.body.snapshot.longBuckets).toHaveLength(2);
    expect(refreshed.body.snapshot.shortBuckets).toHaveLength(2);
    expect(refreshed.body.snapshot.largestMagnetZone).toMatchObject({ side: 'short', level: 1705 });
    expect(refreshed.body.snapshot.liquidityAboveBelow.below).toBe(489_419_558);
    expect(calls).toBe(1);

    const cached = await jsonRequest(runtime.runtime, {
      method: 'GET',
      url: '/api/cmc-liquidation/snapshot?coin=ETH',
    });
    expect(cached.body.snapshot.longBuckets).toHaveLength(2);
    expect(cached.body.status).toMatchObject({ supported: true, hasSnapshot: true });
    expect(calls).toBe(1);
  });

  it('rejects coins outside the CMC module coin map', async () => {
    runtime = await buildTestRuntime({ cmcLiquidationTransport: transport });
    const status = await jsonRequest(runtime.runtime, {
      method: 'GET',
      url: '/api/cmc-liquidation/status?coin=DOGE',
    });
    expect(status.statusCode).toBe(200);
    expect(status.body.status.supported).toBe(false);
    const refresh = await jsonRequest(runtime.runtime, {
      method: 'POST',
      url: '/api/cmc-liquidation/refresh',
      payload: { coin: 'DOGE' },
    });
    expect(refresh.statusCode).toBe(400);
    expect(refresh.body.error).toContain('BTC');
    expect(calls).toBe(0);
  });
});
