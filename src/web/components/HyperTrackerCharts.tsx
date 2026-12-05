import { useEffect, useMemo, useRef } from 'react';
import * as echarts from 'echarts';
import type {
  HyperTrackerHeatmap,
  HyperTrackerOiHistory,
  HyperTrackerVolumeHistory,
} from '../../shared/types';
import { formatCompact, formatDateTime, formatPrice } from '../lib/format';

const AXIS_COLOR = '#5b7280';
const GRID_LINE = 'rgba(80,110,120,.16)';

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

function grid(left = 70, right = 30, bottom = 64, top = 20) {
  return { left, right, bottom, top, containLabel: false };
}

function compactAxis(value: number) {
  return formatCompact(value);
}

function dayKey(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function volumeForTime(volume: HyperTrackerVolumeHistory, time: number): number | null {
  const key = dayKey(time);
  const exact = volume.points.find((point) => dayKey(point.time) === key);
  if (exact) return exact.volumeQuote;
  const previous = [...volume.points].reverse().find((point) => point.time <= time);
  return previous?.volumeQuote ?? null;
}

function nearestBinIndex(heatmap: HyperTrackerHeatmap): number {
  const bins = heatmap.bins;
  const containing = bins.findIndex((bin) => bin.priceBinStart <= heatmap.markPx && bin.priceBinEnd >= heatmap.markPx);
  if (containing >= 0) return containing;
  return bins.reduce((best, bin, index) => {
    const bestMid = Math.abs((bins[best].priceBinStart + bins[best].priceBinEnd) / 2 - heatmap.markPx);
    const mid = Math.abs((bin.priceBinStart + bin.priceBinEnd) / 2 - heatmap.markPx);
    return mid < bestMid ? index : best;
  }, 0);
}

export function LiquidationHeatmapChart({ heatmap }: { heatmap: HyperTrackerHeatmap }) {
  const option = useMemo<echarts.EChartsOption>(() => {
    const bins = heatmap.bins;
    const categories = bins.map((bin) => formatPrice(bin.priceBinStart));
    const markIndex = nearestBinIndex(heatmap);
    const longBars = bins.map((bin) => {
      const mid = (bin.priceBinStart + bin.priceBinEnd) / 2;
      return mid <= heatmap.markPx ? bin.liquidationValue : 0;
    });
    const shortBars = bins.map((bin) => {
      const mid = (bin.priceBinStart + bin.priceBinEnd) / 2;
      return mid > heatmap.markPx ? bin.liquidationValue : 0;
    });
    const longCumulative: (number | null)[] = Array(bins.length).fill(null);
    const shortCumulative: (number | null)[] = Array(bins.length).fill(null);
    let running = 0;
    for (let index = markIndex; index >= 0; index--) {
      running += longBars[index];
      longCumulative[index] = running;
    }
    running = 0;
    for (let index = markIndex; index < bins.length; index++) {
      running += shortBars[index];
      shortCumulative[index] = running;
    }
    // Start with the complete price range. The user can zoom/pan explicitly;
    // never open the chart already cropped to a local slice.
    const xStart = 0;
    const xEnd = 100;
    return {
      backgroundColor: 'transparent',
      animation: false,
      color: ['#ef7c6f', '#31d7c2', '#ef7c6f', '#31d7c2'],
      grid: grid(68, 68, 62, 26),
      legend: {
        top: 0,
        left: 8,
        right: 76,
        type: 'scroll',
        itemGap: 8,
        textStyle: { color: AXIS_COLOR, fontSize: 9 },
        itemWidth: 10,
        itemHeight: 6,
        data: ['多头分桶', '空头分桶', '多头累计面积', '空头累计面积'],
      },
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'line' },
        backgroundColor: 'rgba(8,16,21,.96)',
        borderColor: '#28424a',
        textStyle: { color: '#cfe0e8', fontSize: 10 },
        formatter: (params: unknown) => {
          const list = Array.isArray(params) ? params : [params];
          const index = (list[0] as { dataIndex?: number } | undefined)?.dataIndex;
          const bin = index !== undefined ? bins[index] : null;
          if (!bin) return '';
          return [
            `<b>${formatPrice(bin.priceBinStart)} – ${formatPrice(bin.priceBinEnd)}</b>`,
            `分桶清算值：${formatCompact(bin.liquidationValue)} USD`,
            `多头累计：${formatCompact(longCumulative[index!] ?? 0)} USD`,
            `空头累计：${formatCompact(shortCumulative[index!] ?? 0)} USD`,
            `仓位数量：${bin.positionsCount}`,
          ].join('<br/>');
        },
      },
      xAxis: {
        type: 'category',
        data: categories,
        axisLabel: { color: AXIS_COLOR, fontSize: 8, interval: 'auto', hideOverlap: true },
        axisTick: { show: false },
        axisLine: { lineStyle: { color: '#25404a' } },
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
          start: xStart,
          end: xEnd,
          moveOnMouseMove: true,
          zoomOnMouseWheel: true,
        },
        {
          type: 'slider',
          xAxisIndex: 0,
          start: xStart,
          end: xEnd,
          height: 14,
          bottom: 6,
          borderColor: '#223741',
          backgroundColor: '#0b151b',
          fillerColor: 'rgba(49,215,194,.12)',
          handleStyle: { color: '#31d7c2' },
          textStyle: { color: AXIS_COLOR, fontSize: 8 },
        },
      ],
      series: [
        {
          name: '多头分桶',
          type: 'bar',
          yAxisIndex: 0,
          barWidth: '58%',
          clip: true,
          data: longBars,
          itemStyle: { color: '#ef7c6f', opacity: 0.82 },
          markLine: bins.length ? {
            silent: true,
            symbol: 'none',
            lineStyle: { color: '#f1c56d', type: 'dashed', width: 1 },
            label: {
              show: true,
              position: 'insideEndTop',
              formatter: () => `标记价 ${formatPrice(heatmap.markPx)}`,
              color: '#f1c56d',
              fontSize: 8,
            },
            data: [{ xAxis: categories[markIndex] }],
          } : undefined,
        },
        {
          name: '空头分桶',
          type: 'bar',
          yAxisIndex: 0,
          barWidth: '58%',
          clip: true,
          data: shortBars,
          itemStyle: { color: '#31d7c2', opacity: 0.82 },
        },
        {
          name: '多头累计面积',
          type: 'line',
          yAxisIndex: 1,
          data: longCumulative,
          symbol: 'none',
          smooth: true,
          connectNulls: false,
          lineStyle: { width: 1.5, color: '#ef7c6f' },
          areaStyle: { color: 'rgba(239,124,111,.18)' },
          clip: true,
          z: 3,
        },
        {
          name: '空头累计面积',
          type: 'line',
          yAxisIndex: 1,
          data: shortCumulative,
          symbol: 'none',
          smooth: true,
          connectNulls: false,
          lineStyle: { width: 1.5, color: '#31d7c2' },
          areaStyle: { color: 'rgba(49,215,194,.16)' },
          clip: true,
          z: 3,
        },
      ],
    };
  }, [heatmap]);

  const onZoom = useMemo(() => (chart: echarts.ECharts, event?: unknown) => {
    const bins = heatmap.bins;
    if (!bins.length) return;
    const { start, end } = dataZoomScope(chart, event);
    const from = Math.max(0, Math.floor((bins.length * start) / 100));
    const to = Math.min(bins.length, Math.ceil((bins.length * end) / 100));
    if (to <= from) return;
    let maxAmount = 0;
    let maxCumulative = 0;
    let runningLong = 0;
    let runningShort = 0;
    const markIndex = nearestBinIndex(heatmap);
    const longBars = bins.map((bin) => {
      const mid = (bin.priceBinStart + bin.priceBinEnd) / 2;
      return mid <= heatmap.markPx ? bin.liquidationValue : 0;
    });
    const shortBars = bins.map((bin) => {
      const mid = (bin.priceBinStart + bin.priceBinEnd) / 2;
      return mid > heatmap.markPx ? bin.liquidationValue : 0;
    });
    const longCumulative: (number | null)[] = Array(bins.length).fill(null);
    const shortCumulative: (number | null)[] = Array(bins.length).fill(null);
    for (let index = markIndex; index >= 0; index--) {
      runningLong += longBars[index];
      longCumulative[index] = runningLong;
    }
    for (let index = markIndex; index < bins.length; index++) {
      runningShort += shortBars[index];
      shortCumulative[index] = runningShort;
    }
    for (let index = from; index < to; index++) {
      maxAmount = Math.max(maxAmount, longBars[index], shortBars[index]);
      maxCumulative = Math.max(maxCumulative, longCumulative[index] ?? 0, shortCumulative[index] ?? 0);
    }
    chart.setOption({
      yAxis: [
        { max: niceMax(maxAmount) },
        { max: niceMax(maxCumulative) },
      ],
    });
  }, [heatmap]);

  return useChart(option, 'ht-chart ht-liquidation-chart', 'liquidation-heatmap-chart', onZoom);
}

