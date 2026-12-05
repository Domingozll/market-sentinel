import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRuntime, startRuntime } from '../../src/server/app';
import { FakeMarket, makeCandles } from '../helpers/fake-market';
import type { Candle } from '../../src/shared/types';
import type { DiscordTransport } from '../../src/server/alerts/discord';
import type { PushplusTransport } from '../../src/server/alerts/pushplus';
import type { HyperTrackerTransport } from '../../src/server/hypertracker/client';
import type { CmcLiquidationTransport } from '../../src/server/cmc-liquidation/client';

const symbol = 'BTC-USDT-SWAP';
const timeframe = '5m' as const;
const endClose = Math.floor(Date.now() / 300_000) * 300_000;
const realNow = endClose + 5_000;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sentinel-e2e-'));
const market = new FakeMarket(realNow);
const candles = makeCandles({ instId: symbol, timeframe, count: 320, endCloseTime: endClose });
const last = candles[candles.length - 1];
candles[candles.length - 1] = { ...last, low: last.close - 0.01, high: last.close + 1 };
market.seed(symbol, timeframe, candles);
market.setHistory(symbol, timeframe, makeCandles({ instId: symbol, timeframe, count: 600, endCloseTime: endClose }));
market.setHistory(symbol, '15m', makeCandles({ instId: symbol, timeframe: '15m', count: 600, endCloseTime: Math.floor(endClose / 900_000) * 900_000 }));
market.setHistory(symbol, '1m', makeCandles({ instId: symbol, timeframe: '1m', count: 44_000, endCloseTime: Math.floor(endClose / 60_000) * 60_000 }));

const sentMessages: unknown[] = [];
const transport: DiscordTransport = {
  async fetch(_url, init) {
    try {
      sentMessages.push(JSON.parse(String(init.body)));
    } catch {
      sentMessages.push({ raw: String(init.body) });
    }
    return new Response(JSON.stringify({ id: `e2e-message-${sentMessages.length}` }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  },
};

const pushplusMessages: unknown[] = [];
const pushplusTransport: PushplusTransport = {
  async fetch(_url, init) {
    try {
      pushplusMessages.push(JSON.parse(String(init.body)));
    } catch {
      pushplusMessages.push({ raw: String(init.body) });
    }
    return new Response(JSON.stringify({ code: 200, msg: 'ok', data: `e2e-pushplus-${pushplusMessages.length}` }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  },
};

const cmcLiquidationTransport: CmcLiquidationTransport = {
  async fetch(url) {
    if (url.includes('/data-api/v3/liquidations/map/latest')) {
      const baseId = new URL(url).searchParams.get('baseId');
      const eth = baseId === '1027';
      const mark = eth ? 1393.25 : 60000;
      return Response.json({
        data: {
          baseId: eth ? 1027 : 1,
          coin: eth ? { name: 'Ethereum', slug: 'ethereum', symbol: 'ETH' } : { name: 'Bitcoin', slug: 'bitcoin', symbol: 'BTC' },
          mark,
          asOf: '1796463600000',
          longBuckets: [
            { price: 1383, endPrice: 1384, amount: 12_500_000, leverage: 38, cumulative: 12_500_000 },
            { price: 1271, endPrice: 1272, amount: 29_200_000, leverage: 9, cumulative: 133_500_000 },
            { price: 1171, endPrice: 1172, amount: 36_600_000, leverage: 6, cumulative: 249_200_000 },
            { price: 893, endPrice: 894, amount: 21_900_000, leverage: 3, cumulative: 421_100_000 },
          ],
          shortBuckets: [
            { price: 1411, endPrice: 1412, amount: 183_000, leverage: 30, cumulative: 183_000 },
            { price: 1704, endPrice: 1706, amount: 49_500_000, leverage: 4, cumulative: 60_400_000 },
            { price: 1928, endPrice: 1930, amount: 16_300_000, leverage: 2, cumulative: 149_700_000 },
            { price: 2292, endPrice: 2294, amount: 7_800_000, leverage: 3, cumulative: 179_900_000 },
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
    }
    return new Response('not found', { status: 404 });
  },
};

const hypertrackerTransport: HyperTrackerTransport = {
  async fetch(url, init) {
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
    if (url.includes('/hypertracker/state/status')) {
      return Response.json({
        lastUpdate: '2026-12-05T07:30:00.000Z',
        nextUpdate: '2099-12-05T07:58:00.000Z',
        nextUpdateThreshold: '2099-12-05T08:04:00.000Z',
      });
    }
    if (url.includes('/exports/coins/') && url.includes('/liquidation-heatmap')) {
      return Response.json({
        coin: 'BTC',
        createdAt: '2026-12-05T07:30:00.000Z',
        heatmap: [
          { priceBinIndex: 0, priceBinStart: 48000, priceBinEnd: 49000, liquidationValue: 3_200_000, positionsCount: 120, mostImpactedSegment: 4 },
          { priceBinIndex: 1, priceBinStart: 49000, priceBinEnd: 50000, liquidationValue: 5_800_000, positionsCount: 180, mostImpactedSegment: 7 },
          { priceBinIndex: 2, priceBinStart: 55000, priceBinEnd: 56000, liquidationValue: 2_400_000, positionsCount: 70, mostImpactedSegment: 3 },
          { priceBinIndex: 3, priceBinStart: 62000, priceBinEnd: 63000, liquidationValue: 4_100_000, positionsCount: 95, mostImpactedSegment: 8 },
          { priceBinIndex: 4, priceBinStart: 68000, priceBinEnd: 69000, liquidationValue: 7_700_000, positionsCount: 210, mostImpactedSegment: 12 },
        ],
      });
    }
    if (url.includes('/position-metrics/coin/')) {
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

const runtime = await createRuntime({
  dataDir: dir,
  market,
  discordTransport: transport,
  pushplusTransport,
  hypertrackerTransport,
  cmcLiquidationTransport,
  serveStatic: true,
  logger: false,
  engineTiming: { settleMs: 80, tickThrottleMs: 80, baselineDelayMs: 80 },
  config: {
    host: '127.0.0.1',
    port: 8799,
    hypertrackerApiKey: 'e2e-hypertracker-key',
    dataDir: dir,
    okxRestBase: 'https://openapi.okx.com',
    okxWsUrl: 'ws://127.0.0.1:1/ws/v5/business',
  },
});

runtime.app.post('/__test__/advance', async () => {
  const current = market.getLatestClosed(symbol, timeframe)!;
  const bar: Candle = {
    instId: symbol,
    timeframe,
    openTime: current.openTime + 300_000,
    open: current.close,
    high: current.close + 10,
    low: 0,
    close: current.close + 5,
    volume: 1500,
    vol: 150,
    volCcy: 150,
    volCcyQuote: 1500,
    confirm: true,
  };
  market.pushClosed(bar);
  return { ok: true, bar };
});

runtime.app.get('/__test__/state', async () => ({
  sentMessages,
  pushplusMessages,
  events: runtime.store.listEvents({ limit: 20 }),
  rules: runtime.store.listRules(),
}));

await startRuntime(runtime);
console.log(`[e2e-fixture] listening on http://127.0.0.1:8799 · data ${dir}`);

const shutdown = async () => {
  try {
    await runtime.stop();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    process.exit(0);
  }
};
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
