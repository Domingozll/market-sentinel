import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Database,
  Flame,
  Loader2,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import type { HyperliquidIndexStatus, HyperliquidLiquidationMap } from '../../shared/types';
import { api } from '../api';
import { useToast } from '../context';
import { LiquidationMapChart } from '../components/LiquidationMapChart';
import { ErrorBanner, PageHeader, StatusPill } from '../components/ui';
import { formatCompact, formatDateTime, formatDuration, formatPrice } from '../lib/format';

function sourceTone(status: HyperliquidIndexStatus | null) {
  if (!status?.configured) return 'warn' as const;
  if (status.providerKind === 'fixture') return 'warn' as const;
  if (status.stale) return 'warn' as const;
  return 'success' as const;
}

function sourceLabel(status: HyperliquidIndexStatus | null): string {
  if (!status) return '检查中';
  if (!status.configured) return '未配置';
  if (status.providerKind === 'fixture') return 'Demo Fixture';
  return status.providerLabel;
}

function ageLabel(ageMs: number | null | undefined): string {
  if (ageMs === null || ageMs === undefined) return '—';
  if (ageMs < 60_000) return `${Math.max(0, Math.round(ageMs / 1000))} 秒前`;
  return `${formatDuration(Math.round(ageMs / 1000))}前`;
}

