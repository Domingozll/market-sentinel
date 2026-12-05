import { useEffect, useState } from 'react';
import {
  BarChart3,
  Info,
  Loader2,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import type { CmcLiquidationMap, CmcLiquidationStatus } from '../../shared/types';
import { api } from '../api';
import { useToast } from '../context';
import { ErrorBanner, StatusPill } from './ui';
import { CmcLiquidationChart } from './CmcLiquidationChart';
import { formatCompact, formatDateTime, formatPrice } from '../lib/format';

function pct(value: number): string {
  const sign = value > 0 ? '+' : '';
  return `${sign}${value.toFixed(2)}%`;
}

function LevelRow({
  side,
  level,
  distancePct,
  notional,
}: {
  side: 'short' | 'long';
  level: number;
  distancePct: number;
  notional: number;
}) {
  const above = side === 'short';
  return (
    <div className={`cmc-level-row ${side}`}>
      <span className="cmc-level-side">{above ? '空头' : '多头'}</span>
      <b>{formatPrice(level)}</b>
      <span className="cmc-level-distance">{Math.abs(distancePct).toFixed(1)}% {above ? 'above' : 'below'}</span>
      <span className="cmc-level-notional">{formatCompact(notional)}</span>
    </div>
  );
}

export function CmcLiquidationModule({ coin }: { coin: string }) {
  const { showToast } = useToast();
  const [snapshot, setSnapshot] = useState<CmcLiquidationMap | null>(null);
  const [status, setStatus] = useState<CmcLiquidationStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    (async () => {
      try {
        const result = await api.cmcLiquidationSnapshot(coin);
        if (!active) return;
        setSnapshot(result.snapshot);
        setStatus(result.status);
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [coin]);

  async function refresh() {
    setRefreshing(true);
    setError(null);
    try {
      const result = await api.refreshCmcLiquidation(coin);
      setSnapshot(result.snapshot);
      setStatus(result.status);
      showToast('CMC 清算地图已刷新并保存。', 'success');
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setError(message);
      showToast(message, 'error');
    } finally {
      setRefreshing(false);
    }
  }

  const supported = status?.supported ?? true;
  const map = snapshot;
  const above = map?.liquidityAboveBelow.above ?? 0;
  const below = map?.liquidityAboveBelow.below ?? 0;
  const total = above + below;
  const abovePct = total > 0 ? (above / total) * 100 : 50;
  const shortLevel = map?.keyLevels.shorts ?? null;
  const longLevel = map?.keyLevels.longs ?? null;

  return (
    <section className="panel cmc-panel">
      <div className="panel-head">
        <div>
          <div className="panel-title"><BarChart3 size={14} /> CMC 清算地图</div>
          <div className="panel-sub">
            Hyperliquid Exact · 链上逐仓位 · CMC 数据约 60 秒更新
            {map ? ` · 数据时间 ${formatDateTime(map.asOf)}` : ''}
          </div>
        </div>
        <div className="ht-head-badges">
          <StatusPill tone={supported ? 'success' : 'warn'}>CMC · Exact</StatusPill>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => void refresh()}
            disabled={!supported || refreshing}
            data-testid="refresh-cmc-liquidation"
          >
            {refreshing ? <Loader2 size={12} className="spin" /> : <RefreshCw size={12} />}
            {refreshing ? '拉取中…' : '刷新 CMC'}
          </button>
        </div>
      </div>

      {error ? <ErrorBanner message={error} onRetry={() => { if (supported) void refresh(); }} /> : null}
      {loading ? <div className="ht-loading"><Loader2 size={16} className="spin" /> 正在读取 CMC 本地快照…</div> : null}

      {!loading && !supported ? (
        <div className="ht-chart-empty">CMC 清算地图当前仅支持 BTC、ETH、SOL。</div>
      ) : null}

      {!loading && supported && !map ? (
        <div className="ht-chart-empty cmc-empty">
          <Info size={14} />
          <span>尚未拉取 {coin} 的 CMC 清算地图。该模块使用 Hyperliquid Exact 数据，只在点击刷新时请求 CMC。</span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void refresh()} disabled={refreshing}>
            {refreshing ? <Loader2 size={12} className="spin" /> : <RefreshCw size={12} />}
            拉取 CMC 清算地图
          </button>
        </div>
      ) : null}

      {map ? (
        <div className="cmc-layout">
          <aside className="cmc-cards">
            <div className="cmc-card">
              <div className="cmc-card-title">关键清算位 <Info size={11} /></div>
              {shortLevel ? <LevelRow side="short" {...shortLevel} /> : <div className="cmc-muted">上方暂无明显集群</div>}
              <div className="cmc-price-row">
                <span className="cmc-coin-dot">{map.symbol.slice(0, 1)}</span>
                <span>{map.symbol} Price</span>
                <b>{formatPrice(map.price)}</b>
                <span className={map.change24h && map.change24h < 0 ? 'cmc-change down' : 'cmc-change up'}>
                  {map.change24h === null ? '—' : pct(map.change24h)}
                </span>
              </div>
              {longLevel ? <LevelRow side="long" {...longLevel} /> : <div className="cmc-muted">下方暂无明显集群</div>}
            </div>

            <div className="cmc-card">
              <div className="cmc-card-title">最大磁吸区 <Info size={11} /></div>
              {map.largestMagnetZone ? (
                <>
                  <div className="cmc-magnet-head">
                    <b>{formatPrice(map.largestMagnetZone.level)}</b>
                    <span>{map.largestMagnetZone.chip || (map.largestMagnetZone.side === 'short' ? 'Above' : 'Below')}</span>
                  </div>
                  <div className="cmc-muted">Potential liquidations: {formatCompact(map.largestMagnetZone.notional)}</div>
                </>
              ) : <div className="cmc-muted">暂无明显磁吸区</div>}
            </div>

            <div className="cmc-card">
              <div className="cmc-card-title">上下方清算量</div>
              <div className="cmc-ab-bar">
                <span className="below" style={{ width: `${100 - abovePct}%` }} />
                <span className="above" style={{ width: `${abovePct}%` }} />
              </div>
              <div className="cmc-ab-labels">
                <div><span className="dot below" />Above <b>{formatCompact(above)}</b></div>
                <div><span className="dot above" />Below <b>{formatCompact(below)}</b></div>
              </div>
            </div>

            <div className="cmc-exact-note">
              <ShieldCheck size={12} />
              <span>CMC Hyperliquid Exact：真实仓位清算价与杠杆，不是估算。</span>
            </div>
          </aside>

          <div className="cmc-chart-body">
            <CmcLiquidationChart map={map} />
            <div className="ht-chart-note">
              <Info size={12} />
              柱高为价格带内将清算的仓位价值，颜色表示杠杆区间；红/青面积为多空累计仓位价值。
              缩放/拖动可用滚轮、拖拽或下方滑块；Y 轴会随可见价格区间自动缩放，便于查看小额清算柱。
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
