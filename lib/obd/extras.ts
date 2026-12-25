import { CanTarget, Elm327 } from './elm327';
import { compileFormula, Formula } from './formula';
import { OBDB_LEXUS_IS } from './data/obdb-lexus-is';
import { classifyCommand } from './guard';
import type { ReadingSample } from './modes';

/** A reading outside the standard OBD list: Toyota data or one the user added. */
export interface ExtraReading extends CanTarget {
  /** Key in the readings table. Standard PIDs use 0x00-0xFF, so these start higher. */
  key: number;
  request: string;
  short: string;
  name: string;
  unit: string;
  formula: string;
  min: number;
  max: number;
  source: 'toyota' | 'custom';
}

const TOYOTA_BASE = 0x1000;
export const CUSTOM_BASE = 0x8000;

export const TOYOTA_READINGS: ExtraReading[] = OBDB_LEXUS_IS.map(([tx, rx, sub, request, short, name, unit, formula, min, max], i) => ({
  key: TOYOTA_BASE + i, tx, rx, sub: sub || undefined, request, short, name, unit, formula, min, max, source: 'toyota',
}));

const byShort = new Map(TOYOTA_READINGS.map((r) => [r.short, r.key]));
/** Key of a built-in Toyota reading by its short name. */
export const toyotaKey = (short: string): number => byShort.get(short) ?? -1;

/** Bytes that echo the request at the start of a reply: 61 01, 62 F1 90, 41 0C. */
const echoLength = (request: string) => (/^22/.test(request) ? 3 : /^(03|07|0A|13|14|3E)/.test(request) ? 1 : 2);

export function validateReading(r: Pick<ExtraReading, 'name' | 'tx' | 'rx' | 'sub' | 'request' | 'formula'>): string | null {
  if (!r.name.trim()) return 'Give it a name';
  if (!/^([0-9A-F]{3}|[0-9A-F]{8})$/i.test(r.tx)) return 'Module address must be 3 or 8 hex digits, like 7E0';
  if (!/^([0-9A-F]{3}|[0-9A-F]{8})$/i.test(r.rx)) return 'Reply address must be 3 or 8 hex digits, like 7E8';
  if (r.sub && !/^[0-9A-F]{2}$/i.test(r.sub)) return 'Sub-address must be 2 hex digits';
  if (!/^([0-9A-F]{2})+$/i.test(r.request)) return 'Request must be pairs of hex digits, like 010C or 2101';
  if (classifyCommand(r.request) !== 'read') return 'Live readings can only use requests that read. Send this one from the Console instead';
  try {
    compileFormula(r.formula);
  } catch (e) {
    return (e as Error).message;
  }
  return null;
}

type State = { status: 'untested' | 'ok' | 'unsupported'; misses: number };

interface Batch extends CanTarget {
  requests: { request: string; items: { def: ExtraReading; fn: Formula }[] }[];
}

/**
 * Reads extra values in rotation, one module visit per turn, so live gauges
 * stay quick. One request can carry many values. A request the car refuses
 * is dropped at once; one that goes unanswered gets a second chance first.
 */
export class ExtrasPoller {
  private batches: Batch[] = [];
  private cursor = 0;
  readonly state = new Map<string, State>();

  constructor(defs: ExtraReading[] = TOYOTA_READINGS) {
    this.setReadings(defs);
  }

  setReadings(defs: ExtraReading[]) {
    const map = new Map<string, Batch>();
    for (const def of defs) {
      const engine = def.tx === '7E0' && !def.sub;
      // Engine requests cost nothing extra, so each takes its own turn.
      const id = engine ? `7E0/${def.request}` : `${def.tx}:${def.sub ?? ''}`;
      const b = map.get(id) ?? { tx: def.tx, rx: def.rx, sub: def.sub, requests: [] };
      let q = b.requests.find((x) => x.request === def.request);
      if (!q) b.requests.push((q = { request: def.request, items: [] }));
      q.items.push({ def, fn: compileFormula(def.formula) });
      map.set(id, b);
    }
    this.batches = [...map.values()];
    this.cursor = 0;
  }

  private id = (b: CanTarget, request: string) => `${b.tx}:${b.sub ?? ''}/${request}`;
  statusOf(def: ExtraReading) {
    return this.state.get(this.id(def, def.request))?.status ?? 'untested';
  }
  private live(b: Batch) {
    return b.requests.filter((q) => this.state.get(this.id(b, q.request))?.status !== 'unsupported');
  }
  get pendingBatches(): number {
    return this.batches.filter((b) => this.live(b).length).length;
  }
  /** Ask everything again, e.g. after switching the ignition on. */
  retry() {
    this.state.clear();
  }

  /** Visit the next module that still has something to say. */
  async next(elm: Elm327): Promise<ReadingSample[]> {
    if (!/CAN/.test(elm.protocol)) return [];
    for (let i = 0; i < this.batches.length; i++) {
      const b = this.batches[this.cursor % this.batches.length];
      this.cursor = (this.cursor + 1) % this.batches.length;
      const requests = this.live(b);
      if (requests.length) return this.read(elm, b, requests);
    }
    return [];
  }

  private async read(elm: Elm327, b: Batch, requests: Batch['requests']): Promise<ReadingSample[]> {
    const out: ReadingSample[] = [];
    const go = async () => {
      let anyone = false;
      for (const q of requests) {
        const id = this.id(b, q.request);
        const st = this.state.get(id) ?? { status: 'untested', misses: 0 };
        this.state.set(id, st);
        const r = await elm.send(q.request, { timeoutMs: 1500 }).catch(() => null);
        const service = parseInt(q.request.slice(0, 2), 16);
        const f = r?.frames.find((x) => x.service === service + 0x40 && (!x.ecu || x.ecu === b.rx));
        if (!f) {
          const no = r?.frames.find((x) => x.service === 0x7f);
          if (no) anyone = true;
          const temporary = no && [0x21, 0x22, 0x78].includes(no.data[1]);
          if (!temporary && (no || ++st.misses >= 2)) st.status = 'unsupported';
          // A silent module will not answer its other requests either.
          if (!no && !anyone && b.tx !== '7E0') {
            for (const rest of requests) {
              const rid = this.id(b, rest.request);
              if (rid !== id) this.state.set(rid, { ...st });
            }
            break;
          }
          continue;
        }
        anyone = true;
        st.status = 'ok';
        st.misses = 0;
        const bytes = f.raw.slice(echoLength(q.request));
        for (const { def, fn } of q.items) {
          const v = fn(bytes);
          out.push({
            pid: def.key, name: def.name, short: def.short, unit: def.unit,
            value: v === null ? null : Math.round(v * 1000) / 1000,
            rawHex: r!.text, ecu: f.ecu ?? b.rx, bytes, ts: Date.now(), ok: v !== null, source: def.source,
          });
        }
      }
    };
    try {
      if (elm.currentHeader === b.tx && !b.sub && b.tx === '7E0') await go();
      else await elm.withTarget(b, go);
    } catch {
      // The adapter cannot address this module at all: stop asking.
      for (const q of requests) this.state.set(this.id(b, q.request), { status: 'unsupported', misses: 2 });
    }
    return out;
  }
}
