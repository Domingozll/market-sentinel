import { useEffect, useMemo, useRef } from 'react';
import * as echarts from 'echarts';
import type { CmcLiquidationBucket, CmcLiquidationMap } from '../../shared/types';
import { formatCompact, formatPrice } from '../lib/format';

const AXIS_COLOR = '#5b7280';
const GRID_LINE = 'rgba(80,110,120,.16)';

const BANDS = [
  { name: '1x–4x', min: 1, max: 4, color: '#4f9bff' },
  { name: '5x–9x', min: 5, max: 9, color: '#31d7c2' },
  { name: '10x–24x', min: 10, max: 24, color: '#f1c56d' },
  { name: '25x–49x', min: 25, max: 999, color: '#ef7c6f' },
] as const;

function useChart(
  option: echarts.EChartsOption,
  className: string,
  testId: string,
  onZoom?: (chart: echarts.ECharts, event?: unknown) => void,
) {
  const ref = useRef<HTMLDivElement>(null);
  const onZoomRef = useRef(onZoom);
  useEffect(() => { onZoomRef.current = onZoom; }, [onZoom]);
  useEffect(() => {
    if (!ref.current) return;
    const chart = echarts.init(ref.current, undefined, { renderer: 'canvas' });
    const observer = new ResizeObserver(() => chart.resize());
    observer.observe(ref.current);
    const handleZoom = (event: unknown) => onZoomRef.current?.(chart, event);
    chart.on('datazoom', handleZoom);
    chart.setOption(option, true);
    return () => {
      chart.off('datazoom', handleZoom);
      observer.disconnect();
      chart.dispose();
    };
  }, [className, option, testId]);
  return <div ref={ref} className={className} data-testid={testId} />;
}

function niceMax(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  const normalized = value / power;
  const step = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
  return step * power;
}

function dataZoomScope(chart: echarts.ECharts, event?: unknown): { start: number; end: number } {
  const raw = event as { start?: number; end?: number; batch?: Array<{ start?: number; end?: number }> } | undefined;
  const eventZoom = raw?.batch?.[0] ?? raw;
  const option = chart.getOption() as { dataZoom?: Array<{ start?: number; end?: number }> };
  const zoom = eventZoom ?? option.dataZoom?.[0];
  return {
    start: Math.max(0, Math.min(100, Number(zoom?.start ?? 0))),
    end: Math.max(0, Math.min(100, Number(zoom?.end ?? 100))),
  };
}

type SideBucket = CmcLiquidationBucket & { side: 'long' | 'short' };

function compactAxis(value: number) {
  return formatCompact(value);
}

