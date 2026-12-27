import { CanTarget, Elm327, ElmFrame, ElmResponse, TRANSIENT, isCanProtocol } from './elm327';
import { Dtc, DtcKind, dtcsFromResponse, dtcsFromEnhanced } from './dtc';
import { explainNegative } from './negative';

/** One computer in the car that can be asked for trouble codes. */
export interface CarModule extends CanTarget {
  id: string;
  name: string;
  /** Clearing this one is a safety decision and is never part of "clear all" by default. */
  safety?: boolean;
  /** Found by the full search, not from the known list. */
  discovered?: boolean;
}

const mod = (tx: string, name: string, extra: Partial<CarModule> = {}): CarModule => ({
  id: extra.sub ? `${tx}:${extra.sub}` : tx,
  tx,
  rx: (parseInt(tx, 16) + 8).toString(16).toUpperCase(),
  name,
  ...extra,
});

/**
 * Toyota/Lexus module addresses on 11-bit CAN; every reply id is request + 8.
 * Addresses from commaai/opendbc (toyota/values.py, MIT) and OBDb Lexus-IS.
 * Older cars answer on fewer of them, so silence is normal.
 */
export const LEXUS_MODULES: CarModule[] = [
  mod('7E0', 'Engine'),
  mod('7E1', 'Gearbox'),
  mod('7B0', 'ABS / stability control'),
  mod('780', 'Airbags (SRS)', { safety: true }),
  mod('7C0', 'Dashboard'),
  mod('7C4', 'Climate control'),
  mod('7A1', 'Power steering'),
  mod('7A0', 'Power steering (second address)'),
  mod('7B3', 'Steering angle sensor'),
  mod('750', 'Body control', { sub: '40' }),
  mod('750', 'Gateway', { sub: '5F' }),
  mod('750', 'Tyre pressure', { sub: '2A' }),
  mod('750', 'Parking brake', { sub: '2C' }),
  mod('730', 'Brake booster / parking brake'),
  mod('784', 'Airbags (second address)', { safety: true }),
  mod('701', 'Gearbox (second address)'),
  mod('7E2', 'Extra computer 7E2'),
  mod('7E3', 'Extra computer 7E3'),
];

export type ModuleStatus =
  /** Codes were read (possibly zero of them). */
  | 'read'
  /** It answered, but refused every way of asking for codes. */
  | 'refused'
  /** Nothing at this address. */
  | 'silent'
  /** The adapter could not do it. */
  | 'error';

export interface ModuleReport {
  module: CarModule;
  status: ModuleStatus;
  codes: Dtc[];
  /** Service that produced the codes; decides how they are cleared. */
  service?: number;
  /** Manufacturer service that also held codes on an engine or gearbox computer. */
  extended?: number;
  detail?: string;
  /** Exact exchange with the module, so an odd reply can be looked at. */
  exchange: { sent: string; reply: string }[];
}

export type ClearOutcome = 'cleared' | 'came-back' | 'refused' | 'no-answer' | 'unverified';

export interface ClearReport {
  module: CarModule;
  outcome: ClearOutcome;
  before: number;
  after?: ModuleReport;
  detail: string;
  exchange: { sent: string; reply: string }[];
}

/** Ways to ask a non-emissions module for its codes: Toyota/KWP first, then UDS. */
const READ_FORMS = ['13', '13FF00', '1800FF00', '1902FF'];

const obdAddress = (m: CanTarget) => /^7E[0-7]$/.test(m.tx) && !m.sub;
const positive = (r: ElmResponse | null, service: number) => r?.frames.find((f) => f.service === service + 0x40);
const negative = (r: ElmResponse | null) => r?.frames.find((f) => f.service === 0x7f);
const pendingOnly = (r: ElmResponse | null) => !!r && r.frames.length > 0 && r.frames.every((f) => f.service === 0x7f && f.data[1] === 0x78);

/**
 * Ask, record the exchange, and give a module that says "busy, wait" (7F xx 78)
 * a longer listening window. Never repeats a request that changes the car.
 */
