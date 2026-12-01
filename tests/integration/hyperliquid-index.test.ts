import { afterEach, describe, expect, it } from 'vitest';
import { FixtureHyperliquidProvider, UnavailableHyperliquidProvider } from '../../src/server/hyperliquid/provider';
import { buildTestRuntime, jsonRequest, type TestRuntime } from '../helpers/test-runtime';

let runtime: TestRuntime | null = null;
afterEach(async () => {
  await runtime?.cleanup();
  runtime = null;
});

describe('Hyperliquid liquidation map API', () => {
  it('serves a full-index fixture map with freshness metadata', async () => {
    runtime = await buildTestRuntime({
      hyperliquidIndexProvider: new FixtureHyperliquidProvider(['BTC', 'ETH']),
    });

    const status = await jsonRequest(runtime.runtime, {
      method: 'GET',
      url: '/api/hyperliquid/status?coin=BTC',
    });
    expect(status.statusCode).toBe(200);
    expect(status.body.index).toMatchObject({
      configured: true,
      providerKind: 'fixture',
      coins: ['BTC', 'ETH'],
    });

    const response = await jsonRequest(runtime.runtime, {
      method: 'GET',
      url: '/api/hyperliquid/liquidation-map?coin=BTC',
    });
    expect(response.statusCode).toBe(200);
    expect(response.body.map).toMatchObject({
      coin: 'BTC',
      providerKind: 'fixture',
      levelBasis: 'estimated',
      stale: false,
    });
    expect(response.body.map.positionCount).toBe(10);
    expect(response.body.map.longNotional).toBeGreaterThan(0);
    expect(response.body.map.shortNotional).toBeGreaterThan(0);
    expect(response.body.map.bands.length).toBeGreaterThan(0);
    expect(response.body.map.keyLevels.long.length).toBeGreaterThan(0);
    expect(response.body.index.snapshotAsOf).toBeTypeOf('number');
  });

  it('supports explicit refresh and rejects unsupported coins', async () => {
    runtime = await buildTestRuntime({
      hyperliquidIndexProvider: new FixtureHyperliquidProvider(['BTC', 'ETH']),
    });
    const refreshed = await jsonRequest(runtime.runtime, {
      method: 'POST',
      url: '/api/hyperliquid/refresh',
      payload: { coin: 'ETH' },
    });
    expect(refreshed.statusCode).toBe(200);
    expect(refreshed.body.map.coin).toBe('ETH');

    const invalid = await jsonRequest(runtime.runtime, {
      method: 'GET',
      url: '/api/hyperliquid/liquidation-map?coin=DOGE',
    });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.body.index.configured).toBe(true);
  });

  it('returns an explicit disabled state when no provider is configured', async () => {
    runtime = await buildTestRuntime({
      hyperliquidIndexProvider: new UnavailableHyperliquidProvider(['BTC', 'ETH']),
    });
    const status = await jsonRequest(runtime.runtime, {
      method: 'GET',
      url: '/api/hyperliquid/status',
    });
    expect(status.statusCode).toBe(200);
    expect(status.body.index).toMatchObject({
      configured: false,
      providerKind: 'unconfigured',
    });

    const map = await jsonRequest(runtime.runtime, {
      method: 'GET',
      url: '/api/hyperliquid/liquidation-map?coin=BTC',
    });
    expect(map.statusCode).toBe(503);
    expect(map.body.error).toContain('未配置');
  });
});
