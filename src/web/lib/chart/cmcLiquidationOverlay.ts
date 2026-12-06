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
  const size = chart.getSize('candle_pane');
  if (!size) return [];
  // Use the actual candle-pane Y-axis range, including its top/bottom padding.
  // Using only the visible candles' high/low drops upper CMC levels that are
  // still inside the plot area (and made the set look timeframe-dependent).
  const topValue = (chart.convertFromPixel([{ y: 0 }], { paneId: 'candle_pane' }) as Array<{ value?: number }>)[0];
  const bottomValue = (chart.convertFromPixel([{ y: size.height }], { paneId: 'candle_pane' }) as Array<{ value?: number }>)[0];
  let low = Number(topValue?.value);
  let high = Number(bottomValue?.value);
  if (!Number.isFinite(low) || !Number.isFinite(high)) {
    const chartBars = chart.getDataList().slice(Math.max(0, range.from), range.to + 1);
    if (!chartBars.length) return [];
    low = Math.min(...chartBars.map((bar) => bar.low));
    high = Math.max(...chartBars.map((bar) => bar.high));
  }
  if (low > high) [low, high] = [high, low];
  if (!(high > low)) return [];
  const maxWidth = Math.min(190, Math.max(54, size.width * 0.27));
  const right = size.width - 3;
  const visible = [...state.map.longBuckets, ...state.map.shortBuckets]
    .filter((bucket) => bucket.amount > 0 && bucket.price >= low && bucket.price <= high)
    .sort((a, b) => a.price - b.price);
  if (!visible.length) return [];
  const maxAmount = Math.max(...visible.map((bucket) => bucket.amount));
  if (!(maxAmount > 0)) return [];
  const figures: OverlayFigure[] = [];
  for (const bucket of visible) {
    const y = priceY(chart, bucket.price);
    if (y === null || y < -1 || y > size.height + 1) continue;
    // Log width keeps sub-$1k levels visible beside multi-million clusters;
    // every level gets a minimum 2px mark instead of disappearing.
    const width = Math.max(2, (Math.log1p(bucket.amount) / Math.log1p(maxAmount)) * maxWidth);
    figures.push({
      type: 'rect',
      attrs: { x: right - width, y: y - 0.75, width, height: 1.5 },
      styles: { style: 'fill', color: BAND_COLORS[bandIndex(bucket.leverage)] },
      ignoreEvent: true,
    });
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
        settings: { enabled: false, showKeyLevels: true, expandRange: true },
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