async function ask(elm: Elm327, cmd: string, log: ModuleReport['exchange'], repeatable = true, from?: CanTarget): Promise<ElmResponse | null> {
  let foreign = false;
  const once = async () => {
    const r = await elm.send(cmd, { timeoutMs: 6000 }).catch((e: Error) => ({ cmd, text: e.message, frames: [], error: e.message, elapsedMs: 0 }) as ElmResponse);
    log.push({ sent: cmd, reply: r.text });
    return r;
  };
  // Only the module asked may answer. A late reply from another computer is not its code.
  const go = async () => {
    const r = await once();
    const own = from ? r.frames.filter((f) => sameModule(f, from)) : r.frames;
    foreign = r.frames.length > 0 && own.length === 0;
    return { ...r, frames: own };
  };
  let r = await go();
  if (repeatable && foreign) r = await go();
  // Line noise is worth one more try, but never for a request that changes the car.
  if (repeatable && r.error && TRANSIENT.test(r.error)) r = await go();
  // "Busy, ask again" means nothing was done yet, so repeating is safe for any request.
  for (let i = 0; i < 3 && negative(r)?.data[1] === 0x21; i++) {
    await new Promise((done) => setTimeout(done, 300));
    r = await go();
  }
  return pendingOnly(r) && repeatable ? patiently(elm, go) : r;
}

/** Let the adapter listen for its full second instead of cutting slow modules off. */
async function patiently<T>(elm: Elm327, fn: () => Promise<T>): Promise<T> {
  return elm.withTiming('0', 'FF', fn);
}

function sameModule(f: ElmFrame, m: CanTarget): boolean {
  return !f.ecu || f.ecu === m.rx;
}

async function readObdCodes(elm: Elm327, m: CarModule, log: ModuleReport['exchange']): Promise<{ codes: Dtc[]; answered: boolean; supported: boolean }> {
  const codes: Dtc[] = [];
  let supported = false;
  let answered = false;
  for (const [cmd, kind] of [['03', 'stored'], ['07', 'pending'], ['0A', 'permanent']] as [string, DtcKind][]) {
    const r = await ask(elm, cmd, log, true, m);
    if (r?.frames.some((f) => sameModule(f, m))) answered = true;
    else if (cmd === '03') break; // nobody home: skip the other two
    for (const f of r?.frames ?? []) {
      if (f.service === parseInt(cmd, 16) + 0x40 && sameModule(f, m)) {
        supported = true;
        codes.push(...dtcsFromResponse(f.raw, kind, m.rx, true));
      }
    }
  }
  return { codes, answered, supported };
}

const unique = (codes: Dtc[]) => {
  const seen = new Set<string>();
  return codes.filter((c) => !seen.has(`${c.code}/${c.kind}`) && seen.add(`${c.code}/${c.kind}`));
};

/** Read one module's codes, whatever dialect it speaks. */
export async function readModule(elm: Elm327, m: CarModule): Promise<ModuleReport> {
  const exchange: ModuleReport['exchange'] = [];
  const base = { module: m, exchange };
  try {
    return await elm.withTarget(m, async (): Promise<ModuleReport> => {
      let codes: Dtc[] = [];
      let service: number | undefined;
      const replies = new Map<string, ElmResponse | null>();
      const once = async (cmd: string) => {
        if (!replies.has(cmd)) replies.set(cmd, await ask(elm, cmd, exchange, true, m));
        return replies.get(cmd)!;
      };
      if (obdAddress(m)) {
        const obd = await readObdCodes(elm, m, exchange);
        if (!obd.answered) return { ...base, status: 'silent', codes: [] };
        codes = obd.codes;
        if (obd.supported) service = 0x03;
      } else {
        // Three different knocks before calling an address empty.
        let there = false;
        for (const knock of ['13', '3E', '1902FF']) if ((there = !!(await once(knock))?.frames.length)) break;
        if (!there) return { ...base, status: 'silent', codes: [] };
      }
      let refusal: string | undefined;
      for (const form of READ_FORMS) {
        const r = await once(form);
        const sid = parseInt(form.slice(0, 2), 16);
        const ok = positive(r, sid);
        if (ok) {
          const more = dtcsFromEnhanced(ok.raw, m.rx);
          return { ...base, status: 'read', service: service ?? sid, extended: service && more.length ? sid : undefined, codes: unique([...codes, ...more]) };
        }
        const no = negative(r);
        if (no) refusal = explainNegative(no.data[1]);
      }
      if (service !== undefined) return { ...base, status: 'read', service, codes: unique(codes) };
      return { ...base, status: 'refused', codes: [], detail: refusal ? `It said: ${refusal}` : 'It is there but did not answer any request for codes' };
    });
  } catch (e) {
    return { ...base, status: 'error', codes: [], detail: (e as Error).message };
  }
}

