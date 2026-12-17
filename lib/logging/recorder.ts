import type { ReadingSample } from '../obd/modes';

/** One logged column (a PID or an enhanced PID). */
export interface LogColumn {
  key: number;
  short: string;
  name: string;
  unit: string;
}

/** One timestamped row: column key → value (missing = not read in that round). */
export interface LogRow {
  t: number;
  v: Record<number, number>;
}

export interface LogPeak {
  min: number;
  max: number;
  avg: number;
}

export interface DriveLog {
  id: string;
  startedAt: number;
  endedAt: number;
  vehicle?: string;
  vin?: string | null;
  adapter?: string;
  protocol?: string;
  columns: LogColumn[];
  rows: LogRow[];
  /** Per column (by short name). */
  peaks: Record<string, LogPeak>;
}

/** Summary shown in the session list (no rows, cheap to list). */
export type DriveLogSummary = Omit<DriveLog, 'rows' | 'columns'> & { rowCount: number; columnCount: number };

/**
 * Records every polled reading into timestamped rows. One row per polling
 * round; readings arriving within `rowWindowMs` of the row start join it.
 * Unlike the 60-sample trace buffer this keeps the whole session.
 */
export class DriveRecorder {
  private columns = new Map<number, LogColumn>();
  private rows: LogRow[] = [];
  private current: LogRow | null = null;
  private startedAt = 0;
  private meta: Pick<DriveLog, 'vehicle' | 'vin' | 'adapter' | 'protocol'> = {};
  recording = false;

  constructor(
    private readonly rowWindowMs = 150,
    readonly maxRows = 200_000,
  ) {}

  start(meta: Pick<DriveLog, 'vehicle' | 'vin' | 'adapter' | 'protocol'> = {}, now = Date.now()): void {
    this.columns.clear();
    this.rows = [];
    this.current = null;
    this.startedAt = now;
    this.meta = meta;
    this.recording = true;
  }

  get rowCount(): number {
    return this.rows.length + (this.current ? 1 : 0);
  }

  add(sample: ReadingSample): void {
    if (!this.recording || !sample.ok || sample.value === null || !Number.isFinite(sample.value)) return;
    if (!this.columns.has(sample.pid)) {
      this.columns.set(sample.pid, { key: sample.pid, short: sample.short, name: sample.name, unit: sample.unit });
    }
    if (!this.current || sample.ts - this.current.t > this.rowWindowMs) {
      if (this.current) this.rows.push(this.current);
      if (this.rows.length >= this.maxRows) this.rows.shift();
      this.current = { t: sample.ts, v: {} };
    }
    this.current.v[sample.pid] = sample.value;
  }

  stop(now = Date.now()): DriveLog {
    if (this.current) this.rows.push(this.current);
    this.current = null;
    this.recording = false;
    const columns = Array.from(this.columns.values());
    const peaks: Record<string, LogPeak> = {};
    for (const c of columns) {
      const vals = this.rows.map((r) => r.v[c.key]).filter((v): v is number => typeof v === 'number');
      if (vals.length === 0) continue;
      peaks[c.short] = {
        min: Math.min(...vals),
        max: Math.max(...vals),
        avg: Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 100) / 100,
      };
    }
    return {
      id: `log_${this.startedAt}`,
      startedAt: this.startedAt,
      endedAt: now,
      ...this.meta,
      columns,
      rows: this.rows,
      peaks,
    };
  }
}

const csvCell = (s: string): string => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

/** Standard CSV: one header row, then one row per sample time. */
export function toCsv(log: DriveLog): string {
  const header = ['time_s', 'timestamp', ...log.columns.map((c) => `${c.short} (${c.unit})`)];
  const lines = [header.map(csvCell).join(',')];
  for (const r of log.rows) {
    lines.push(
      [
        ((r.t - log.startedAt) / 1000).toFixed(3),
        new Date(r.t).toISOString(),
        ...log.columns.map((c) => (typeof r.v[c.key] === 'number' ? String(Math.round(r.v[c.key] * 1000) / 1000) : '')),
      ].join(','),
    );
  }
  return lines.join('\r\n') + '\r\n';
}

export function summarize(log: DriveLog): DriveLogSummary {
  const { rows, columns, ...rest } = log;
  return { ...rest, rowCount: rows.length, columnCount: columns.length };
}

export function csvFileName(log: DriveLog): string {
  const d = new Date(log.startedAt).toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const car = (log.vehicle ?? 'car').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'car';
  return `autiq-drive-log-${car}-${d}.csv`;
}
