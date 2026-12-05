import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import {
  type Candle,
  type ConditionEvaluation,
  type DeliveryInfo,
  type NotificationChannel,
  type EventView,
  type ReplayRecord,
  type ReplaySummary,
  type TrialDataInfo,
  type TrialResult,
  type ReplayJobView,
  type ReplayPeriod,
  type PositionCalculationRecord,
  type PositionCalculationSummary,
  type PositionCalculationResult,
  type PositionCalculatorConfig,
  type CmcLiquidationMap,
  type HyperTrackerSnapshot,
  type ExpressionNode,
  type Rule,
  type RuleDraft,
  type RuleState,
  type RuleStateStatus,
  type Timeframe,
  type TriggerMode,
} from '../shared/types';

interface RuleRow {
  id: string;
  name: string;
  enabled: number;
  symbols_json: string;
  trigger_mode: string;
  cooldown_sec: number;
  expression_json: string;
  note: string;
  skip_us_non_trading_days: number;
  version: number;
  created_at: number;
  updated_at: number;
  archived_at: number | null;
}

interface StateRow {
  rule_id: string;
  symbol: string;
  rule_version: number;
  last_truth: number | null;
  last_eval_at: number | null;
  last_eval_bar_close: number | null;
  last_trigger_at: number | null;
  status: string;
  detail_json: string | null;
}

interface EventJoinRow {
  id: string;
  rule_id: string | null;
  rule_name_snapshot: string;
  rule_version: number;
  symbol: string;
  trigger_mode: string;
  trigger_bar_ts: number;
  trigger_bar_close_ts: number;
  trigger_at: number;
  price: number;
  expression_json: string;
  conditions_json: string;
  note: string;
  close_confirmed: number | null;
  created_at: number;
  delivery_status: string | null;
  delivery_channel: string | null;
  delivery_attempts: number | null;
  delivery_http_status: number | null;
  delivery_error: string | null;
  delivery_external_id: string | null;
  delivery_next_attempt_at: number | null;
  delivery_updated_at: number | null;
}

export interface EventInsert {
  id?: string;
  ruleId: string;
  ruleName: string;
  ruleVersion: number;
  symbol: string;
  triggerMode: TriggerMode;
  triggerBarTs: number;
  triggerBarCloseTs: number;
  triggerAt: number;
  price: number;
  expression: ExpressionNode;
  conditions: ConditionEvaluation[];
  note: string;
  closeConfirmed: boolean | null;
}

export interface DeliveryInsert {
  status: DeliveryInfo['status'];
  channel?: NotificationChannel;
  error?: string | null;
  nextAttemptAt?: number | null;
}

export interface ReplayInsert {
  id: string;
  ruleId: string;
  ruleName: string;
  ruleVersion: number;
  symbol: string;
  windowDays: number;
  chartTimeframe: string;
  signalTimeframe: string;
  result: TrialResult;
  period?: ReplayPeriod;
  createdAt: number;
}

interface ReplayRow {
  id: string;
  rule_id: string;
  rule_name: string;
  rule_version: number;
  symbol: string;
  window_days: number;
  chart_timeframe: string;
  signal_timeframe: string;
  trigger_count: number;
  data_source: string;
  fetched_bars: number;
  coverage: number;
  period_json: string | null;
  created_at: number;
  result_json: string;
}

interface PositionCalculationRow {
  id: string;
  replay_id: string;
  cache_key: string;
  config_json: string;
  trigger_indexes_json: string;
  result_json: string;
  created_at: number;
}

interface ReplayJobRow {
  id: string;
  rule_id: string;
  rule_version: number;
  params_json: string;
  status: 'queued' | 'processing' | 'completed' | 'failed';
  phase: string;
  estimated_seconds: number;
  error: string | null;
  replay_id: string | null;
  created_at: number;
  started_at: number | null;
  finished_at: number | null;
}

export interface EventListFilters {
  limit?: number;
  offset?: number;
  ruleId?: string;
  symbol?: string;
  status?: string;
  from?: number;
  to?: number;
}

