import { useMemo } from 'react';
import type { HyperliquidLiquidationMap } from '../../shared/types';
import { formatCompact, formatPrice } from '../lib/format';

const WIDTH = 1000;
const HEIGHT = 580;
const MARGIN = { top: 24, right: 92, bottom: 32, left: 92 };
const PLOT_W = WIDTH - MARGIN.left - MARGIN.right;
const PLOT_H = HEIGHT - MARGIN.top - MARGIN.bottom;

function priceLabel(value: number): string {
  return value > 0 ? formatPrice(value) : '—';
}

export function LiquidationMapChart({ map }: { map: HyperliquidLiquidationMap }) {
  const chart = useMemo(() => {
    const bands = map.bands.filter((band) => band.totalNotional > 0);
    const min = map.range.min;
    const max = map.range.max;
    const maxBar = Math.max(1, ...bands.map((band) => band.totalNotional));
    const centerX = MARGIN.left + PLOT_W / 2;
    const halfW = PLOT_W / 2 - 12;
    const y = (price: number) => MARGIN.top + ((max - price) / Math.max(max - min, 1e-9)) * PLOT_H;
    const currentY = y(map.markPx);
    const bars = bands.map((band) => {
      const priceY = y(band.price);
      const longW = (band.longNotional / maxBar) * halfW;
      const shortW = (band.shortNotional / maxBar) * halfW;
      return { ...band, priceY, longW, shortW };
    });
    const ticks = Array.from({ length: 6 }, (_, index) => {
      const price = max - ((max - min) * index) / 5;
      return { price, y: y(price) };
    });
    return { bands, bars, centerX, halfW, currentY, ticks, maxBar };
  }, [map]);

  if (!map.bands.length) {
    return <div className="liq-map-empty">当前价格范围内没有可绘制的清算仓位。</div>;
  }

  return (
    <div className="liq-map-chart" data-testid="liq-map-chart">
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        className="liq-map-svg"
        role="img"
        aria-label={`${map.coin} Hyperliquid 清算地图，多头清算 ${formatCompact(map.longNotional)} 美元，空头清算 ${formatCompact(map.shortNotional)} 美元`}
      >
        <rect x="0" y="0" width={WIDTH} height={HEIGHT} fill="transparent" />
        {chart.ticks.map((tick) => (
          <g key={tick.price}>
            <line
              x1={MARGIN.left}
              x2={WIDTH - MARGIN.right}
              y1={tick.y}
              y2={tick.y}
              className="liq-map-grid"
            />
            <text x={MARGIN.left - 12} y={tick.y + 3} textAnchor="end" className="liq-map-axis-label">
              {priceLabel(tick.price)}
            </text>
          </g>
        ))}
        <line x1={chart.centerX} x2={chart.centerX} y1={MARGIN.top} y2={MARGIN.top + PLOT_H} className="liq-map-center" />
        {chart.bars.map((bar) => (
          <g key={bar.price}>
            {bar.longNotional > 0 ? (
              <rect
                x={chart.centerX - bar.longW}
                y={bar.priceY - Math.max(1, Math.min(4, PLOT_H / Math.max(chart.bands.length, 1) * 0.7)) / 2}
                width={Math.max(1, bar.longW)}
                height={Math.max(1.5, Math.min(4, PLOT_H / Math.max(chart.bands.length, 1) * 0.7))}
                className="liq-map-bar liq-map-bar-long"
                rx="1"
              >
                <title>{`${priceLabel(bar.price)} · 多头 ${formatCompact(bar.longNotional)} USD · ${((bar.price - map.markPx) / map.markPx * 100).toFixed(2)}%`}</title>
              </rect>
            ) : null}
            {bar.shortNotional > 0 ? (
              <rect
                x={chart.centerX}
                y={bar.priceY - Math.max(1, Math.min(4, PLOT_H / Math.max(chart.bands.length, 1) * 0.7)) / 2}
                width={Math.max(1, bar.shortW)}
                height={Math.max(1.5, Math.min(4, PLOT_H / Math.max(chart.bands.length, 1) * 0.7))}
                className="liq-map-bar liq-map-bar-short"
                rx="1"
              >
                <title>{`${priceLabel(bar.price)} · 空头 ${formatCompact(bar.shortNotional)} USD · ${((bar.price - map.markPx) / map.markPx * 100).toFixed(2)}%`}</title>
              </rect>
            ) : null}
          </g>
        ))}
        <line
          x1={MARGIN.left}
          x2={WIDTH - MARGIN.right}
          y1={chart.currentY}
          y2={chart.currentY}
          className="liq-map-current-line"
        />
        <rect x={WIDTH - MARGIN.right + 8} y={chart.currentY - 10} width="76" height="20" rx="3" className="liq-map-current-badge" />
        <text x={WIDTH - MARGIN.right + 14} y={chart.currentY + 3.5} className="liq-map-current-label">
          {priceLabel(map.markPx)}
        </text>
        <text x={MARGIN.left} y={HEIGHT - 10} className="liq-map-foot-label">← 多头清算</text>
        <text x={WIDTH - MARGIN.right} y={HEIGHT - 10} textAnchor="end" className="liq-map-foot-label">空头清算 →</text>
      </svg>
      <div className="liq-map-legend">
        <span><i className="liq-map-dot long" /> 多头清算 / 下方</span>
        <span><i className="liq-map-dot short" /> 空头清算 / 上方</span>
        <span className="muted-small">柱宽 = 估算/实际清算名义价值；悬停查看价格档位</span>
      </div>
    </div>
  );
}