export function OiHistoryChart({
  history,
  volume,
}: {
  history: HyperTrackerOiHistory;
  volume: HyperTrackerVolumeHistory;
}) {
  const option = useMemo<echarts.EChartsOption>(() => {
    const points = history.points;
    const volumePoints = volume.points;
    return {
      backgroundColor: 'transparent',
      animation: false,
      color: ['#4f9bff', '#ef7c6f', '#75a7d8'],
      grid: grid(64, 68, 56, 26),
      legend: {
        top: 0,
        left: 8,
        right: 76,
        type: 'scroll',
        itemGap: 8,
        textStyle: { color: AXIS_COLOR, fontSize: 9 },
        itemWidth: 10,
        itemHeight: 6,
        data: ['总 OI', '多头 OI', '日交易量'],
      },
      tooltip: {
        trigger: 'axis',
        backgroundColor: 'rgba(8,16,21,.96)',
        borderColor: '#28424a',
        textStyle: { color: '#cfe0e8', fontSize: 10 },
        formatter: (params: unknown) => {
          const list = Array.isArray(params) ? params : [params];
          const oiParam = list.find((item) => (item as { seriesName?: string }).seriesName === '总 OI') as
            { value?: [number, number]; dataIndex?: number } | undefined;
          const first = list[0] as { dataIndex?: number } | undefined;
          const point = oiParam?.value
            ? points.find((item) => item.time === oiParam.value?.[0]) ?? null
            : first?.dataIndex !== undefined ? points[first.dataIndex] ?? null : null;
          if (!point) return '';
          const volumeValue = volumeForTime(volume, point.time);
          return [
            `<b>${formatDateTime(point.time)}</b>`,
            `总 OI：${formatCompact(point.totalPositionValue)} USD`,
            `多头 OI：${formatCompact(point.totalPositionValueLong)} USD`,
            `仓位数量：${point.positionCount}`,
            volumeValue === null ? '' : `日交易量：${formatCompact(volumeValue)} USD`,
          ].filter(Boolean).join('<br/>');
        },
      },
      xAxis: {
        type: 'time',
        axisLabel: { color: AXIS_COLOR, fontSize: 8, formatter: (value: number) => formatDateTime(value, false), hideOverlap: true },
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
        { type: 'inside', xAxisIndex: 0, start: 0, end: 100 },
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
          labelFormatter: (value: number) => formatDateTime(value, false),
        },
      ],
      series: [
        {
          name: '日交易量',
          type: 'bar',
          yAxisIndex: 1,
          data: volumePoints.map((point) => [point.time, point.volumeQuote]),
          itemStyle: { color: 'rgba(117,167,216,.36)', borderRadius: [2, 2, 0, 0] },
          barMaxWidth: 14,
          clip: true,
        },
        {
          name: '总 OI',
          type: 'line',
          yAxisIndex: 0,
          showSymbol: false,
          smooth: false,
          data: points.map((point) => [point.time, point.totalPositionValue]),
          lineStyle: { width: 1.6, color: '#4f9bff' },
          areaStyle: { color: 'rgba(79,155,255,.08)' },
          clip: true,
          itemStyle: { color: '#4f9bff' },
        },
        {
          name: '多头 OI',
          type: 'line',
          yAxisIndex: 0,
          showSymbol: false,
          smooth: false,
          data: points.map((point) => [point.time, point.totalPositionValueLong]),
          lineStyle: { width: 1, color: '#ef7c6f' },
          itemStyle: { color: '#ef7c6f' },
          clip: true,
        },
      ],
    };
  }, [history, volume]);
  return useChart(option, 'ht-chart ht-oi-history-chart', 'oi-history-chart');
}