export function LiquidationsPage() {
  const { showToast } = useToast();
  const [status, setStatus] = useState<HyperliquidIndexStatus | null>(null);
  const [map, setMap] = useState<HyperliquidLiquidationMap | null>(null);
  const [coin, setCoin] = useState('BTC');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    const result = await api.hyperliquidStatus();
    setStatus(result.index);
    if (result.index.coins.length && !result.index.coins.includes(coin)) {
      setCoin(result.index.coins[0]!);
    }
    return result.index;
  }, [coin]);

  const loadMap = useCallback(async (targetCoin: string) => {
    const result = await api.hyperliquidLiquidationMap(targetCoin);
    setMap(result.map);
    setStatus(result.index);
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    (async () => {
      try {
        const index = await loadStatus();
        if (!active) return;
        if (index.configured) {
          await loadMap(coin);
        } else {
          setMap(null);
        }
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [coin, loadMap, loadStatus]);

  useEffect(() => {
    if (!status?.configured) return undefined;
    const timer = setInterval(() => {
      void api.hyperliquidLiquidationMap(coin)
        .then((result) => {
          setMap(result.map);
          setStatus(result.index);
        })
        .catch(() => undefined);
    }, 30_000);
    return () => clearInterval(timer);
  }, [coin, status?.configured]);

  async function refreshNow() {
    setRefreshing(true);
    setError(null);
    try {
      const result = await api.refreshHyperliquidLiquidationMap(coin);
      setMap(result.map);
      setStatus(result.index);
      showToast('Hyperliquid 清算地图已刷新。', 'success');
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setError(message);
      showToast(message, 'error');
    } finally {
      setRefreshing(false);
    }
  }

  const keyLevels = useMemo(() => {
    if (!map) return [];
    return [
      ...map.keyLevels.long.map((level) => ({ ...level, label: '多头' })),
      ...map.keyLevels.short.map((level) => ({ ...level, label: '空头' })),
    ];
  }, [map]);

  return (
    <div className="page-wrap liq-page">
      <PageHeader
        eyebrow={<><span className="green-dot" /> Hyperliquid · Full-position index</>}
        title="清算地图"
        subtitle="全量仓位索引 Provider 驱动的价格清算带。仓位快照的时间、来源和新鲜度始终可见。"
        actions={
          <>
            <label className="liq-coin-select">
              <Database size={13} />
              <select value={coin} onChange={(event) => setCoin(event.target.value)} aria-label="选择 Hyperliquid 品种">
                {(status?.coins ?? ['BTC', 'ETH']).map((item) => <option key={item} value={item}>{item}</option>)}
              </select>
            </label>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void refreshNow()} disabled={!status?.configured || refreshing}>
              {refreshing ? <Loader2 size={12} className="spin" /> : <RefreshCw size={12} />}
              刷新索引
            </button>
          </>
        }
      />

      {error ? <ErrorBanner message={error} onRetry={() => { void loadStatus().then((index) => { if (index.configured) void loadMap(coin); }); }} /> : null}

      {!status && loading ? (
        <div className="liq-loading"><Loader2 size={16} className="spin" /> 正在检查索引 Provider…</div>
      ) : status && !status.configured ? (
        <section className="panel liq-setup">
          <div className="liq-setup-icon"><ShieldAlert size={20} /></div>
          <div>
            <div className="panel-title">全量索引 Provider 尚未配置</div>
            <div className="panel-sub" style={{ maxWidth: 720 }}>
              页面与聚合链路已经就绪。Hyperliquid 官方 API 只能按地址查询仓位，无法直接枚举全市场；
              需要通过 Provider 接入 Bitquery 全量快照、Hyperliquid 节点状态索引或其他完整索引源。
            </div>
            <div className="liq-env-list">
              <code>HL_INDEX_PROVIDER=fixture</code><span>本地演示数据，仅用于验证 UI 和链路</span>
              <code>HL_INDEX_PROVIDER=&lt;bitquery|node&gt;</code><span>接真实全量索引 Provider（后续接入）</span>
            </div>
          </div>
        </section>
      ) : map ? (
        <>
          <div className="liq-stat-grid">
            <div className="liq-stat">
              <div className="liq-stat-label">当前标记价</div>
              <div className="liq-stat-value">{formatPrice(map.markPx)}</div>
              <div className="liq-stat-foot">{map.coin} · {ageLabel(status?.snapshotAgeMs ?? map.ageMs)}</div>
            </div>
            <div className="liq-stat long">
              <div className="liq-stat-label">多头清算 / 下方</div>
              <div className="liq-stat-value">{formatCompact(map.longNotional)}<small>USD</small></div>
              <div className="liq-stat-foot">全量索引仓位 · 价格低于现价</div>
            </div>
            <div className="liq-stat short">
              <div className="liq-stat-label">空头清算 / 上方</div>
              <div className="liq-stat-value">{formatCompact(map.shortNotional)}<small>USD</small></div>
              <div className="liq-stat-foot">全量索引仓位 · 价格高于现价</div>
            </div>
            <div className="liq-stat">
              <div className="liq-stat-label">索引仓位</div>
              <div className="liq-stat-value">{map.positionCount}<small>个</small></div>
              <div className="liq-stat-foot">{map.addressCount} 个账户 · {status?.stale ? '快照已过期' : '快照有效'}</div>
            </div>
          </div>

          <section className="panel liq-chart-panel">
            <div className="panel-head">
              <div>
                <div className="panel-title"><Flame size={14} /> {map.coin} 价格清算地图</div>
                <div className="panel-sub">
                  仓位快照 {formatDateTime(map.asOf)} · {sourceLabel(status)} · 价格范围 ±{Math.round((1 - map.range.min / map.markPx) * 100)}%
                </div>
              </div>
              <div className="liq-head-badges">
                <StatusPill tone={sourceTone(status)}>{status?.stale ? '快照过期' : '索引在线'}</StatusPill>
                <StatusPill tone={map.levelBasis === 'provider' ? 'success' : 'warn'}>
                  {map.levelBasis === 'provider' ? 'Provider 清算价' : map.levelBasis === 'mixed' ? '混合清算价' : '模型近似'}
                </StatusPill>
              </div>
            </div>
            <div className="liq-chart-body">
              <LiquidationMapChart map={map} />
              {map.warnings.length ? (
                <div className="liq-warnings">
                  {map.warnings.map((warning) => <div key={warning}><ShieldAlert size={12} /> {warning}</div>)}
                </div>
              ) : null}
            </div>
          </section>

          <div className="liq-bottom-grid">
            <section className="panel">
              <div className="panel-head">
                <div>
                  <div className="panel-title">关键清算带</div>
                  <div className="panel-sub">按价格档位聚合的最大估算清算名义价值</div>
                </div>
              </div>
              <div className="liq-key-list">
                {keyLevels.length ? keyLevels.map((level) => (
                  <div className="liq-key-row" key={`${level.side}-${level.price}`}>
                    <span className={`liq-key-side ${level.side}`}>{level.side === 'long' ? '多' : '空'}</span>
                    <span className="liq-key-price">{formatPrice(level.price)}</span>
                    <span className={level.distancePct < 0 ? 'down' : 'up'}>{level.distancePct > 0 ? '+' : ''}{level.distancePct.toFixed(2)}%</span>
                    <strong>{formatCompact(level.notionalUsd)}</strong>
                  </div>
                )) : <div className="muted-small">当前范围没有关键清算带。</div>}
              </div>
            </section>

            <section className="panel">
              <div className="panel-head">
                <div>
                  <div className="panel-title">索引状态</div>
                  <div className="panel-sub">数据源、快照和刷新节奏</div>
                </div>
                <StatusPill tone={status?.stale ? 'warn' : 'success'}>{status?.stale ? 'Stale' : 'Fresh'}</StatusPill>
              </div>
              <div className="liq-status-list">
                <div><span>Provider</span><b>{status?.providerLabel ?? '—'}</b></div>
                <div><span>类型</span><b>{status?.providerKind ?? '—'}</b></div>
                <div><span>仓位快照</span><b>{map.asOf ? formatDateTime(map.asOf) : '—'}</b></div>
                <div><span>快照年龄</span><b>{ageLabel(status?.snapshotAgeMs)}</b></div>
                <div><span>刷新间隔</span><b>{status ? formatDuration(Math.round(status.refreshIntervalMs / 1000)) : '—'}</b></div>
                <div><span>区块</span><b>{map.blockNumber ?? '—'}</b></div>
                <div><span>下一次刷新</span><b>{status?.nextRefreshAt ? formatDateTime(status.nextRefreshAt) : '手动'}</b></div>
                <div><span>最近错误</span><b className={status?.lastError ? 'error-text' : ''}>{status?.lastError ?? '无'}</b></div>
              </div>
            </section>
          </div>
        </>
      ) : loading ? (
        <div className="liq-loading"><Loader2 size={16} className="spin" /> 正在加载 Hyperliquid 清算地图…</div>
      ) : null}

      <div className="page-foot">
        <span>Hyperliquid 清算地图 · 全量仓位索引 Provider</span>
        <span>仓位快照与清算价标签始终区分实际 / 估算</span>
      </div>
    </div>
  );
}
