import { Elm327, ElmResponse } from './elm327';
import { EnhancedPid, TOYOTA_21_PIDS } from './toyota';
import type { ReadingSample } from './modes';

/** Reading-sample key for an enhanced PID, kept apart from Mode 01 PIDs (0x00-0xFF). */
export const enhancedKey = (def: Pick<EnhancedPid, 'mode' | 'pid'>): number => (def.mode << 8) | def.pid;

export type EnhancedStatus = 'untested' | 'ok' | 'unsupported';

/**
 * Polls Toyota/Lexus Mode 21 enhanced PIDs from the engine computer.
 *
 * Every PID is tried on its own. A PID that answers NO DATA, a negative
 * response (7F 21 xx), a timeout or a short reply is marked unsupported and
 * never asked again in this session, so one missing PID can never stall the
 * live loop. Values are labelled "advisory" because these definitions are
 * not confirmed for every model year.
 */
export class EnhancedPoller {
  readonly status = new Map<number, EnhancedStatus>();
  private cursor = 0;

  constructor(
    private readonly defs: EnhancedPid[] = TOYOTA_21_PIDS,
    private readonly timeoutMs = 700,
  ) {
    for (const d of defs) this.status.set(enhancedKey(d), 'untested');
  }

  get active(): EnhancedPid[] {
    return this.defs.filter((d) => this.status.get(enhancedKey(d)) !== 'unsupported');
  }

  get supportedCount(): number {
    return this.defs.filter((d) => this.status.get(enhancedKey(d)) === 'ok').length;
  }

  /** Read one PID. Marks it unsupported on any failure. */
  async read(elm: Elm327, def: EnhancedPid): Promise<ReadingSample | null> {
    const key = enhancedKey(def);
    const h = (n: number) => n.toString(16).toUpperCase().padStart(2, '0');
    let resp: ElmResponse | null = null;
    // Mode 21 is a manufacturer service: address the engine computer (7E0)
    // directly; a functional 7DF request is not reliably answered.
    const restore = elm.currentHeader;
    const switchHeader = restore !== '7E0';
    try {
      if (switchHeader) await elm.setHeader('7E0');
      resp = await elm.send(`${h(def.mode)}${h(def.pid)}`, { timeoutMs: this.timeoutMs });
    } catch {
      resp = null;
    } finally {
      if (switchHeader) await elm.setHeader(restore).catch(() => undefined);
    }
    const frame = resp && !resp.error ? resp.frames.find((f) => f.service === def.mode + 0x40 && f.pid === def.pid) : undefined;
    if (!frame || frame.data.length < def.bytes) {
      this.status.set(key, 'unsupported');
      return null;
    }
    this.status.set(key, 'ok');
    const value = def.decode(frame.data);
    return {
      pid: key,
      name: def.name,
      short: `T${h(def.pid)}`,
      unit: def.unit,
      value: Number.isFinite(value) ? Math.round(value * 100) / 100 : null,
      rawHex: resp?.text ?? '',
      ecu: frame.ecu,
      ts: Date.now(),
      ok: Number.isFinite(value),
    };
  }

  /** Read the next `count` active PIDs in rotation (used by the slow tier). */
  async next(elm: Elm327, count = 1): Promise<ReadingSample[]> {
    const out: ReadingSample[] = [];
    for (let i = 0; i < count; i++) {
      const list = this.active;
      if (list.length === 0) break;
      const def = list[this.cursor % list.length];
      this.cursor = (this.cursor + 1) % Math.max(1, list.length);
      const s = await this.read(elm, def);
      if (s) out.push(s);
    }
    return out;
  }
}
