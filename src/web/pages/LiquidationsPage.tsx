import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Database,
  Flame,
  Info,
  Loader2,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import type { HyperTrackerSnapshot, HyperTrackerStatus } from '../../shared/types';
import { api } from '../api';
import { useToast } from '../context';
import {
  LiquidationHeatmapChart,
  OiHistoryChart,
  OiOverviewChart,
} from '../components/HyperTrackerCharts';
import { ErrorBanner, PageHeader, StatusPill } from '../components/ui';
import { formatCompact, formatDateTime, formatPrice } from '../lib/format';

function stateLabel(snapshot: HyperTrackerSnapshot | null): string {
  if (!snapshot?.state.lastUpdate) return '—';
  return formatDateTime(Date.parse(snapshot.state.lastUpdate));
}

function nextLabel(snapshot: HyperTrackerSnapshot | null): string {
  if (!snapshot?.state.nextUpdate) return '—';
  return formatDateTime(Date.parse(snapshot.state.nextUpdate));
}

export function LiquidationsPage() {
  const { showToast } = useToast();
  const [status, setStatus] = useState<HyperTrackerStatus | null>(null);
  const [snapshot, setSnapshot] = useState<HyperTrackerSnapshot | null>(null);
  const [coin, setCoin] = useState('BTC');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadCached = useCallback(async (targetCoin: string) => {
    const result = await api.hypertrackerSnapshot(targetCoin);
    setStatus(result.status);
    setSnapshot(result.snapshot);
    return result;
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    (async () => {
      try {
        const result = await api.hypertrackerStatus(coin);
        if (!active) return;
        setStatus(result.status);
        if (result.status.coins.length && !result.status.coins.includes(coin)) {
          setCoin(result.status.coins[0]!);
          return;
        }
        const cached = await loadCached(coin);
        if (active) {
          setSnapshot(cached.snapshot);
          setStatus(cached.status);
        }
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [coin, loadCached]);

  async function refreshNow() {
    setRefreshing(true);
    setError(null);
    try {
      const result = await api.refreshHypertracker(coin);
      setSnapshot(result.snapshot);
      setStatus(result.status);
      showToast('HyperTracker 清算地图已刷新并保存。', 'success');
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setError(message);
      showToast(message, 'error');
    } finally {
      setRefreshing(false);
    }
  }

  const configured = status?.configured ?? false;
  const heatmap = snapshot?.heatmap;
  const totalLiquidation = heatmap?.totalLiquidationValue ?? 0;

  return (
    <div className="page-wrap ht-page">
      <PageHeader
        eyebrow={<><span className="blue-dot" /> HyperTracker · Hyperliquid liquidation & OI</>}
        title="清算地图"
        subtitle="HyperTracker 估算清算热力图与全市场 OI。页面不会自动轮询，只有点击刷新才会请求外部 API。"
        actions={
          <>
            <label className="ht-coin-select">
              <Database size={13} />
              <select value={coin} onChange={(event) => setCoin(event.target.value)} aria-label="选择 HyperTracker 品种">
                {(status?.coins ?? ['BTC', 'ETH']).map((item) => <option key={item} value={item}>{item}</option>)}
              </select>
            </label>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => void refreshNow()}
              disabled={!configured || refreshing}
              data-testid="hypertracker-refresh"
            >
              {refreshing ? <Loader2 size={12} className="spin" /> : <RefreshCw size={12} />}
              {refreshing ? '拉取中…' : '手动刷新'}
            </button>
          </>
        }
      />

      {error ? (
        <ErrorBanner
          message={error}
          onRetry={() => { if (configured) void refreshNow(); }}
        />
      ) : null}

      {!configured && status ? (
        <section className="panel ht-setup">
          <div className="ht-setup-icon"><ShieldAlert size={20} /></div>
          <div>
            <div className="panel-title">HyperTracker API Key 未配置</div>
            <div className="panel-sub" style={{ maxWidth: 760 }}>
              页面不会伪造或替代数据。请在服务端环境变量中配置 HyperTracker API Key 后重启服务；
              Key 只由后端读取，不会回传浏览器。
            </div>
            <div className="ht-env-list">
              <code>HYPERTRACKER_API_KEY=...</code>
              <span>服务端 Bearer Token</span>
              <code>HYPERTRACKER_COINS=BTC,ETH</code>
              <span>页面可选品种</span>
            </div>
            <div className="panel-sub" style={{ marginTop: 10 }}>
              HyperTracker 热力图快照约每 25–30 分钟更新；多次点击手动刷新会消耗对应 API 额度。
            </div>
          </div>
        </section>
      ) : null}

      {configured && !snapshot && !loading ? (
        <section className="panel ht-empty">
          <div className="ht-empty-icon"><Database size={20} /></div>
          <div className="panel-title">还没有本地快照</div>
          <div className="panel-sub">
            本模块只在手动刷新时请求 HyperTracker。点击右上角“手动刷新”拉取{coin}的清算热力图、
            全市场 OI 快照和 {coin} 的 OI 历史。
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void refreshNow()} disabled={refreshing} data-testid="hypertracker-empty-refresh">
            {refreshing ? <Loader2 size={12} className="spin" /> : <RefreshCw size={12} />}
            拉取第一份快照
          </button>
        </section>
      ) : null}

      {loading ? <div className="ht-loading"><Loader2 size={16} className="spin" /> 正在读取本地 HyperTracker 快照…</div> : null}

      {snapshot && heatmap ? (
        <>
          <div className="ht-stat-grid">
            <div className="ht-stat">
              <div className="ht-stat-label">当前标记价</div>
              <div className="ht-stat-value">{formatPrice(heatmap.markPx)}</div>
              <div className="ht-stat-foot">{snapshot.coin} · Hyperliquid mark</div>
            </div>
            <div className="ht-stat liquidation">
              <div className="ht-stat-label">估算清算总额</div>
              <div className="ht-stat-value">{formatCompact(totalLiquidation)}<small>USD</small></div>
              <div className="ht-stat-foot">HyperTracker 估算 · {heatmap.bins.length} 个价格桶</div>
            </div>
            <div className="ht-stat oi">
              <div className="ht-stat-label">全市场 OI</div>
              <div className="ht-stat-value">{formatCompact(snapshot.oiOverview.totalValue)}<small>USD</small></div>
              <div className="ht-stat-foot">{snapshot.oiOverview.coins.length} 个市场 · 当前快照</div>
            </div>
            <div className="ht-stat">
              <div className="ht-stat-label">索引仓位</div>
              <div className="ht-stat-value">{heatmap.totalPositions}<small>个</small></div>
              <div className="ht-stat-foot">最后拉取 {formatDateTime(snapshot.fetchedAt)}</div>
            </div>
          </div>

          <section className="panel ht-chart-panel">
            <div className="panel-head">
              <div>
                <div className="panel-title"><Flame size={14} /> {snapshot.coin} 清算热力图</div>
                <div className="panel-sub">
                  HyperTracker 估算 · 状态更新 {stateLabel(snapshot)} · 下次预计 {nextLabel(snapshot)}
                </div>
              </div>
              <div className="ht-head-badges">
                <StatusPill tone="warn">估算数据</StatusPill>
                <StatusPill tone="info">手动刷新</StatusPill>
              </div>
            </div>
            <div className="ht-chart-body">
              <LiquidationHeatmapChart heatmap={heatmap} />
              <div className="ht-chart-note">
                <Info size={12} />
                热力图价格桶不直接提供多空方向；页面按当前标记价把下方桶归为多头、上方桶归为空头。
                缩放/拖动可用鼠标滚轮、拖拽或下方滑块。
              </div>
            </div>
          </section>

          <div className="ht-oi-grid">
            <section className="panel ht-chart-panel">
              <div className="panel-head">
                <div>
                  <div className="panel-title"><Activity size={14} /> 全市场 OI 分布</div>
                  <div className="panel-sub">当前 Hyperliquid 全市场未平仓名义价值，按币种排序 · 显示前 30</div>
                </div>
                <StatusPill tone="info">当前快照</StatusPill>
              </div>
              <div className="ht-chart-body">
                <OiOverviewChart overview={snapshot.oiOverview} />
              </div>
            </section>

            <section className="panel ht-chart-panel">
              <div className="panel-head">
                <div>
                  <div className="panel-title"><Activity size={14} /> {snapshot.coin} OI 历史</div>
                  <div className="panel-sub">HyperTracker position metrics · 最近 30 天 · 可缩放拖动</div>
                </div>
                <StatusPill tone={snapshot.oiHistory.points.length ? 'success' : 'warn'}>
                  {snapshot.oiHistory.points.length ? `${snapshot.oiHistory.points.length} 个快照` : '无历史'}
                </StatusPill>
              </div>
              <div className="ht-chart-body">
                {snapshot.oiHistory.points.length
                  ? <OiHistoryChart history={snapshot.oiHistory} />
                  : <div className="ht-chart-empty">HyperTracker 暂未返回该币种的 OI 历史。</div>}
              </div>
            </section>
          </div>

          <section className="panel ht-meta">
            <div className="panel-head">
              <div>
                <div className="panel-title">数据来源与状态</div>
                <div className="panel-sub">手动刷新后缓存到本机 SQLite；页面重新打开不请求外部 API。</div>
              </div>
              <StatusPill tone="success">已缓存</StatusPill>
            </div>
            <div className="ht-meta-grid">
              <div><span>Provider</span><b>HyperTracker</b></div>
              <div><span>快照拉取</span><b>{formatDateTime(snapshot.fetchedAt)}</b></div>
              <div><span>HyperTracker 状态更新</span><b>{stateLabel(snapshot)}</b></div>
              <div><span>预计下次更新</span><b>{nextLabel(snapshot)}</b></div>
              <div><span>OI 历史范围</span><b>{formatDateTime(snapshot.oiHistory.from)} → {formatDateTime(snapshot.oiHistory.to)}</b></div>
              <div><span>数据性质</span><b>估算热力图 / 全市场聚合，不是交易所精确仓位</b></div>
            </div>
            <div className="ht-warnings">
              {snapshot.warnings.map((warning) => (
                <div key={warning}><ShieldAlert size={12} /> {warning}</div>
              ))}
            </div>
          </section>

          <div className="page-foot">
            <span>HyperTracker · 手动刷新 · 25–30 分钟状态更新</span>
            <span>缩放/拖动图表查看价格桶与 OI 区间</span>
          </div>
        </>
      ) : null}
    </div>
  );
}
