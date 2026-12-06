import { registerOverlay, type Chart, type OverlayFigure } from 'klinecharts';
import type { CmcLiquidationMap } from '../../../shared/types';
import { formatPrice } from '../format';
import type { CmcLiquidationSettings } from './types';

export const CMC_LIQUIDATION_OVERLAY = 'MS_CMC_LIQUIDATION';

export interface CmcLiquidationOverlayState {
  settings: CmcLiquidationSettings;
  map: CmcLiquidationMap | null;
  revision: number;
}

const BINS = 72;
const BAND_COLORS = ['#4f9bff', '#31d7c2', '#f1c56d', '#ef7c6f'] as const;

let registered = false;

function bandIndex(leverage: number): number {
  if (leverage <= 4) return 0;
  if (leverage <= 9) return 1;
  if (leverage <= 24) return 2;
  return 3;
}

function priceY(chart: Chart, value: number): number | null {
  const coordinate = chart.convertToPixel({ value }, { paneId: 'candle_pane' }) as { y?: number };
  return typeof coordinate.y === 'number' ? coordinate.y : null;
}

function createFigures(chart: Chart, state: CmcLiquidationOverlayState): OverlayFigure[] {
  if (!state.settings.enabled || !state.map) return [];
  const range = chart.getVisibleRange();
  const chartBars = chart.getDataList().slice(Math.max(0, range.from), range.to + 1);
  if (!chartBars.length) return [];
  const low = Math.min(...chartBars.map((bar) => bar.low));
  const high = Math.max(...chartBars.map((bar) => bar.high));
  if (!(high > low)) return [];
  const size = chart.getSize('candle_pane');
  if (!size) return [];
  const maxWidth = Math.min(190, Math.max(54, size.width * 0.27));
  const right = size.width - 3;
  const bins = Array.from({ length: BINS }, (_, index) => ({
    low: low + ((high - low) * index) / BINS,
    high: low + ((high - low) * (index + 1)) / BINS,
    amounts: [0, 0, 0, 0] as [number, number, number, number],
    total: 0,
  }));
  for (const bucket of [...state.map.longBuckets, ...state.map.shortBuckets]) {
    if (!(bucket.amount > 0) || bucket.price < low || bucket.price > high) continue;
    const index = Math.min(BINS - 1, Math.max(0, Math.floor(((bucket.price - low) / (high - low)) * BINS)));
    const band = bandIndex(bucket.leverage);
    bins[index].amounts[band] += bucket.amount;
    bins[index].total += bucket.amount;
  }
  const maxTotal = Math.max(...bins.map((bin) => bin.total), 0);
  if (!(maxTotal > 0)) return [];
  const figures: OverlayFigure[] = [];
  for (const bin of bins) {
    if (!(bin.total > 0)) continue;
    const top = priceY(chart, bin.high);
    const bottom = priceY(chart, bin.low);
    if (top === null || bottom === null) continue;
    const y = Math.min(top, bottom);
    const height = Math.max(1, Math.abs(bottom - top));
    if (y > size.height || y + height < 0) continue;
    const width = Math.max(2, Math.sqrt(bin.total / maxTotal) * maxWidth);
    let cursor = right;
    for (let band = 0; band < bin.amounts.length; band++) {
      const amount = bin.amounts[band];
      if (!(amount > 0)) continue;
      const segment = (amount / bin.total) * width;
      figures.push({
        type: 'rect',
        attrs: { x: cursor - segment, y, width: Math.max(0.6, segment), height: Math.max(1, height - 0.5) },
        styles: { style: 'fill', color: BAND_COLORS[band] },
        ignoreEvent: true,
      });
      cursor -= segment;
    }
  }
  if (state.settings.showKeyLevels) {
    const levels = [
      { value: state.map.keyLevels.shorts, label: 'S', color: BAND_COLORS[1] },
      { value: state.map.keyLevels.longs, label: 'L', color: BAND_COLORS[3] },
    ];
    for (const level of levels) {
      if (!level.value) continue;
      const y = priceY(chart, level.value.level);
      if (y === null || y < 0 || y > size.height) continue;
      figures.push({
        type: 'line',
        attrs: { coordinates: [{ x: right - maxWidth - 4, y }, { x: right, y }] },
        styles: { color: level.color, size: 1, style: 'dashed' },
        ignoreEvent: true,
      });
      figures.push({
        type: 'text',
        attrs: {
          x: right - maxWidth - 6,
          y,
          text: `${level.label} ${formatPrice(level.value.level)}`,
          baseline: 'middle',
          align: 'right',
        },
        styles: { color: level.color, size: 8, backgroundColor: '#080d13', paddingLeft: 3, paddingRight: 3 },
        ignoreEvent: true,
      });
    }
  }
  return figures;
}

export function registerCmcLiquidationOverlay(): void {
  if (registered) return;
  registered = true;
  registerOverlay<CmcLiquidationOverlayState>({
    name: CMC_LIQUIDATION_OVERLAY,
    totalStep: 1,
    lock: true,
    needDefaultPointFigure: false,
    needDefaultXAxisFigure: false,
    needDefaultYAxisFigure: false,
    createPointFigures: ({ chart, overlay }) => {
      const state = overlay.extendData as CmcLiquidationOverlayState | undefined;
      return createFigures(chart, state ?? {
        settings: { enabled: false, showKeyLevels: true },
        map: null,
        revision: 0,
      });
    },
  });
}

export function forceCmcLiquidationRedraw(chart: Chart, state: CmcLiquidationOverlayState): void {
  const overlay = chart.getOverlays({ name: CMC_LIQUIDATION_OVERLAY })[0];
  if (!overlay) return;
  const last = chart.getDataList().at(-1);
  const points = last ? [{ timestamp: last.timestamp, value: last.close }] : overlay.points;
  const extendData = { ...state, revision: state.revision + 1 };
  overlay.extendData = extendData;
  chart.overrideOverlay({ id: overlay.id, points, extendData });
}
