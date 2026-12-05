import { useEffect, useMemo, useRef } from 'react';
import * as echarts from 'echarts';
import type {
  HyperTrackerHeatmap,
  HyperTrackerOiHistory,
  HyperTrackerOiSnapshot,
} from '../../shared/types';
import { formatCompact, formatDateTime, formatPrice } from '../lib/format';

const AXIS_COLOR = '#5b7280';
const GRID_LINE = 'rgba(80,110,120,.16)';

function useChart(option: echarts.EChartsOption, className: string, testId: string) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    const chart = echarts.init(ref.current, undefined, { renderer: 'canvas' });
    const observer = new ResizeObserver(() => chart.resize());
    observer.observe(ref.current);
    chart.setOption(option, true);
    return () => {
      observer.disconnect();
      chart.dispose();
    };
  }, [className, option, testId]);
  return <div ref={ref} className={className} data-testid={testId} />;
}

function baseGrid(left = 70, right = 30, bottom = 64, top = 20) {
  return { left, right, bottom, top, containLabel: false };
}

function compactAxis(value: number) {
  return formatCompact(value);
}

export function LiquidationHeatmapChart({ heatmap }: { heatmap: HyperTrackerHeatmap }) {
  const option = useMemo<echarts.EChartsOption>(() => {
    const bins = heatmap.bins;
    const categories = bins.map((bin) => `${formatPrice(bin.priceBinStart)}–${formatPrice(bin.priceBinEnd)}`);
    const longValues = bins.map((bin) => {
      const mid = (bin.priceBinStart + bin.priceBinEnd) / 2;
      return mid <= heatmap.markPx ? bin.liquidationValue : 0;
    });
    const shortValues = bins.map((bin) => {
      const mid = (bin.priceBinStart + bin.priceBinEnd) / 2;
      return mid > heatmap.markPx ? bin.liquidationValue : 0;
    });
    const containingIndex = bins.findIndex((bin) => bin.priceBinStart <= heatmap.markPx && bin.priceBinEnd >= heatmap.markPx);
    const markIndex = containingIndex >= 0
      ? containingIndex
      : bins.reduce((best, bin, index) => {
          const bestMid = Math.abs((bins[best].priceBinStart + bins[best].priceBinEnd) / 2 - heatmap.markPx);
          const mid = Math.abs((bin.priceBinStart + bin.priceBinEnd) / 2 - heatmap.markPx);
          return mid < bestMid ? index : best;
        }, 0);
    const visibleStart = bins.findIndex((bin) => bin.priceBinEnd >= heatmap.markPx * 0.6);
    const visibleEnd = bins.findLastIndex((bin) => bin.priceBinStart <= heatmap.markPx * 1.4);
    const yStart = visibleStart >= 0 ? (visibleStart / Math.max(bins.length, 1)) * 100 : 0;
    const yEnd = visibleEnd >= 0 ? ((visibleEnd + 1) / Math.max(bins.length, 1)) * 100 : 100;
    return {
      backgroundColor: 'transparent',
      animation: false,
      color: ['#ef7c6f', '#31d7c2'],
      grid: baseGrid(78, 42, 64, 22),
      legend: {
        top: 0,
        right: 4,
        textStyle: { color: AXIS_COLOR, fontSize: 9 },
        itemWidth: 8,
        itemHeight: 8,
        data: ['多头估算', '空头估算'],
      },
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: 'rgba(8,16,21,.96)',
        borderColor: '#28424a',
        textStyle: { color: '#cfe0e8', fontSize: 10 },
        formatter: (params: unknown) => {
          const list = Array.isArray(params) ? params : [params];
          const first = list[0] as { dataIndex?: number } | undefined;
          const bin = first?.dataIndex !== undefined ? bins[first.dataIndex] : null;
          if (!bin) return '';
          const total = bin.liquidationValue;
          return [
            `<b>${formatPrice(bin.priceBinStart)} – ${formatPrice(bin.priceBinEnd)}</b>`,
            `估算清算值：${formatCompact(total)} USD`,
            `仓位数量：${bin.positionsCount}`,
            `方向：按现价推断`,
          ].join('<br/>');
        },
      },
      xAxis: {
        type: 'value',
        axisLabel: { color: AXIS_COLOR, fontSize: 9, formatter: compactAxis },
        splitLine: { lineStyle: { color: GRID_LINE } },
        axisLine: { show: false },
      },
      yAxis: {
        type: 'category',
        data: categories,
        inverse: false,
        axisLabel: { color: AXIS_COLOR, fontSize: 8, interval: 'auto' },
        axisTick: { show: false },
        axisLine: { show: false },
      },
      dataZoom: [
        { type: 'inside', xAxisIndex: 0, filterMode: 'none' },
        { type: 'inside', yAxisIndex: 0, filterMode: 'filter', start: yStart, end: yEnd },
        {
          type: 'slider',
          xAxisIndex: 0,
          height: 14,
          bottom: 8,
          borderColor: '#223741',
          backgroundColor: '#0b151b',
          fillerColor: 'rgba(49,215,194,.12)',
          handleStyle: { color: '#31d7c2' },
          textStyle: { color: AXIS_COLOR, fontSize: 8 },
          labelFormatter: (value: number) => formatCompact(value),
        },
        {
          type: 'slider',
          yAxisIndex: 0,
          width: 10,
          right: 4,
          borderColor: '#223741',
          backgroundColor: '#0b151b',
          fillerColor: 'rgba(49,215,194,.12)',
          handleStyle: { color: '#31d7c2' },
          showDetail: false,
        },
      ],
      series: [
        {
          name: '多头估算',
          type: 'bar',
          stack: 'total',
          barWidth: '78%',
          data: longValues,
          itemStyle: { color: '#ef7c6f', opacity: 0.82 },
          markLine: bins.length && markIndex >= 0 ? {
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
            data: [{ yAxis: categories[markIndex] }],
          } : undefined,
        },
        {
          name: '空头估算',
          type: 'bar',
          stack: 'total',
          barWidth: '78%',
          data: shortValues,
          itemStyle: { color: '#31d7c2', opacity: 0.82 },
        },
      ],
    };
  }, [heatmap]);
  return useChart(option, 'ht-chart ht-liquidation-chart', 'liquidation-heatmap-chart');
}

