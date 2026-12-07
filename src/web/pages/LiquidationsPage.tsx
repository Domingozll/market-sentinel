import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Database,
  Flame,
  Info,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
} from 'lucide-react';
import type {
  HyperTrackerRefreshSection,
  HyperTrackerSnapshot,
  HyperTrackerStatus,
} from '../../shared/types';
import { api } from '../api';
import { useToast } from '../context';
import { LiquidationHeatmapChart, OiHistoryChart } from '../components/HyperTrackerCharts';
import { CmcLiquidationModule } from '../components/CmcLiquidationModule';
import { ErrorBanner, PageHeader, StatusPill } from '../components/ui';
import { SearchSelect } from '../components/SearchSelect';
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
  const [coin, setCoin] = useState('ETH');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState<Record<HyperTrackerRefreshSection, boolean>>({
    heatmap: false,
    oi: false,
  });
  const [lastSection, setLastSection] = useState<HyperTrackerRefreshSection>('heatmap');
  const [heatmapResetKey, setHeatmapResetKey] = useState(0);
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

  async function refreshSection(section: HyperTrackerRefreshSection) {
    setLastSection(section);
    setRefreshing((prev) => ({ ...prev, [section]: true }));
    setError(null);
    try {
      const result = await api.refreshHypertracker(coin, section);
      setSnapshot(result.snapshot);
      setStatus(result.status);
      const label = section === 'heatmap' ? '清算热力图' : 'OI / 成交量';
      if (result.result.skipped) {
        showToast(`${label}：${result.result.reason}`, 'info');
      } else {
        showToast(`${label}已更新，本次调用 ${result.result.apiCalls} 次接口。`, 'success');
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setError(message);
      showToast(message, 'error');
    } finally {
      setRefreshing((prev) => ({ ...prev, [section]: false }));
    }
  }

  const configured = status?.configured ?? false;
  const busy = refreshing.heatmap || refreshing.oi;
  const heatmap = snapshot?.heatmap;
  const totalLiquidation = heatmap?.totalLiquidationValue ?? 0;
  const latestOi = snapshot?.oiHistory.points.at(-1) ?? null;
  const hasHeatmap = Boolean(heatmap && heatmap.bins.length > 0);
  const hasOi = Boolean(snapshot && (snapshot.oiHistory.points.length || snapshot.volumeHistory.points.length));

  return (
    <div className="page-wrap ht-page">
      <PageHeader
        eyebrow={<><span className="blue-dot" /> HyperTracker · Hyperliquid liquidation & OI</>}
        title="清算地图"
        subtitle="CMC Exact 清算地图为主图，下方保留 HyperTracker 估算热力图与 OI/成交量；每个图表独立刷新并使用本地缓存。"
        actions={
          <SearchSelect
            className="ht-coin-select"
            value={coin}
            options={(status?.coins ?? ['ETH', 'SOL', 'BTC']).map((item) => ({ value: item, label: item }))}
            onChange={setCoin}
            ariaLabel="选择 HyperTracker 品种"
            testId="liquidation-coin-select"
          />
        }
      />

      {error ? (
        <ErrorBanner
          message={error}
          onRetry={() => { if (configured && !busy) void refreshSection(lastSection); }}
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
              <code>HYPERTRACKER_COINS=ETH,SOL,BTC</code>
              <span>页面可选品种</span>
            </div>
            <div className="panel-sub" style={{ marginTop: 10 }}>
              HyperTracker 热力图及 OI 快照约每 25–30 分钟更新；每个图表会单独检查更新时间并复用缓存。
            </div>
          </div>
        </section>
      ) : null}

      <CmcLiquidationModule coin={coin} />

      {configured && !snapshot && !loading ? (
        <section className="panel ht-empty">
          <div className="ht-empty-icon"><Database size={20} /></div>
          <div className="panel-title">还没有本地快照</div>
          <div className="panel-sub">
            两个图表分别拉取数据。首次可只加载清算热力图，或只加载 OI / 成交量；后续各自刷新，不会互相调用接口。
          </div>
          <div className="ht-empty-actions">
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void refreshSection('heatmap')} disabled={busy} data-testid="refresh-heatmap-empty">
              {refreshing.heatmap ? <Loader2 size={12} className="spin" /> : <RefreshCw size={12} />}
              拉取清算热力图
            </button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void refreshSection('oi')} disabled={busy} data-testid="refresh-oi-empty">
              {refreshing.oi ? <Loader2 size={12} className="spin" /> : <RefreshCw size={12} />}
              拉取 OI / 成交量
            </button>
          </div>
        </section>
      ) : null}

      {loading ? <div className="ht-loading"><Loader2 size={16} className="spin" /> 正在读取本地 HyperTracker 快照…</div> : null}

      {snapshot ? (
        <>
          <div className="ht-stat-grid">
            <div className="ht-stat">
              <div className="ht-stat-label">当前标记价</div>
              <div className="ht-stat-value">{heatmap && heatmap.markPx > 0 ? formatPrice(heatmap.markPx) : '—'}</div>
              <div className="ht-stat-foot">{snapshot.coin} · Hyperliquid mark</div>
            </div>
            <div className="ht-stat liquidation">
              <div className="ht-stat-label">估算清算总额</div>
              <div className="ht-stat-value">{hasHeatmap ? formatCompact(totalLiquidation) : '—'}<small>USD</small></div>
              <div className="ht-stat-foot">HyperTracker 估算 · {heatmap?.bins.length ?? 0} 个价格桶</div>
            </div>
            <div className="ht-stat oi">
              <div className="ht-stat-label">当前 {snapshot.coin} OI</div>
              <div className="ht-stat-value">{latestOi ? formatCompact(latestOi.totalPositionValue) : '—'}<small>USD</small></div>
              <div className="ht-stat-foot">{latestOi ? `最新 OI 快照 ${formatDateTime(latestOi.time)}` : '尚未拉取 OI 历史'}</div>
            </div>
            <div className="ht-stat">
              <div className="ht-stat-label">索引仓位</div>
              <div className="ht-stat-value">{hasHeatmap ? heatmap?.totalPositions : '—'}<small>个</small></div>
              <div className="ht-stat-foot">{hasHeatmap ? `热力图拉取 ${formatDateTime(heatmap?.fetchedAt)}` : '尚未拉取热力图'}</div>
            </div>
          </div>

          <section className="panel ht-chart-panel">
            <div className="panel-head">
              <div>
                <div className="panel-title"><Flame size={14} /> {snapshot.coin} 清算热力图</div>
                <div className="panel-sub">
                  HyperTracker 估算 · 状态更新 {stateLabel(snapshot)} · 下次预计 {nextLabel(snapshot)}
                  {hasHeatmap ? ` · 本地拉取 ${formatDateTime(heatmap?.fetchedAt)}` : ''}
                </div>
              </div>
              <div className="ht-head-badges">
                <StatusPill tone="warn">估算数据</StatusPill>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setHeatmapResetKey((key) => key + 1)}
                  disabled={!hasHeatmap}
                  data-testid="reset-heatmap-zoom"
                >
                  <RotateCcw size={12} />
                  重置缩放
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => void refreshSection('heatmap')}
                  disabled={!configured || busy}
                  data-testid="refresh-heatmap"
                >
                  {refreshing.heatmap ? <Loader2 size={12} className="spin" /> : <RefreshCw size={12} />}
                  {refreshing.heatmap ? '检查中…' : '刷新热力图'}
                </button>
              </div>
            </div>
            <div className="ht-chart-body">
              {hasHeatmap && heatmap ? (
                <>
                  <LiquidationHeatmapChart key={heatmapResetKey} heatmap={heatmap} />
                  <div className="ht-chart-note">
                    <Info size={12} />
                    纵向柱表示每个价格桶的估算清算量；多空累计面积以当前标记价为界向两侧累计。
                    缩放/拖动可用鼠标滚轮、拖拽或下方滑块；Y 轴会随可见价格区间自动缩放，便于查看小额清算柱。
                  </div>
                </>
              ) : (
                <div className="ht-chart-empty">
                  尚未拉取 {snapshot.coin} 清算热力图。点击右上角“刷新热力图”单独加载，不会调用 OI 接口。
                </div>
              )}
            </div>
          </section>

          <section className="panel ht-chart-panel">
            <div className="panel-head">
              <div>
                <div className="panel-title"><Activity size={14} /> {snapshot.coin} OI 与日交易量</div>
                <div className="panel-sub">
                  HyperTracker position metrics · Hyperliquid 1D 日交易量 · 最近 30 天
                  {snapshot.oiHistory.fetchedAt ? ` · 本地 OI 拉取 ${formatDateTime(snapshot.oiHistory.fetchedAt)}` : ''}
                </div>
              </div>
              <div className="ht-head-badges">
                <StatusPill tone={snapshot.oiHistory.points.length ? 'success' : 'warn'}>
                  {snapshot.oiHistory.points.length ? `${snapshot.oiHistory.points.length} 个 OI 快照` : '无 OI'}
                </StatusPill>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => void refreshSection('oi')}
                  disabled={!configured || busy}
                  data-testid="refresh-oi"
                >
                  {refreshing.oi ? <Loader2 size={12} className="spin" /> : <RefreshCw size={12} />}
                  {refreshing.oi ? '检查中…' : '刷新 OI / 成交量'}
                </button>
              </div>
            </div>
            <div className="ht-chart-body">
              {hasOi ? (
                <OiHistoryChart history={snapshot.oiHistory} volume={snapshot.volumeHistory} />
              ) : (
                <div className="ht-chart-empty">
                  尚未拉取 OI / 成交量。点击右上角“刷新 OI / 成交量”单独加载，不会调用清算热力图接口。
                </div>
              )}
            </div>
          </section>

          <section className="panel ht-meta">
            <div className="panel-head">
              <div>
                <div className="panel-title">数据来源与刷新状态</div>
                <div className="panel-sub">每个图表独立判断缓存；页面重新打开不请求外部 API。</div>
              </div>
              <StatusPill tone="success">已缓存</StatusPill>
            </div>
            <div className="ht-meta-grid">
              <div><span>Provider</span><b>HyperTracker / Hyperliquid</b></div>
              <div><span>HyperTracker 状态更新</span><b>{stateLabel(snapshot)}</b></div>
              <div><span>预计下次更新</span><b>{nextLabel(snapshot)}</b></div>
              <div><span>热力图拉取</span><b>{formatDateTime(heatmap?.fetchedAt)}</b></div>
              <div><span>OI 拉取</span><b>{formatDateTime(snapshot.oiHistory.fetchedAt)}</b></div>
              <div><span>成交量拉取</span><b>{formatDateTime(snapshot.volumeHistory.fetchedAt)}</b></div>
              <div><span>OI 历史范围</span><b>{formatDateTime(snapshot.oiHistory.from)} → {formatDateTime(snapshot.oiHistory.to)}</b></div>
              <div><span>成交量范围</span><b>{formatDateTime(snapshot.volumeHistory.from)} → {formatDateTime(snapshot.volumeHistory.to)} · 1D</b></div>
              <div><span>数据性质</span><b>HyperTracker 估算热力图 / Hyperliquid 日成交量</b></div>
            </div>
            <div className="ht-warnings">
              {snapshot.warnings.map((warning) => (
                <div key={warning}><ShieldAlert size={12} /> {warning}</div>
              ))}
            </div>
          </section>

          <div className="page-foot">
            <span>HyperTracker · 分图表刷新 · 云端未更新时复用缓存</span>
            <span>缩放/拖动图表查看价格桶与 OI 区间</span>
          </div>
        </>
      ) : null}
    </div>
  );
}
