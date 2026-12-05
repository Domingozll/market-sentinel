import { afterEach, describe, expect, it } from 'vitest';
import type { HyperTrackerTransport } from '../../src/server/hypertracker/client';
import { buildTestRuntime, jsonRequest, type TestRuntime } from '../helpers/test-runtime';

let runtime: TestRuntime | null = null;
let calls = 0;

const transport: HyperTrackerTransport = {
  async fetch(url, init) {
    calls++;
    if (url.includes('api.hyperliquid.xyz/info')) {
      const body = init.body ? JSON.parse(String(init.body)) as { type?: string } : {};
      if (body.type === 'candleSnapshot') {
        return Response.json([
          { t: 1796000000000, c: 60000, v: 1000, n: 5000 },
          { t: 1796086400000, c: 61000, v: 1200, n: 6200 },
        ]);
      }
      return Response.json({ BTC: '60000', ETH: '3000' });
    }
    if (url.includes('/api/external/hypertracker/state/status')) {
      return Response.json({
        lastUpdate: '2026-12-05T07:30:00.000Z',
        nextUpdate: '2026-12-05T07:58:00.000Z',
        nextUpdateThreshold: '2026-12-05T08:04:00.000Z',
      });
    }
    if (url.includes('/api/external/exports/coins/BTC/liquidation-heatmap')) {
      return Response.json({
        coin: 'BTC',
        createdAt: '2026-12-05T07:30:00.000Z',
        heatmap: [
          { priceBinIndex: 0, priceBinStart: 48_000, priceBinEnd: 49_000, liquidationValue: 3_200_000, positionsCount: 120, mostImpactedSegment: 4 },
          { priceBinIndex: 1, priceBinStart: 49_000, priceBinEnd: 50_000, liquidationValue: 5_800_000, positionsCount: 180, mostImpactedSegment: 7 },
          { priceBinIndex: 2, priceBinStart: 62_000, priceBinEnd: 63_000, liquidationValue: 4_100_000, positionsCount: 95, mostImpactedSegment: 8 },
          { priceBinIndex: 3, priceBinStart: 68_000, priceBinEnd: 69_000, liquidationValue: 7_700_000, positionsCount: 210, mostImpactedSegment: 12 },
        ],
      });
    }
    if (url.includes('/api/external/positions/coins')) {
      return Response.json([
        { coin: 'BTC', totalValue: 1_200_000_000, totalValueLong: 600_000_000, totalValueShort: 600_000_000, count: 23000, countLong: 12000, countShort: 11000 },
        { coin: 'ETH', totalValue: 700_000_000, totalValueLong: 350_000_000, totalValueShort: 350_000_000, count: 14000, countLong: 7000, countShort: 7000 },
        { coin: 'SOL', totalValue: 250_000_000, totalValueLong: 125_000_000, totalValueShort: 125_000_000, count: 8000, countLong: 4200, countShort: 3800 },
      ]);
    }
    if (url.includes('/api/external/position-metrics/coin/BTC')) {
      return Response.json({
        metrics: [
          { createdAt: '2026-12-04T00:00:00Z', totalPositionValue: 1_100_000_000, totalPositionValueLong: 550_000_000, positionCount: 22000 },
          { createdAt: '2026-12-05T00:00:00Z', totalPositionValue: 1_200_000_000, totalPositionValueLong: 600_000_000, positionCount: 23000 },
        ],
        nextCursor: null,
      });
    }
    return new Response('not found', { status: 404 });
  },
};

afterEach(async () => {
  await runtime?.cleanup();
  runtime = null;
  calls = 0;
});

describe('HyperTracker API module', () => {
  it('loads only cached data until a manual refresh, then persists the snapshot', async () => {
    runtime = await buildTestRuntime({
      hypertrackerTransport: transport,
      hypertrackerApiKey: 'test-hypertracker-key',
    });

    const initial = await jsonRequest(runtime.runtime, {
      method: 'GET',
      url: '/api/hypertracker/snapshot?coin=BTC',
    });
    expect(initial.statusCode).toBe(200);
    expect(initial.body.snapshot).toBeNull();
    expect(initial.body.status).toMatchObject({ configured: true, hasSnapshot: false });
    expect(calls).toBe(0);

    const refreshed = await jsonRequest(runtime.runtime, {
      method: 'POST',
      url: '/api/hypertracker/refresh',
      payload: { coin: 'BTC' },
    });
    expect(refreshed.statusCode).toBe(200);
    expect(refreshed.body.snapshot.coin).toBe('BTC');
    expect(refreshed.body.snapshot.heatmap.markPx).toBe(60000);
    expect(refreshed.body.snapshot.heatmap.bins).toHaveLength(4);
    expect(refreshed.body.snapshot.heatmap.totalLiquidationValue).toBe(20_800_000);
    expect(refreshed.body.snapshot.oiOverview.totalValue).toBe(2_150_000_000);
    expect(refreshed.body.snapshot.oiHistory.points).toHaveLength(2);
    expect(refreshed.body.snapshot.volumeHistory.points).toHaveLength(2);
    expect(refreshed.body.snapshot.volumeHistory.points[0].volumeQuote).toBe(60_000_000);
    expect(refreshed.body.snapshot.state.lastUpdate).toBe('2026-12-05T07:30:00.000Z');

    const cached = await jsonRequest(runtime.runtime, {
      method: 'GET',
      url: '/api/hypertracker/snapshot?coin=BTC',
    });
    expect(cached.body.snapshot.heatmap.bins).toHaveLength(4);
    expect(cached.body.status).toMatchObject({ configured: true, hasSnapshot: true });
  });

  it('returns an explicit disabled state when the API key is missing', async () => {
    runtime = await buildTestRuntime({
      hypertrackerTransport: transport,
      hypertrackerApiKey: '',
    });
    const status = await jsonRequest(runtime.runtime, {
      method: 'GET',
      url: '/api/hypertracker/status',
    });
    expect(status.statusCode).toBe(200);
    expect(status.body.status.configured).toBe(false);
    const refresh = await jsonRequest(runtime.runtime, {
      method: 'POST',
      url: '/api/hypertracker/refresh',
      payload: { coin: 'BTC' },
    });
    expect(refresh.statusCode).toBe(503);
    expect(refresh.body.error).toContain('API Key');
  });

  it('rejects unsupported coins without calling HyperTracker', async () => {
    runtime = await buildTestRuntime({
      hypertrackerTransport: transport,
      hypertrackerApiKey: 'test-hypertracker-key',
    });
    const invalid = await jsonRequest(runtime.runtime, {
      method: 'POST',
      url: '/api/hypertracker/refresh',
      payload: { coin: 'DOGE' },
    });
    expect(invalid.statusCode).toBe(400);
    expect(calls).toBe(0);
  });
});