/** Cars without 11-bit CAN: only what answers the shared OBD address can be reached. */
export async function readFunctional(elm: Elm327): Promise<ModuleReport[]> {
  const exchange: ModuleReport['exchange'] = [];
  const can = isCanProtocol(elm.protocol);
  const found = new Map<string, Dtc[]>();
  for (const [cmd, kind] of [['03', 'stored'], ['07', 'pending'], ['0A', 'permanent']] as [string, DtcKind][]) {
    const r = await ask(elm, cmd, exchange);
    for (const f of r?.frames ?? []) {
      if (f.service !== parseInt(cmd, 16) + 0x40) continue;
      const key = f.ecu ?? '?';
      found.set(key, [...(found.get(key) ?? []), ...dtcsFromResponse(f.raw, kind, f.ecu, can)]);
    }
  }
  return [...found].map(([ecu, codes]) => ({
    module: { id: `F:${ecu}`, tx: elm.currentHeader, rx: ecu, name: /^(10|11|18DAF110)$/.test(ecu) ? 'Engine' : `Computer ${ecu}` },
    status: 'read' as const,
    service: 0x03,
    codes: unique(codes),
    exchange,
  }));
}

export interface ScanProgress {
  done: number;
  total: number;
  label: string;
}

export async function scanModules(
  elm: Elm327,
  modules: CarModule[],
  onProgress?: (p: ScanProgress) => void,
  onReport?: (r: ModuleReport) => void,
  alive: () => boolean = () => true,
): Promise<ModuleReport[]> {
  if (!/CAN 11/.test(elm.protocol)) return readFunctional(elm);
  const out: ModuleReport[] = [];
  for (const [i, m] of modules.entries()) {
    if (!alive()) break;
    onProgress?.({ done: i, total: modules.length, label: m.name });
    const r = await readModule(elm, m);
    out.push(r);
    onReport?.(r);
  }
  onProgress?.({ done: modules.length, total: modules.length, label: 'Done' });
  return out;
}

/**
 * Knock on every diagnostic address (700-7E7) with "tester present", which
 * changes nothing, and list whatever answers. Finds modules not on the list.
 */
export async function discoverModules(
  elm: Elm327,
  known: CarModule[],
  onProgress?: (p: ScanProgress) => void,
  alive: () => boolean = () => true,
): Promise<CarModule[]> {
  if (!/CAN 11/.test(elm.protocol)) return [];
  const have = new Set(known.filter((m) => !m.sub).map((m) => m.tx));
  const ids: string[] = [];
  for (let id = 0x700; id < 0x7e8; id++) {
    const tx = id.toString(16).toUpperCase();
    // Replies are request + 8, so ids with that bit set are replies; 750 needs a sub-address.
    if (!(id & 8) && !have.has(tx) && tx !== '750') ids.push(tx);
  }
  const found: CarModule[] = [];
  for (const [i, tx] of ids.entries()) {
    if (!alive()) break;
    onProgress?.({ done: i, total: ids.length, label: `Address ${tx}` });
    const m = mod(tx, `Unknown module ${tx}`, { discovered: true, safety: true });
    const there = await elm
      .withTarget(m, () =>
        // 100 ms per knock: over a hundred addresses have to be tried.
        elm.withTiming('0', '19', async () => {
          for (const cmd of ['3E', '3E00']) {
            const r = await elm.send(cmd, { timeoutMs: 1500 }).catch(() => null);
            if (r?.frames.some((f) => sameModule(f, m))) return true;
          }
          return false;
        }),
      )
      .catch(() => false);
    if (there) found.push(m);
  }
  onProgress?.({ done: ids.length, total: ids.length, label: 'Done' });
  return found;
}

