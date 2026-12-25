import type { ReadingSample } from '../obd/modes';

/** Air needed to burn one gram of petrol, and grams in a litre of petrol (typical pump fuel). */
const AIR_FUEL = 14.7;
const PETROL_G_PER_L = 745;
/** A gap longer than this is a pause (scan, lost link), not driving. */
const MAX_GAP_MS = 3000;

export const litresPerHour = (maf: number) => (maf * 3600) / (AIR_FUEL * PETROL_G_PER_L);

export interface TripTotals {
  km: number;
  litres: number;
  movingMs: number;
  maxSpeed: number;
  /** Average use; null until far enough to mean something. */
  per100: number | null;
}

/**
 * Distance from speed and fuel from airflow. Fuel is an estimate: it assumes
 * the engine burns all the air it takes in, so it reads high while coasting.
 */
export class TripMeter {
  private km = 0;
  private litres = 0;
  private movingMs = 0;
  private maxSpeed = 0;
  private last: Record<number, { t: number; v: number } | undefined> = {};

  add(s: Pick<ReadingSample, 'pid' | 'value' | 'ok' | 'ts'>): void {
    if ((s.pid !== 0x0d && s.pid !== 0x10) || !s.ok || s.value === null) return;
    const prev = this.last[s.pid];
    this.last[s.pid] = { t: s.ts, v: s.value };
    if (s.pid === 0x0d) this.maxSpeed = Math.max(this.maxSpeed, s.value);
    if (!prev) return;
    const dt = s.ts - prev.t;
    if (dt <= 0 || dt > MAX_GAP_MS) return;
    const mean = (prev.v + s.value) / 2;
    if (s.pid === 0x0d) {
      this.km += (mean * dt) / 3_600_000;
      if (mean > 0) this.movingMs += dt;
    } else this.litres += (litresPerHour(mean) * dt) / 3_600_000;
  }

  totals(): TripTotals {
    return { km: this.km, litres: this.litres, movingMs: this.movingMs, maxSpeed: this.maxSpeed, per100: this.km >= 0.5 && this.litres > 0 ? (this.litres / this.km) * 100 : null };
  }
}

export type SprintState = 'waiting-stop' | 'ready' | 'running' | 'done' | 'aborted';

/**
 * Times a standing start to a target speed. The car reports whole km/h a few
 * times a second, so the result carries its own margin.
 */
export class SprintTimer {
  state: SprintState = 'waiting-stop';
  seconds: number | null = null;
  margin: number | null = null;
  private zeroAt = 0;
  private startGap = 0;
  private prev: { t: number; v: number } | null = null;

  constructor(readonly target = 100) {}

  add(s: Pick<ReadingSample, 'pid' | 'value' | 'ok' | 'ts'>): void {
    if (s.pid !== 0x0d || !s.ok || s.value === null || this.state === 'done' || this.state === 'aborted') return;
    const v = s.value;
    const prev = this.prev;
    this.prev = { t: s.ts, v };
    if (this.state !== 'running') {
      if (v === 0) {
        this.state = 'ready';
        this.zeroAt = s.ts;
      } else if (this.state === 'ready') {
        this.state = 'running';
        this.startGap = s.ts - this.zeroAt;
        // It moved off somewhere between the last zero and now.
        this.zeroAt += this.startGap / 2;
      }
    }
    if (this.state !== 'running' || !prev) return;
    if (s.ts - prev.t > MAX_GAP_MS || v === 0) {
      this.state = 'aborted';
      return;
    }
    if (v >= this.target) {
      const part = v === prev.v ? 1 : (this.target - prev.v) / (v - prev.v);
      const at = prev.t + (s.ts - prev.t) * part;
      this.seconds = (at - this.zeroAt) / 1000;
      this.margin = Math.max(0.1, (this.startGap / 2 + (s.ts - prev.t) / 2) / 1000);
      this.state = 'done';
    }
  }

  /** Seconds since the start, for a running clock. */
  elapsed(now: number): number {
    return this.state === 'running' ? Math.max(0, (now - this.zeroAt) / 1000) : this.seconds ?? 0;
  }
}