export function CmcLiquidationChart({ map }: { map: CmcLiquidationMap }) {
  const option = useMemo<echarts.EChartsOption>(() => {
    const sides: SideBucket[] = [
      ...map.longBuckets.map((bucket) => ({ ...bucket, side: 'long' as const })),
      ...map.shortBuckets.map((bucket) => ({ ...bucket, side: 'short' as const })),
    ];
    const allPrices = sides.map((bucket) => bucket.price);
    const minPrice = allPrices.length ? Math.floor(Math.min(...allPrices) * 0.98) : 0;
    const maxPrice = allPrices.length ? Math.ceil(Math.max(...allPrices) * 1.02) : 1;
    const longLine: [number, number][] = [
      ...map.longBuckets.map((bucket): [number, number] => [bucket.price, bucket.cumulative]),
      [map.mark, 0],
    ];
    const shortLine: [number, number][] = [
      [map.mark, 0],
      ...map.shortBuckets.map((bucket): [number, number] => [bucket.price, bucket.cumulative]),
    ];
    const bandSeries = BANDS.map((band) => ({
      name: band.name,
      type: 'bar' as const,
      yAxisIndex: 0,
      xAxisIndex: 0,
      barWidth: 2,
      clip: true,
      itemStyle: { color: band.color, opacity: 0.9 },
      data: sides
        .filter((bucket) => bucket.leverage >= band.min && bucket.leverage <= band.max)
        .map((bucket) => ({
          value: [bucket.price, bucket.amount],
          bucket,
        })),
    }));
    const nearestBucket = (price: number): SideBucket | null => {
      let best: SideBucket | null = null;
      let distance = Infinity;
      for (const bucket of sides) {
        const next = Math.abs(bucket.price - price);
        if (next < distance) {
          distance = next;
          best = bucket;
        }
      }
      return best;
    };
    return {
      backgroundColor: 'transparent',
      animation: false,
      color: ['#ef7c6f', '#31d7c2', ...BANDS.map((band) => band.color)],
      grid: { left: 64, right: 72, bottom: 58, top: 28, containLabel: false },
      legend: {
        top: 0,
        left: 8,
        right: 76,
        type: 'scroll',
        itemGap: 8,
        itemWidth: 10,
        itemHeight: 6,
        textStyle: { color: AXIS_COLOR, fontSize: 9 },
        data: ['多头累计', '空头累计', ...BANDS.map((band) => band.name)],
      },
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'line', lineStyle: { color: '#d4e2ea', opacity: 0.55 } },
        backgroundColor: 'rgba(8,16,21,.97)',
        borderColor: '#28424a',
        textStyle: { color: '#cfe0e8', fontSize: 10 },
        formatter: (params: unknown) => {
          const list = Array.isArray(params) ? params : [params];
          const withBucket = list.find((item) => {
            const data = (item as { data?: { bucket?: SideBucket } }).data;
            return Boolean(data?.bucket);
          }) as { data?: { bucket?: SideBucket } } | undefined;
          const first = list[0] as { axisValue?: number; value?: [number, number] } | undefined;
          const bucket = withBucket?.data?.bucket
            ?? nearestBucket(Number(first?.axisValue ?? first?.value?.[0] ?? map.mark));
          if (!bucket) return '';
          return [
            `<b>${formatPrice(bucket.price)} – ${formatPrice(bucket.endPrice)}</b>`,
            `方向：${bucket.side === 'long' ? '多头' : '空头'}`,
            `杠杆：${bucket.leverage}x`,
            `清算仓位价值：${formatCompact(bucket.amount)} USD`,
            `累计：${formatCompact(bucket.cumulative)} USD`,
          ].join('<br/>');
        },
      },
      xAxis: {
        type: 'value',
        min: minPrice,
        max: maxPrice,
        axisLabel: { color: AXIS_COLOR, fontSize: 8, formatter: (value: number) => formatPrice(value), hideOverlap: true },
        splitLine: { lineStyle: { color: GRID_LINE } },
        axisLine: { show: false },
      },
      yAxis: [
        {
          type: 'value',
          axisLabel: { color: AXIS_COLOR, fontSize: 8, formatter: compactAxis },
          splitLine: { lineStyle: { color: GRID_LINE } },
          axisLine: { show: false },
        },
        {
          type: 'value',
          position: 'right',
          axisLabel: { color: AXIS_COLOR, fontSize: 8, formatter: compactAxis },
          splitLine: { show: false },
          axisLine: { show: false },
        },
      ],
      dataZoom: [
        {
          type: 'inside',
          xAxisIndex: 0,
          filterMode: 'none',
          start: 0,
          end: 100,
          moveOnMouseMove: true,
          zoomOnMouseWheel: true,
        },
        {
          type: 'slider',
          xAxisIndex: 0,
          start: 0,
          end: 100,
          height: 14,
          bottom: 6,
          borderColor: '#223741',
          backgroundColor: '#0b151b',
          fillerColor: 'rgba(49,215,194,.12)',
          handleStyle: { color: '#31d7c2' },
          textStyle: { color: AXIS_COLOR, fontSize: 8 },
          labelFormatter: (value: number) => formatPrice(value),
        },
      ],
      series: [
        ...bandSeries.map((series, index) => (index === 0 ? {
          ...series,
          markLine: {
            silent: true,
            symbol: 'none',
            lineStyle: { color: '#f1c56d', type: 'dashed', width: 1 },
            label: {
              show: true,
              position: 'insideEndTop',
              rotate: 0,
              formatter: () => `${map.symbol} ${formatPrice(map.mark)}`,
              color: '#f1c56d',
              fontSize: 8,
              backgroundColor: 'rgba(8,16,21,.9)',
              padding: [2, 3],
            },
            data: [{ xAxis: map.mark }],
          },
        } : series)),
        {
          name: '多头累计',
          type: 'line',
          yAxisIndex: 1,
          data: longLine,
          showSymbol: false,
          smooth: false,
          clip: true,
          lineStyle: { width: 1.4, color: '#ef7c6f' },
          areaStyle: { color: 'rgba(239,124,111,.18)' },
          itemStyle: { color: '#ef7c6f' },
          z: 3,
        },
        {
          name: '空头累计',
          type: 'line',
          yAxisIndex: 1,
          data: shortLine,
          showSymbol: false,
          smooth: false,
          clip: true,
          lineStyle: { width: 1.4, color: '#31d7c2' },
          areaStyle: { color: 'rgba(49,215,194,.16)' },
          itemStyle: { color: '#31d7c2' },
          z: 3,
        },
      ],
    };
  }, [map]);

  const onZoom = useMemo(() => (chart: echarts.ECharts, event?: unknown) => {
    const { start, end } = dataZoomScope(chart, event);
    const allPrices = [
      ...map.longBuckets.map((bucket) => bucket.price),
      ...map.shortBuckets.map((bucket) => bucket.price),
    ];
    if (!allPrices.length) return;
    const minPrice = Math.floor(Math.min(...allPrices) * 0.98);
    const maxPrice = Math.ceil(Math.max(...allPrices) * 1.02);
    const low = minPrice + ((maxPrice - minPrice) * start) / 100;
    const high = minPrice + ((maxPrice - minPrice) * end) / 100;
    const visible = [
      ...map.longBuckets.map((bucket) => ({ ...bucket, side: 'long' as const })),
      ...map.shortBuckets.map((bucket) => ({ ...bucket, side: 'short' as const })),
    ].filter((bucket) => bucket.price >= low && bucket.price <= high);
    if (!visible.length) return;
    chart.setOption({
      yAxis: [
        { max: niceMax(Math.max(...visible.map((bucket) => bucket.amount))) },
        { max: niceMax(Math.max(...visible.map((bucket) => bucket.cumulative))) },
      ],
    });
  }, [map]);

  return useChart(option, 'ht-chart cmc-liquidation-chart', 'cmc-liquidation-chart', onZoom);
}