export interface EventListResult {
  events: EventView[];
  total: number;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS rules (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0,
  symbols_json TEXT NOT NULL,
  trigger_mode TEXT NOT NULL,
  cooldown_sec INTEGER NOT NULL,
  expression_json TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  skip_us_non_trading_days INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  archived_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_rules_enabled ON rules(enabled, archived_at);

CREATE TABLE IF NOT EXISTS rule_states (
  rule_id TEXT NOT NULL,
  symbol TEXT NOT NULL,
  rule_version INTEGER NOT NULL,
  last_truth INTEGER,
  last_eval_at INTEGER,
  last_eval_bar_close INTEGER,
  last_trigger_at INTEGER,
  status TEXT NOT NULL,
  detail_json TEXT,
  PRIMARY KEY(rule_id, symbol)
);

CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  rule_id TEXT,
  rule_name_snapshot TEXT NOT NULL,
  rule_version INTEGER NOT NULL,
  symbol TEXT NOT NULL,
  trigger_mode TEXT NOT NULL,
  trigger_bar_ts INTEGER NOT NULL,
  trigger_bar_close_ts INTEGER NOT NULL,
  trigger_at INTEGER NOT NULL,
  price REAL NOT NULL,
  expression_json TEXT NOT NULL,
  conditions_json TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  close_confirmed INTEGER,
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_events_unique ON events(rule_id, symbol, trigger_bar_ts);
CREATE INDEX IF NOT EXISTS idx_events_trigger_at ON events(trigger_at DESC);
CREATE INDEX IF NOT EXISTS idx_events_rule ON events(rule_id, trigger_at DESC);

CREATE TABLE IF NOT EXISTS deliveries (
  event_id TEXT PRIMARY KEY,
  channel TEXT NOT NULL DEFAULT 'discord',
  status TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER,
  last_http_status INTEGER,
  last_error TEXT,
  external_message_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_deliveries_due ON deliveries(status, next_attempt_at);

CREATE TABLE IF NOT EXISTS candles (
  inst_id TEXT NOT NULL,
  timeframe TEXT NOT NULL,
  open_ts INTEGER NOT NULL,
  open REAL NOT NULL,
  high REAL NOT NULL,
  low REAL NOT NULL,
  close REAL NOT NULL,
  vol REAL NOT NULL,
  vol_ccy REAL NOT NULL,
  vol_ccy_quote REAL NOT NULL,
  confirm INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(inst_id, timeframe, open_ts)
);
CREATE INDEX IF NOT EXISTS idx_candles_pair ON candles(inst_id, timeframe, open_ts DESC);

CREATE TABLE IF NOT EXISTS replays (
  id TEXT PRIMARY KEY,
  rule_id TEXT NOT NULL,
  rule_name TEXT NOT NULL,
  rule_version INTEGER NOT NULL,
  symbol TEXT NOT NULL,
  window_days INTEGER NOT NULL,
  chart_timeframe TEXT NOT NULL,
  signal_timeframe TEXT NOT NULL,
  trigger_count INTEGER NOT NULL,
  data_source TEXT NOT NULL,
  fetched_bars INTEGER NOT NULL,
  coverage REAL NOT NULL,
  period_json TEXT,
  created_at INTEGER NOT NULL,
  result_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_replays_rule ON replays(rule_id, created_at DESC);

CREATE TABLE IF NOT EXISTS replay_jobs (
  id TEXT PRIMARY KEY,
  rule_id TEXT NOT NULL,
  rule_version INTEGER NOT NULL,
  params_json TEXT NOT NULL,
  status TEXT NOT NULL,
  phase TEXT NOT NULL,
  estimated_seconds REAL NOT NULL,
  error TEXT,
  replay_id TEXT,
  created_at INTEGER NOT NULL,
  started_at INTEGER,
  finished_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_replay_jobs_rule ON replay_jobs(rule_id, created_at DESC);

CREATE TABLE IF NOT EXISTS position_calculations (
  id TEXT PRIMARY KEY,
  replay_id TEXT NOT NULL,
  cache_key TEXT NOT NULL,
  config_json TEXT NOT NULL,
  trigger_indexes_json TEXT NOT NULL,
  result_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE(replay_id, cache_key)
);
CREATE INDEX IF NOT EXISTS idx_position_calculations_replay
  ON position_calculations(replay_id, created_at DESC);

CREATE TABLE IF NOT EXISTS hypertracker_snapshots (
  coin TEXT PRIMARY KEY,
  fetched_at INTEGER NOT NULL,
  payload_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cmc_liquidation_snapshots (
  coin TEXT PRIMARY KEY,
  fetched_at INTEGER NOT NULL,
  payload_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;

function mapRule(row: RuleRow): Rule {
  return {
    id: row.id,
    name: row.name,
    enabled: Boolean(row.enabled),
    symbols: JSON.parse(row.symbols_json) as string[],
    triggerMode: row.trigger_mode as TriggerMode,
    cooldownSec: row.cooldown_sec,
    expression: JSON.parse(row.expression_json) as ExpressionNode,
    note: row.note,
    skipUsNonTradingDays: Boolean(row.skip_us_non_trading_days),
    version: row.version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    archivedAt: row.archived_at ?? null,
  };
}

function mapState(row: StateRow): RuleState {
  return {
    ruleId: row.rule_id,
    symbol: row.symbol,
    ruleVersion: row.rule_version,
    lastTruth: row.last_truth === null ? null : Boolean(row.last_truth),
    lastEvalAt: row.last_eval_at ?? null,
    lastEvalBarClose: row.last_eval_bar_close ?? null,
    lastTriggerAt: row.last_trigger_at ?? null,
    status: row.status as RuleStateStatus,
    detail: row.detail_json ? (JSON.parse(row.detail_json) as Record<string, unknown>) : null,
  };
}

function mapDelivery(row: EventJoinRow): DeliveryInfo | null {
  if (!row.delivery_status) return null;
  return {
    status: row.delivery_status as DeliveryInfo['status'],
    channel: (row.delivery_channel as NotificationChannel | null) ?? 'discord',
    attempts: row.delivery_attempts ?? 0,
    lastHttpStatus: row.delivery_http_status ?? null,
    lastError: row.delivery_error ?? null,
    externalMessageId: row.delivery_external_id ?? null,
    nextAttemptAt: row.delivery_next_attempt_at ?? null,
    updatedAt: row.delivery_updated_at ?? row.created_at,
  };
}

function mapEvent(row: EventJoinRow): EventView {
  return {
    id: row.id,
    ruleId: row.rule_id,
    ruleName: row.rule_name_snapshot,
    ruleVersion: row.rule_version,
    symbol: row.symbol,
    triggerMode: row.trigger_mode as TriggerMode,
    triggerBarTs: row.trigger_bar_ts,
    triggerAt: row.trigger_at,
    price: row.price,
    closeConfirmed: row.close_confirmed === null ? null : Boolean(row.close_confirmed),
    conditions: JSON.parse(row.conditions_json) as ConditionEvaluation[],
    expression: JSON.parse(row.expression_json) as ExpressionNode,
    note: row.note,
    createdAt: row.created_at,
    delivery: mapDelivery(row),
  };
}

export class Store {
  readonly dbPath: string;
  private db: DatabaseSync;
  private closed = false;

  constructor(dataDir: string, filename = 'market-sentinel.db') {
    fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    this.dbPath = path.join(dataDir, filename);
    this.db = new DatabaseSync(this.dbPath);
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;');
    this.db.exec(SCHEMA);
    this.ensureDeliveryChannelColumn();
    this.ensureRuleFilterColumn();
    this.ensureReplayPeriodColumn();
    this.failInterruptedReplayJobs();
    try {
      fs.chmodSync(this.dbPath, 0o600);
    } catch {
      // Best effort; the data directory is still restricted.
    }
  }

  private ensureReplayPeriodColumn(): void {
    const columns = this.db.prepare('PRAGMA table_info(replays)').all() as { name: string }[];
    if (!columns.some((column) => column.name === 'period_json')) {
      this.db.exec('ALTER TABLE replays ADD COLUMN period_json TEXT');
    }
  }

  private failInterruptedReplayJobs(): void {
    this.db.prepare(
      `UPDATE replay_jobs SET status='failed', phase='已中断', error='服务重启，处理中的回放任务已中断；请重新运行。',
       finished_at=? WHERE status IN ('queued','processing')`,
    ).run(Date.now());
  }

  private ensureRuleFilterColumn(): void {
    const columns = this.db.prepare('PRAGMA table_info(rules)').all() as { name: string }[];
    if (!columns.some((column) => column.name === 'skip_us_non_trading_days')) {
      this.db.exec('ALTER TABLE rules ADD COLUMN skip_us_non_trading_days INTEGER NOT NULL DEFAULT 0');
    }
  }

  private ensureDeliveryChannelColumn(): void {
    const columns = this.db.prepare('PRAGMA table_info(deliveries)').all() as { name: string }[];
    if (!columns.some((column) => column.name === 'channel')) {
      this.db.exec("ALTER TABLE deliveries ADD COLUMN channel TEXT NOT NULL DEFAULT 'discord'");
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    try {
      this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    } catch {
      // ignore
    }
    this.db.close();
  }

  transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore rollback errors
      }
      throw error;
    }
  }

  // Rules ------------------------------------------------------------------
  listRules(includeArchived = false): Rule[] {
    const rows = this.db
      .prepare(`SELECT * FROM rules ${includeArchived ? '' : 'WHERE archived_at IS NULL'} ORDER BY created_at DESC`)
      .all() as unknown as RuleRow[];
    return rows.map(mapRule);
  }

  listEnabledRules(): Rule[] {
    const rows = this.db
      .prepare('SELECT * FROM rules WHERE enabled = 1 AND archived_at IS NULL ORDER BY created_at ASC')
      .all() as unknown as RuleRow[];
    return rows.map(mapRule);
  }

  getRule(id: string): Rule | null {
    const row = this.db.prepare('SELECT * FROM rules WHERE id = ?').get(id) as unknown as RuleRow | undefined;
    return row ? mapRule(row) : null;
  }

  insertRule(draft: RuleDraft, enabled: boolean): Rule {
    const now = Date.now();
    const rule: Rule = {
      ...draft,
      id: randomUUID(),
      enabled,
      version: 1,
      createdAt: now,
      updatedAt: now,
      archivedAt: null,
    };
    this.db
      .prepare(
        `INSERT INTO rules
          (id, name, enabled, symbols_json, trigger_mode, cooldown_sec, expression_json, note, skip_us_non_trading_days, version, created_at, updated_at, archived_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      )
      .run(
        rule.id,
        rule.name,
        rule.enabled ? 1 : 0,
        JSON.stringify(rule.symbols),
        rule.triggerMode,
        rule.cooldownSec,
        JSON.stringify(rule.expression),
        rule.note ?? '',
        rule.skipUsNonTradingDays ? 1 : 0,
        rule.version,
        rule.createdAt,
        rule.updatedAt,
      );
    return rule;
  }

  updateRule(id: string, draft: RuleDraft, enabled?: boolean): Rule | null {
    const current = this.getRule(id);
    if (!current || current.archivedAt) return null;
    const nextEnabled = enabled === undefined ? current.enabled : enabled;
    const version = current.version + 1;
    const updatedAt = Date.now();
    this.db
      .prepare(
        `UPDATE rules SET name=?, symbols_json=?, trigger_mode=?, cooldown_sec=?, expression_json=?, note=?,
         skip_us_non_trading_days=?, enabled=?, version=?, updated_at=? WHERE id=? AND archived_at IS NULL`,
      )
      .run(
        draft.name,
        JSON.stringify(draft.symbols),
        draft.triggerMode,
        draft.cooldownSec,
        JSON.stringify(draft.expression),
        draft.note ?? '',
        draft.skipUsNonTradingDays ? 1 : 0,
        nextEnabled ? 1 : 0,
        version,
        updatedAt,
        id,
      );
    return this.getRule(id);
  }

  setRuleEnabled(id: string, enabled: boolean): Rule | null {
    const current = this.getRule(id);
    if (!current || current.archivedAt) return null;
    this.db.prepare('UPDATE rules SET enabled=?, updated_at=? WHERE id=?').run(enabled ? 1 : 0, Date.now(), id);
    return this.getRule(id);
  }

  archiveRule(id: string): boolean {
    const now = Date.now();
    const result = this.db
      .prepare('UPDATE rules SET enabled=0, archived_at=?, updated_at=? WHERE id=? AND archived_at IS NULL')
      .run(now, now, id);
    return result.changes > 0;
  }

  // Rule states ------------------------------------------------------------
  getRuleState(ruleId: string, symbol: string): RuleState | null {
    const row = this.db
      .prepare('SELECT * FROM rule_states WHERE rule_id=? AND symbol=?')
      .get(ruleId, symbol) as unknown as StateRow | undefined;
    return row ? mapState(row) : null;
  }

  listRuleStates(ruleId?: string): RuleState[] {
    const rows = ruleId
      ? (this.db.prepare('SELECT * FROM rule_states WHERE rule_id=? ORDER BY symbol').all(ruleId) as unknown as StateRow[])
      : (this.db.prepare('SELECT * FROM rule_states ORDER BY rule_id, symbol').all() as unknown as StateRow[]);
    return rows.map(mapState);
  }

  upsertRuleState(state: RuleState): void {
    this.db
      .prepare(
        `INSERT INTO rule_states
          (rule_id, symbol, rule_version, last_truth, last_eval_at, last_eval_bar_close, last_trigger_at, status, detail_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(rule_id, symbol) DO UPDATE SET
          rule_version=excluded.rule_version,
          last_truth=excluded.last_truth,
          last_eval_at=excluded.last_eval_at,
          last_eval_bar_close=excluded.last_eval_bar_close,
          last_trigger_at=excluded.last_trigger_at,
          status=excluded.status,
          detail_json=excluded.detail_json`,
      )
      .run(
        state.ruleId,
        state.symbol,
        state.ruleVersion,
        state.lastTruth === null ? null : state.lastTruth ? 1 : 0,
        state.lastEvalAt,
        state.lastEvalBarClose,
        state.lastTriggerAt,
        state.status,
        state.detail ? JSON.stringify(state.detail) : null,
      );
  }

  deleteRuleStates(ruleId: string): void {
    this.db.prepare('DELETE FROM rule_states WHERE rule_id=?').run(ruleId);
  }

  deleteRuleStateForSymbols(ruleId: string, symbols: string[]): void {
    if (!symbols.length) return;
    const placeholders = symbols.map(() => '?').join(',');
    this.db.prepare(`DELETE FROM rule_states WHERE rule_id=? AND symbol NOT IN (${placeholders})`).run(ruleId, ...symbols);
  }

  // Events -----------------------------------------------------------------
  insertEventIfNew(event: EventInsert, delivery: DeliveryInsert): { inserted: boolean; eventId: string } {
    const id = event.id ?? randomUUID();
    const now = Date.now();
    const result = this.db
      .prepare(
        `INSERT OR IGNORE INTO events
          (id, rule_id, rule_name_snapshot, rule_version, symbol, trigger_mode, trigger_bar_ts,
           trigger_bar_close_ts, trigger_at, price, expression_json, conditions_json, note, close_confirmed, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        event.ruleId,
        event.ruleName,
        event.ruleVersion,
        event.symbol,
        event.triggerMode,
        event.triggerBarTs,
        event.triggerBarCloseTs,
        event.triggerAt,
        event.price,
        JSON.stringify(event.expression),
        JSON.stringify(event.conditions),
        event.note,
        event.closeConfirmed === null ? null : event.closeConfirmed ? 1 : 0,
        now,
      );
    if (result.changes === 0) return { inserted: false, eventId: id };
    this.db
      .prepare(
        `INSERT INTO deliveries (event_id, channel, status, attempts, next_attempt_at, last_error, created_at, updated_at)
         VALUES (?, ?, ?, 0, ?, ?, ?, ?)`,
      )
      .run(id, delivery.channel ?? 'discord', delivery.status, delivery.nextAttemptAt ?? null, delivery.error ?? null, now, now);
    return { inserted: true, eventId: id };
  }

  updateCloseConfirmation(ruleId: string, symbol: string, triggerBarTs: number, confirmed: boolean): void {
    this.db
      .prepare('UPDATE events SET close_confirmed=? WHERE rule_id=? AND symbol=? AND trigger_bar_ts=?')
      .run(confirmed ? 1 : 0, ruleId, symbol, triggerBarTs);
  }

  private eventSelect(): string {
    return `SELECT e.*, d.status AS delivery_status, d.channel AS delivery_channel, d.attempts AS delivery_attempts,
      d.last_http_status AS delivery_http_status, d.last_error AS delivery_error,
      d.external_message_id AS delivery_external_id, d.next_attempt_at AS delivery_next_attempt_at,
      d.updated_at AS delivery_updated_at
      FROM events e LEFT JOIN deliveries d ON d.event_id = e.id`;
  }

  getEvent(id: string): EventView | null {
    const row = this.db.prepare(`${this.eventSelect()} WHERE e.id=?`).get(id) as unknown as EventJoinRow | undefined;
    return row ? mapEvent(row) : null;
  }

  getEventByUnique(ruleId: string, symbol: string, triggerBarTs: number): EventView | null {
    const row = this.db
      .prepare(`${this.eventSelect()} WHERE e.rule_id=? AND e.symbol=? AND e.trigger_bar_ts=?`)
      .get(ruleId, symbol, triggerBarTs) as unknown as EventJoinRow | undefined;
    return row ? mapEvent(row) : null;
  }

  listEvents(filters: EventListFilters = {}): EventListResult {
    const limit = Math.min(200, Math.max(1, filters.limit ?? 50));
    const offset = Math.max(0, filters.offset ?? 0);
    const clauses: string[] = [];
    const params: (string | number)[] = [];
    if (filters.ruleId) {
      clauses.push('e.rule_id = ?');
      params.push(filters.ruleId);
    }
    if (filters.symbol) {
      clauses.push('e.symbol = ?');
      params.push(filters.symbol);
    }
    if (filters.status) {
      if (filters.status === 'failed') {
        clauses.push("d.status = 'dead'");
      } else {
        clauses.push('d.status = ?');
        params.push(filters.status);
      }
    }
    if (filters.from) {
      clauses.push('e.trigger_at >= ?');
      params.push(filters.from);
    }
    if (filters.to) {
      clauses.push('e.trigger_at <= ?');
      params.push(filters.to);
    }
    const where = clauses.length ? ` WHERE ${clauses.join(' AND ')}` : '';
    const totalRow = this.db
      .prepare(`SELECT COUNT(*) AS n FROM events e LEFT JOIN deliveries d ON d.event_id=e.id${where}`)
      .get(...params) as { n: number };
    const rows = this.db
      .prepare(`${this.eventSelect()}${where} ORDER BY e.trigger_at DESC LIMIT ? OFFSET ?`)
      .all(...params, limit, offset) as unknown as EventJoinRow[];
    return { events: rows.map(mapEvent), total: Number(totalRow.n) };
  }

  countEventsSince(since: number): number {
    const row = this.db.prepare('SELECT COUNT(*) AS n FROM events WHERE trigger_at >= ?').get(since) as { n: number };
    return Number(row.n);
  }

  countEventsForRuleSince(ruleId: string, since: number): number {
    const row = this.db
      .prepare('SELECT COUNT(*) AS n FROM events WHERE rule_id=? AND trigger_at >= ?')
      .get(ruleId, since) as { n: number };
    return Number(row.n);
  }

  countsByRuleSince(since: number): Map<string, number> {
    const rows = this.db
      .prepare('SELECT rule_id, COUNT(*) AS n FROM events WHERE rule_id IS NOT NULL AND trigger_at >= ? GROUP BY rule_id')
      .all(since) as { rule_id: string; n: number }[];
    return new Map(rows.map((r) => [r.rule_id, Number(r.n)]));
  }

  lastTriggerForRule(ruleId: string): number | null {
    const row = this.db
      .prepare('SELECT MAX(trigger_at) AS ts FROM events WHERE rule_id=?')
      .get(ruleId) as { ts: number | null };
    return row.ts ?? null;
  }

  countDeliveriesSince(since: number): { sent: number; total: number } {
    const row = this.db
      .prepare(
        `SELECT
           SUM(CASE WHEN d.status='sent' THEN 1 ELSE 0 END) AS sent,
           COUNT(*) AS total
         FROM deliveries d JOIN events e ON e.id=d.event_id
         WHERE e.trigger_at >= ? AND d.status != 'skipped'`,
      )
      .get(since) as { sent: number | null; total: number };
    return { sent: Number(row.sent ?? 0), total: Number(row.total ?? 0) };
  }

  pruneEvents(cutoff: number): number {
    return this.transaction(() => {
      this.db.prepare('DELETE FROM deliveries WHERE event_id IN (SELECT id FROM events WHERE created_at < ?)').run(cutoff);
      const result = this.db.prepare('DELETE FROM events WHERE created_at < ?').run(cutoff);
      return Number(result.changes);
    });
  }

  // Deliveries -------------------------------------------------------------
  getDelivery(eventId: string): DeliveryInfo | null {
    const row = this.db.prepare('SELECT * FROM deliveries WHERE event_id=?').get(eventId) as unknown as
      | {
          event_id: string;
          channel: string;
          status: string;
          attempts: number;
          next_attempt_at: number | null;
          last_http_status: number | null;
          last_error: string | null;
          external_message_id: string | null;
          updated_at: number;
        }
      | undefined;
    if (!row) return null;
    return {
      status: row.status as DeliveryInfo['status'],
      channel: row.channel as NotificationChannel,
      attempts: row.attempts,
      lastHttpStatus: row.last_http_status,
      lastError: row.last_error,
      externalMessageId: row.external_message_id,
      nextAttemptAt: row.next_attempt_at,
      updatedAt: row.updated_at,
    };
  }

  listDueDeliveries(now: number, limit = 10): EventView[] {
    const rows = this.db
      .prepare(
        `${this.eventSelect()}
         WHERE d.status='pending' AND (d.next_attempt_at IS NULL OR d.next_attempt_at <= ?)
         ORDER BY e.trigger_at ASC LIMIT ?`,
      )
      .all(now, limit) as unknown as EventJoinRow[];
    return rows.map(mapEvent);
  }

  resetInflightDeliveries(): void {
    this.db
      .prepare("UPDATE deliveries SET status='pending', updated_at=? WHERE status='sending'")
      .run(Date.now());
  }

  claimDelivery(eventId: string): boolean {
    const now = Date.now();
    const result = this.db
      .prepare("UPDATE deliveries SET status='sending', updated_at=? WHERE event_id=? AND status='pending'")
      .run(now, eventId);
    return result.changes > 0;
  }

  markDeliverySent(eventId: string, externalId: string | null): void {
    const now = Date.now();
    this.db
      .prepare(
        `UPDATE deliveries SET status='sent', attempts=attempts+1, next_attempt_at=NULL,
         last_http_status=200, last_error=NULL, external_message_id=?, updated_at=? WHERE event_id=?`,
      )
      .run(externalId, now, eventId);
  }

  markDeliveryFailure(eventId: string, status: 'pending' | 'dead', error: string, httpStatus: number | null, nextAttemptAt: number | null): void {
    const now = Date.now();
    this.db
      .prepare(
        `UPDATE deliveries SET status=?, attempts=attempts+1, next_attempt_at=?,
         last_http_status=?, last_error=?, updated_at=? WHERE event_id=?`,
      )
      .run(status, nextAttemptAt, httpStatus, error.slice(0, 1000), now, eventId);
  }

  retryDelivery(eventId: string): boolean {
    const row = this.db.prepare('SELECT status FROM deliveries WHERE event_id=?').get(eventId) as { status: string } | undefined;
    if (!row) return false;
    if (!['dead', 'skipped', 'pending'].includes(row.status)) return false;
    const result = this.db
      .prepare("UPDATE deliveries SET status='pending', attempts=0, next_attempt_at=NULL, last_error=NULL, updated_at=? WHERE event_id=?")
      .run(Date.now(), eventId);
    return result.changes > 0;
  }

  deliveryQueueCounts(): { pending: number; dead: number; sent: number; skipped: number } {
    const rows = this.db.prepare('SELECT status, COUNT(*) AS n FROM deliveries GROUP BY status').all() as {
      status: string;
      n: number;
    }[];
    const counts = { pending: 0, dead: 0, sent: 0, skipped: 0 };
    for (const row of rows) {
      if (row.status === 'pending' || row.status === 'sending') counts.pending += Number(row.n);
      else if (row.status === 'dead') counts.dead = Number(row.n);
      else if (row.status === 'sent') counts.sent = Number(row.n);
      else if (row.status === 'skipped') counts.skipped = Number(row.n);
    }
    return counts;
  }

  // Candles ----------------------------------------------------------------
  upsertCandles(candles: Candle[]): void {
    if (!candles.length) return;
    const statement = this.db.prepare(
      `INSERT INTO candles (inst_id, timeframe, open_ts, open, high, low, close, vol, vol_ccy, vol_ccy_quote, confirm, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(inst_id, timeframe, open_ts) DO UPDATE SET
         open=excluded.open, high=excluded.high, low=excluded.low, close=excluded.close,
         vol=excluded.vol, vol_ccy=excluded.vol_ccy, vol_ccy_quote=excluded.vol_ccy_quote,
         confirm=excluded.confirm, updated_at=excluded.updated_at`,
    );
    this.transaction(() => {
      const now = Date.now();
      for (const c of candles) {
        statement.run(
          c.instId,
          c.timeframe,
          c.openTime,
          c.open,
          c.high,
          c.low,
          c.close,
          c.vol,
          c.volCcy,
          c.volCcyQuote,
          c.confirm ? 1 : 0,
          now,
        );
      }
    });
  }

  getCandles(instId: string, timeframe: Timeframe, limit = 300, onlyClosed = true): Candle[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM candles WHERE inst_id=? AND timeframe=? ${onlyClosed ? 'AND confirm=1' : ''}
         ORDER BY open_ts DESC LIMIT ?`,
      )
      .all(instId, timeframe, limit) as unknown as Record<string, number | string>[];
    return rows
      .map((row) => ({
        instId: String(row.inst_id),
        timeframe: String(row.timeframe) as Timeframe,
        openTime: Number(row.open_ts),
        open: Number(row.open),
        high: Number(row.high),
        low: Number(row.low),
        close: Number(row.close),
        volume: Number(row.vol_ccy_quote),
        vol: Number(row.vol),
        volCcy: Number(row.vol_ccy),
        volCcyQuote: Number(row.vol_ccy_quote),
        confirm: Boolean(row.confirm),
      }))
      .reverse();
  }

  getCandleRange(
    instId: string,
    timeframe: Timeframe,
    from: number,
    to: number,
    limit = 20_000,
  ): Candle[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM candles
         WHERE inst_id=? AND timeframe=? AND confirm=1 AND open_ts >= ? AND open_ts <= ?
         ORDER BY open_ts ASC LIMIT ?`,
      )
      .all(instId, timeframe, from, to, limit) as unknown as Record<string, number | string>[];
    return rows.map((row) => ({
      instId: String(row.inst_id),
      timeframe: String(row.timeframe) as Timeframe,
      openTime: Number(row.open_ts),
      open: Number(row.open),
      high: Number(row.high),
      low: Number(row.low),
      close: Number(row.close),
      volume: Number(row.vol_ccy_quote),
      vol: Number(row.vol),
      volCcy: Number(row.vol_ccy),
      volCcyQuote: Number(row.vol_ccy_quote),
      confirm: Boolean(row.confirm),
    }));
  }

  getCandlesBefore(
    instId: string,
    timeframe: Timeframe,
    before: number,
    limit = 500,
  ): Candle[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM candles
         WHERE inst_id=? AND timeframe=? AND confirm=1 AND open_ts < ?
         ORDER BY open_ts DESC LIMIT ?`,
      )
      .all(instId, timeframe, before, limit) as unknown as Record<string, number | string>[];
    return rows
      .map((row) => ({
        instId: String(row.inst_id),
        timeframe: String(row.timeframe) as Timeframe,
        openTime: Number(row.open_ts),
        open: Number(row.open),
        high: Number(row.high),
        low: Number(row.low),
        close: Number(row.close),
        volume: Number(row.vol_ccy_quote),
        vol: Number(row.vol),
        volCcy: Number(row.vol_ccy),
        volCcyQuote: Number(row.vol_ccy_quote),
        confirm: Boolean(row.confirm),
      }))
      .reverse();
  }

  hasCandlesBefore(instId: string, timeframe: Timeframe, before: number): boolean {
    const row = this.db
      .prepare(
        `SELECT 1 AS present FROM candles
         WHERE inst_id=? AND timeframe=? AND confirm=1 AND open_ts < ?
         LIMIT 1`,
      )
      .get(instId, timeframe, before) as { present?: number } | undefined;
    return Boolean(row?.present);
  }

  countCandles(): number {
    return Number((this.db.prepare('SELECT COUNT(*) AS n FROM candles').get() as { n: number }).n);
  }

  pruneCandles(now: number): void {
    // Chart history is intentionally longer for 1H+ timeframes. The database
    // lives under the user's data directory (external volume in this install).
    const retentionDays: Record<Timeframe, number> = {
      '1m': 7,
      '3m': 14,
      '5m': 90,
      '15m': 90,
      '30m': 90,
      '1H': 365,
      '2H': 365,
      '4H': 365,
      '6H': 365,
      '12H': 365,
      '1D': 730,
      '2D': 730,
      '3D': 730,
      '1W': 730,
      '1M': 730,
      '3M': 730,
      '6Hutc': 365,
      '12Hutc': 365,
      '1Dutc': 730,
      '2Dutc': 730,
      '3Dutc': 730,
      '1Wutc': 730,
      '1Mutc': 730,
      '3Mutc': 730,
    };
    for (const [timeframe, days] of Object.entries(retentionDays) as [Timeframe, number][]) {
      this.db.prepare('DELETE FROM candles WHERE timeframe=? AND open_ts < ?').run(
        timeframe,
        now - days * 86_400_000,
      );
    }
  }

  // Replay snapshots -------------------------------------------------------
  saveReplay(input: ReplayInsert): ReplayRecord {
    const result = input.result;
    this.db.prepare(
      `INSERT INTO replays (
        id, rule_id, rule_name, rule_version, symbol, window_days,
        chart_timeframe, signal_timeframe, trigger_count, data_source,
        fetched_bars, coverage, period_json, created_at, result_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      input.id,
      input.ruleId,
      input.ruleName,
      input.ruleVersion,
      input.symbol,
      input.windowDays,
      input.chartTimeframe,
      input.signalTimeframe,
      result.triggerCount,
      result.data.source,
      result.data.fetchedBars,
      result.data.coverage,
      input.period ? JSON.stringify(input.period) : null,
      input.createdAt,
      JSON.stringify(result),
    );
    return this.getReplay(input.id)!;
  }

  getReplay(id: string): ReplayRecord | null {
    const row = this.db.prepare('SELECT * FROM replays WHERE id=?').get(id) as ReplayRow | undefined;
    return row ? this.mapReplay(row) : null;
  }

  latestReplay(ruleId: string): ReplayRecord | null {
    const row = this.db
      .prepare('SELECT * FROM replays WHERE rule_id=? ORDER BY created_at DESC, rowid DESC LIMIT 1')
      .get(ruleId) as ReplayRow | undefined;
    return row ? this.mapReplay(row) : null;
  }

  listReplays(ruleId: string, limit = 20): ReplaySummary[] {
    const rows = this.db
      .prepare('SELECT * FROM replays WHERE rule_id=? ORDER BY created_at DESC, rowid DESC LIMIT ?')
      .all(ruleId, Math.max(1, Math.min(100, limit))) as unknown as ReplayRow[];
    return rows.map((row) => this.mapReplaySummary(row));
  }

  deleteReplay(id: string): boolean {
    return this.db.prepare('DELETE FROM replays WHERE id=?').run(id).changes > 0;
  }

  createReplayJob(input: {
    id: string;
    ruleId: string;
    ruleVersion: number;
    params: Record<string, unknown>;
    estimatedSeconds: number;
    createdAt: number;
  }): ReplayJobView {
    this.db.prepare(
      `INSERT INTO replay_jobs (id, rule_id, rule_version, params_json, status, phase, estimated_seconds, created_at)
       VALUES (?, ?, ?, ?, 'queued', '排队中', ?, ?)`,
    ).run(input.id, input.ruleId, input.ruleVersion, JSON.stringify(input.params), input.estimatedSeconds, input.createdAt);
    return this.getReplayJob(input.id)!;
  }

  getActiveReplayJob(ruleId: string): ReplayJobView | null {
    const row = this.db.prepare(
      `SELECT * FROM replay_jobs WHERE rule_id=? AND status IN ('queued','processing')
       ORDER BY created_at DESC, rowid DESC LIMIT 1`,
    ).get(ruleId) as ReplayJobRow | undefined;
    return row ? this.mapReplayJob(row) : null;
  }

  getReplayJob(id: string): ReplayJobView | null {
    const row = this.db.prepare('SELECT * FROM replay_jobs WHERE id=?').get(id) as ReplayJobRow | undefined;
    return row ? this.mapReplayJob(row) : null;
  }

  markReplayJobProcessing(id: string, phase: string): void {
    this.db.prepare(
      `UPDATE replay_jobs SET status='processing', phase=?, started_at=COALESCE(started_at,?) WHERE id=? AND status IN ('queued','processing')`,
    ).run(phase, Date.now(), id);
  }

  completeReplayJob(id: string, replayId: string): void {
    this.db.prepare(
      `UPDATE replay_jobs SET status='completed', phase='已完成', replay_id=?, finished_at=? WHERE id=?`,
    ).run(replayId, Date.now(), id);
  }

  failReplayJob(id: string, message: string): void {
    this.db.prepare(
      `UPDATE replay_jobs SET status='failed', phase='失败', error=?, finished_at=? WHERE id=?`,
    ).run(message, Date.now(), id);
  }

  private mapReplayJob(row: ReplayJobRow): ReplayJobView {
    return {
      id: row.id,
      ruleId: row.rule_id,
      status: row.status,
      phase: row.phase,
      estimatedSeconds: row.estimated_seconds,
      error: row.error,
      replayId: row.replay_id,
      createdAt: row.created_at,
      startedAt: row.started_at,
      finishedAt: row.finished_at,
    };
  }

  findPositionCalculation(replayId: string, cacheKey: string): PositionCalculationRecord | null {
    const row = this.db.prepare(
      'SELECT * FROM position_calculations WHERE replay_id=? AND cache_key=? LIMIT 1',
    ).get(replayId, cacheKey) as PositionCalculationRow | undefined;
    return row ? this.mapPositionCalculation(row) : null;
  }

  savePositionCalculation(input: {
    id: string;
    replayId: string;
    cacheKey: string;
    config: PositionCalculatorConfig;
    triggerIndexes: number[];
    calculation: PositionCalculationResult;
    createdAt: number;
  }): PositionCalculationRecord {
    this.db.prepare(
      `INSERT INTO position_calculations
        (id, replay_id, cache_key, config_json, trigger_indexes_json, result_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      input.id,
      input.replayId,
      input.cacheKey,
      JSON.stringify(input.config),
      JSON.stringify(input.triggerIndexes),
      JSON.stringify(input.calculation),
      input.createdAt,
    );
    return this.getPositionCalculation(input.id)!;
  }

  getHyperTrackerSnapshot(coin: string): HyperTrackerSnapshot | null {
    const row = this.db.prepare(
      'SELECT payload_json FROM hypertracker_snapshots WHERE coin=?',
    ).get(coin.toUpperCase()) as { payload_json: string } | undefined;
    if (!row) return null;
    try {
      return JSON.parse(row.payload_json) as HyperTrackerSnapshot;
    } catch {
      return null;
    }
  }

  saveHyperTrackerSnapshot(snapshot: HyperTrackerSnapshot): void {
    this.db.prepare(
      `INSERT INTO hypertracker_snapshots (coin, fetched_at, payload_json)
       VALUES (?, ?, ?)
       ON CONFLICT(coin) DO UPDATE SET fetched_at=excluded.fetched_at, payload_json=excluded.payload_json`,
    ).run(snapshot.coin.toUpperCase(), snapshot.fetchedAt, JSON.stringify(snapshot));
  }

  getCmcLiquidationSnapshot(coin: string): CmcLiquidationMap | null {
    const row = this.db.prepare(
      'SELECT payload_json FROM cmc_liquidation_snapshots WHERE coin=?',
    ).get(coin.toUpperCase()) as { payload_json: string } | undefined;
    if (!row) return null;
    try {
      return JSON.parse(row.payload_json) as CmcLiquidationMap;
    } catch {
      return null;
    }
  }

  saveCmcLiquidationSnapshot(snapshot: CmcLiquidationMap): void {
    this.db.prepare(
      `INSERT INTO cmc_liquidation_snapshots (coin, fetched_at, payload_json)
       VALUES (?, ?, ?)
       ON CONFLICT(coin) DO UPDATE SET fetched_at=excluded.fetched_at, payload_json=excluded.payload_json`,
    ).run(snapshot.coin.toUpperCase(), snapshot.fetchedAt, JSON.stringify(snapshot));
  }

  getPositionCalculation(id: string): PositionCalculationRecord | null {
    const row = this.db.prepare('SELECT * FROM position_calculations WHERE id=?').get(id) as PositionCalculationRow | undefined;
    return row ? this.mapPositionCalculation(row) : null;
  }

  listPositionCalculations(replayId: string, limit = 20): PositionCalculationSummary[] {
    const rows = this.db.prepare(
      'SELECT * FROM position_calculations WHERE replay_id=? ORDER BY created_at DESC, rowid DESC LIMIT ?',
    ).all(replayId, Math.max(1, Math.min(100, limit))) as unknown as PositionCalculationRow[];
    return rows.map((row) => this.mapPositionCalculation(row)).map((record) => this.positionSummary(record));
  }

  private positionSummary(record: PositionCalculationRecord): PositionCalculationSummary {
    return {
      id: record.id,
      replayId: record.replayId,
      createdAt: record.createdAt,
      direction: record.calculation.config.direction,
      leverage: record.calculation.config.leverage,
      capital: record.calculation.initialCapital,
      triggerCount: record.triggerIndexes.length,
      tradeCount: record.calculation.trades.length,
      finalEquity: record.calculation.finalEquity,
      totalNetPnl: record.calculation.totalNetPnl,
      totalReturnPct: record.calculation.totalReturnPct,
    };
  }

  private mapPositionCalculation(row: PositionCalculationRow): PositionCalculationRecord {
    const calculation = JSON.parse(row.result_json) as PositionCalculationResult;
    // Older cached records predate stopBeyondLiquidation; normalize them on
    // read so history cannot display a misleading nominal risk/reward.
    for (const trade of calculation.trades) {
      const epsilon = Math.max(Math.abs(trade.entryPrice), 1) * 1e-9;
      const beyond = trade.stopPrice !== null && (calculation.config.direction === 'long'
        ? trade.stopPrice < trade.liquidationPrice - epsilon
        : trade.stopPrice > trade.liquidationPrice + epsilon);
      if (typeof trade.stopBeyondLiquidation !== 'boolean') trade.stopBeyondLiquidation = beyond;
      if (beyond) trade.riskReward = null;
    }
    return {
      id: row.id,
      replayId: row.replay_id,
      createdAt: row.created_at,
      direction: calculation.config.direction,
      leverage: calculation.config.leverage,
      capital: calculation.initialCapital,
      triggerCount: JSON.parse(row.trigger_indexes_json).length,
      tradeCount: calculation.trades.length,
      finalEquity: calculation.finalEquity,
      totalNetPnl: calculation.totalNetPnl,
      totalReturnPct: calculation.totalReturnPct,
      config: JSON.parse(row.config_json) as PositionCalculatorConfig,
      triggerIndexes: JSON.parse(row.trigger_indexes_json) as number[],
      calculation,
    };
  }

  private mapReplaySummary(row: ReplayRow): ReplaySummary {
    return {
      id: row.id,
      ruleId: row.rule_id,
      ruleName: row.rule_name,
      ruleVersion: row.rule_version,
      symbol: row.symbol,
      windowDays: row.window_days,
      chartTimeframe: row.chart_timeframe as TrialResult['timeframe'],
      signalTimeframe: row.signal_timeframe as TrialResult['signalTimeframe'],
      triggerCount: row.trigger_count,
      dataSource: row.data_source as TrialDataInfo['source'],
      fetchedBars: row.fetched_bars,
      coverage: row.coverage,
      period: row.period_json ? JSON.parse(row.period_json) as ReplayPeriod : undefined,
      createdAt: row.created_at,
    };
  }

  private mapReplay(row: ReplayRow): ReplayRecord {
    return { ...this.mapReplaySummary(row), result: JSON.parse(row.result_json) as TrialResult };
  }

  // Settings/meta ----------------------------------------------------------
  getSetting(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM settings WHERE key=?').get(key) as { value: string } | undefined;
    return row?.value ?? null;
  }

  setSetting(key: string, value: string): void {
    this.db
      .prepare('INSERT INTO settings (key,value,updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at')
      .run(key, value, Date.now());
  }

  getMeta(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM meta WHERE key=?').get(key) as { value: string } | undefined;
    return row?.value ?? null;
  }

  setMeta(key: string, value: string): void {
    this.db.prepare('INSERT INTO meta (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, value);
  }

  databaseBytes(): number {
    try {
      return fs.statSync(this.dbPath).size;
    } catch {
      return 0;
    }
  }

  countArchivedRules(): number {
    return Number((this.db.prepare('SELECT COUNT(*) AS n FROM rules WHERE archived_at IS NOT NULL').get() as { n: number }).n);
  }
}