/** Clear requests to send, as groups: within a group the next form is a fallback for the one before. */
function clearGroups(before: ModuleReport): string[][] {
  const forms = (service?: number) =>
    service === 0x19 ? ['14FFFFFF'] : service === 0x13 || service === 0x18 ? ['14', '14FF00'] : ['14', '14FF00', '14FFFFFF'];
  const m = before.module;
  if (m.id.startsWith('F:') || obdAddress(m)) return [['04'], ...(before.extended ? [forms(before.extended)] : [])];
  return [forms(before.service)];
}

/**
 * Clear one module, then read it again. "Cleared" is only reported when the
 * second read comes back empty; an accepted request alone proves nothing.
 */
export async function clearModule(elm: Elm327, before: ModuleReport, settleMs = 1000): Promise<ClearReport> {
  const { module: m } = before;
  const exchange: ClearReport['exchange'] = [];
  const count = before.codes.length;
  let accepted = false;
  let refusal: number | undefined;
  // Shared-address cars have no single sender to insist on.
  const from = m.id.startsWith('F:') ? undefined : m;
  const group = async (forms: string[]) => {
    for (const form of forms) {
      let r = await ask(elm, form, exchange, false, from);
      // "Not in this session": open the module's diagnostic session, which ends by itself, and ask again.
      if ([0x7e, 0x7f].includes(negative(r)?.data[1] ?? 0) && positive(await ask(elm, '1003', exchange, false, from), 0x10)) {
        r = await ask(elm, form, exchange, false, from);
      }
      // "Still working" means it took the request: do not send another.
      if (positive(r, parseInt(form.slice(0, 2), 16)) || pendingOnly(r)) {
        accepted = true;
        return;
      }
      const no = negative(r);
      if (no) refusal = no.data[1];
      // Only "I do not know that request" justifies trying another form.
      if (no && ![0x11, 0x12, 0x13].includes(no.data[1])) return;
    }
  };
  const run = () => patiently(elm, async () => { for (const g of clearGroups(before)) await group(g); });
  try {
    if (m.id.startsWith('F:')) await run();
    else await elm.withTarget(m, run);
  } catch (e) {
    return { module: m, outcome: 'no-answer', before: count, detail: (e as Error).message, exchange };
  }
  await new Promise((r) => setTimeout(r, settleMs));
  const after = m.id.startsWith('F:') ? (await readFunctional(elm)).find((x) => x.module.id === m.id) : await readModule(elm, m);
  const left = after?.codes.length ?? 0;
  const base = { module: m, before: count, after, exchange };
  if (after?.status === 'read' && left === 0 && (accepted || count > 0)) {
    return { ...base, outcome: 'cleared', detail: count ? `${count} cleared. Read again: no codes.` : 'Accepted. Read again: no codes.' };
  }
  if (accepted && after?.status === 'read') {
    return { ...base, outcome: 'came-back', detail: `The module accepted the clear, but ${left} code${left === 1 ? ' is' : 's are'} still there. That usually means the fault is present right now, or the code is permanent and goes away by itself after repair.` };
  }
  if (accepted) return { ...base, outcome: 'unverified', detail: 'The module accepted the clear, but did not answer when read again.' };
  if (refusal !== undefined) return { ...base, outcome: 'refused', detail: `Refused: ${explainNegative(refusal)}` };
  return { ...base, outcome: 'no-answer', detail: 'No answer to the clear request. Turn the ignition ON with the engine OFF and try again.' };
}