export function OiOverviewChart({ overview }: { overview: HyperTrackerOiSnapshot }) {
  const option = useMemo<echarts.EChartsOption>(() => {
    const coins = overview.coins.slice(0, 30);
    const labels = coins.map((coin) => coin.coin);
    const values = coins.map((coin) => coin.totalValue);
    return {
      backgroundColor: 'transparent',
      animation: false,
      grid: baseGrid(72, 30, 38, 18),
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: 'rgba(8,16,21,.96)',
        borderColor: '#28424a',
        textStyle: { color: '#cfe0e8', fontSize: 10 },
        formatter: (params: unknown) => {
          const list = Array.isArray(params) ? params : [params];
          const item = list[0] as { dataIndex?: number } | undefined;
          const coin = item?.dataIndex !== undefined ? coins[item.dataIndex] : null;
          if (!coin) return '';
          return `<b>${coin.coin}</b><br/>全市场 OI：${formatCompact(coin.totalValue)} USD<br/>多单 ${formatCompact(coin.totalValueLong)} / 空单 ${formatCompact(coin.totalValueShort)}<br/>仓位 ${coin.count}`;
        },
      },
      xAxis: {
        type: 'value',
        axisLabel: { color: AXIS_COLOR, fontSize: 8, formatter: compactAxis },
        splitLine: { lineStyle: { color: GRID_LINE } },
        axisLine: { show: false },
      },
      yAxis: {
        type: 'category',
        data: labels,
        inverse: true,
        axisLabel: { color: AXIS_COLOR, fontSize: 9 },
        axisTick: { show: false },
        axisLine: { show: false },
      },
      dataZoom: [
        { type: 'inside', xAxisIndex: 0, start: 0, end: 100 },
        { type: 'inside', yAxisIndex: 0, filterMode: 'filter', start: 0, end: 100 },
        {
          type: 'slider',
          xAxisIndex: 0,
          height: 12,
          bottom: 4,
          borderColor: '#223741',
          backgroundColor: '#0b151b',
          fillerColor: 'rgba(49,215,194,.12)',
          handleStyle: { color: '#31d7c2' },
          textStyle: { color: AXIS_COLOR, fontSize: 8 },
        },
      ],
      series: [{
        type: 'bar',
        data: values,
        barWidth: '64%',
        itemStyle: { color: '#4f9bff', opacity: 0.85, borderRadius: [0, 2, 2, 0] },
      }],
    };
  }, [overview]);
  return useChart(option, 'ht-chart ht-oi-overview-chart', 'oi-overview-chart');
}

export function OiHistoryChart({ history }: { history: HyperTrackerOiHistory }) {
  const option = useMemo<echarts.EChartsOption>(() => {
    const points = history.points;
    return {
      backgroundColor: 'transparent',
      animation: false,
      grid: baseGrid(70, 30, 56, 18),
      legend: {
        top: 0,
        right: 4,
        textStyle: { color: AXIS_COLOR, fontSize: 9 },
        itemWidth: 10,
        itemHeight: 6,
        data: ['总 OI', '多头 OI'],
      },
      tooltip: {
        trigger: 'axis',
        backgroundColor: 'rgba(8,16,21,.96)',
        borderColor: '#28424a',
        textStyle: { color: '#cfe0e8', fontSize: 10 },
        formatter: (params: unknown) => {
          const list = Array.isArray(params) ? params : [params];
          const point = list[0]?.dataIndex !== undefined ? points[list[0].dataIndex as number] : null;
          if (!point) return '';
          return `<b>${formatDateTime(point.time)}</b><br/>总 OI：${formatCompact(point.totalPositionValue)} USD<br/>多头 OI：${formatCompact(point.totalPositionValueLong)} USD<br/>仓位：${point.positionCount}`;
        },
      },
      xAxis: {
        type: 'time',
        axisLabel: { color: AXIS_COLOR, fontSize: 8, formatter: (value: number) => formatDateTime(value, false) },
        splitLine: { lineStyle: { color: GRID_LINE } },
        axisLine: { show: false },
      },
      yAxis: {
        type: 'value',
        axisLabel: { color: AXIS_COLOR, fontSize: 8, formatter: compactAxis },
        splitLine: { lineStyle: { color: GRID_LINE } },
        axisLine: { show: false },
      },
      dataZoom: [
        { type: 'inside', xAxisIndex: 0, filterMode: 'none', start: 0, end: 100 },
        {
          type: 'slider',
          xAxisIndex: 0,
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
          name: '总 OI',
          type: 'line',
          showSymbol: false,
          smooth: false,
          data: points.map((point) => [point.time, point.totalPositionValue]),
          lineStyle: { width: 1.5, color: '#4f9bff' },
          areaStyle: { color: 'rgba(79,155,255,.12)' },
          itemStyle: { color: '#4f9bff' },
        },
        {
          name: '多头 OI',
          type: 'line',
          showSymbol: false,
          smooth: false,
          data: points.map((point) => [point.time, point.totalPositionValueLong]),
          lineStyle: { width: 1, color: '#ef7c6f' },
          itemStyle: { color: '#ef7c6f' },
        },
      ],
    };
  }, [history]);
  return useChart(option, 'ht-chart ht-oi-history-chart', 'oi-history-chart');
}
