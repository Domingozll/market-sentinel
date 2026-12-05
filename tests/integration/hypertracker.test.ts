import { afterEach, describe, expect, it } from 'vitest';
import type { HyperTrackerTransport } from '../../src/server/hypertracker/client';
import { buildTestRuntime, jsonRequest, type TestRuntime } from '../helpers/test-runtime';

let runtime: TestRuntime | null = null;
let calls = 0;
let nextUpdate = '2099-12-05T07:58:00.000Z';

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
        // Keep the state cache valid so the test can verify that repeated chart
        // refreshes do not hit the network at all.
        nextUpdate,
        nextUpdateThreshold: '2099-12-05T08:04:00.000Z',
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
  nextUpdate = '2099-12-05T07:58:00.000Z';
});

describe('HyperTracker API module', () => {
  it('refreshes each chart independently, then reuses cache without duplicate calls', async () => {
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

    const heatmapRefresh = await jsonRequest(runtime.runtime, {
      method: 'POST',
      url: '/api/hypertracker/refresh',
      payload: { coin: 'BTC', section: 'heatmap' },
    });
    expect(heatmapRefresh.statusCode).toBe(200);
    expect(heatmapRefresh.body.result).toMatchObject({ section: 'heatmap', apiCalls: 3, skipped: false });
    expect(heatmapRefresh.body.snapshot.heatmap.markPx).toBe(60000);
    expect(heatmapRefresh.body.snapshot.heatmap.bins).toHaveLength(4);
    expect(heatmapRefresh.body.snapshot.heatmap.totalLiquidationValue).toBe(20_800_000);
    expect(heatmapRefresh.body.snapshot.oiHistory.points).toHaveLength(0);
    expect(calls).toBe(3);

    const oiRefresh = await jsonRequest(runtime.runtime, {
      method: 'POST',
      url: '/api/hypertracker/refresh',
      payload: { coin: 'BTC', section: 'oi' },
    });
    expect(oiRefresh.statusCode).toBe(200);
    expect(oiRefresh.body.result).toMatchObject({ section: 'oi', apiCalls: 2, skipped: false });
    expect(oiRefresh.body.snapshot.oiHistory.points).toHaveLength(2);
    expect(oiRefresh.body.snapshot.oiHistory.fetchedAt).toBeGreaterThan(0);
    expect(oiRefresh.body.snapshot.volumeHistory.points).toHaveLength(2);
    expect(oiRefresh.body.snapshot.volumeHistory.points[0].volumeQuote).toBe(60_000_000);
    expect(oiRefresh.body.snapshot.heatmap.bins).toHaveLength(4);
    expect(calls).toBe(5);

    const oiCached = await jsonRequest(runtime.runtime, {
      method: 'POST',
      url: '/api/hypertracker/refresh',
      payload: { coin: 'BTC', section: 'oi' },
    });
    expect(oiCached.statusCode).toBe(200);
    expect(oiCached.body.result).toMatchObject({ section: 'oi', apiCalls: 0, skipped: true });
    expect(oiCached.body.result.reason).toContain('缓存');
    expect(calls).toBe(5);

    const heatmapCached = await jsonRequest(runtime.runtime, {
      method: 'POST',
      url: '/api/hypertracker/refresh',
      payload: { coin: 'BTC', section: 'heatmap' },
    });
    expect(heatmapCached.statusCode).toBe(200);
    expect(heatmapCached.body.result).toMatchObject({ section: 'heatmap', apiCalls: 0, skipped: true });
    expect(calls).toBe(5);

    const cached = await jsonRequest(runtime.runtime, {
      method: 'GET',
      url: '/api/hypertracker/snapshot?coin=BTC',
    });
    expect(cached.body.snapshot.heatmap.bins).toHaveLength(4);
    expect(cached.body.snapshot.oiHistory.points).toHaveLength(2);
    expect(cached.body.status).toMatchObject({ configured: true, hasSnapshot: true });
  });

  it('checks state when nextUpdate is due and skips the data interface if lastUpdate is unchanged', async () => {
    nextUpdate = '2020-12-05T07:58:00.000Z';
    runtime = await buildTestRuntime({
      hypertrackerTransport: transport,
      hypertrackerApiKey: 'test-hypertracker-key',
    });
    const first = await jsonRequest(runtime.runtime, {
      method: 'POST',
      url: '/api/hypertracker/refresh',
      payload: { coin: 'BTC', section: 'heatmap' },
    });
    expect(first.body.result).toMatchObject({ apiCalls: 3, skipped: false });
    const repeated = await jsonRequest(runtime.runtime, {
      method: 'POST',
      url: '/api/hypertracker/refresh',
      payload: { coin: 'BTC', section: 'heatmap' },
    });
    expect(repeated.body.result).toMatchObject({ apiCalls: 1, skipped: true });
    expect(repeated.body.result.reason).toContain('缓存');
    // Only the state/status probe is repeated; mark price and heatmap are not re-requested.
    expect(calls).toBe(4);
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
      payload: { coin: 'BTC', section: 'heatmap' },
    });
    expect(refresh.statusCode).toBe(503);
    expect(refresh.body.error).toContain('API Key');
  });

  it('rejects unsupported coins and sections without calling HyperTracker', async () => {
    runtime = await buildTestRuntime({
      hypertrackerTransport: transport,
      hypertrackerApiKey: 'test-hypertracker-key',
    });
    const invalidCoin = await jsonRequest(runtime.runtime, {
      method: 'POST',
      url: '/api/hypertracker/refresh',
      payload: { coin: 'DOGE', section: 'heatmap' },
    });
    expect(invalidCoin.statusCode).toBe(400);
    const invalidSection = await jsonRequest(runtime.runtime, {
      method: 'POST',
      url: '/api/hypertracker/refresh',
      payload: { coin: 'BTC', section: 'everything' },
    });
    expect(invalidSection.statusCode).toBe(400);
    expect(calls).toBe(0);
  });
});
