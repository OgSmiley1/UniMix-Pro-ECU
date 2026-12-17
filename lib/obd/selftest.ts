import { Elm327 } from './elm327';

export interface SelfTestResult {
  ok: boolean;
  adapter: string;
  protocol: string;
  voltage: number;
  /** Round trip for one Mode 01 request, ms. */
  roundTripMs: number | null;
  engineAnswered: boolean;
  fastPath: boolean;
  checks: { name: string; ok: boolean; detail: string }[];
}

/**
 * Adapter self-test: proves the whole chain (phone → adapter → car → back)
 * works and how fast it is. Read-only.
 */
export async function runSelfTest(elm: Elm327): Promise<SelfTestResult> {
  const checks: SelfTestResult['checks'] = [];
  const ati = await elm.send('ATI', { timeoutMs: 2000 }).catch((e) => ({ error: String(e), text: '' }) as const);
  const adapterOk = !('error' in ati && ati.error) && /ELM|OBD|STN|v\d/i.test(ati.text);
  checks.push({ name: 'Adapter answers', ok: adapterOk, detail: adapterOk ? ati.text : 'No ELM327 identification reply' });
  const rv = await elm.send('ATRV', { timeoutMs: 2000 }).catch(() => null);
  const voltage = rv?.text ? parseFloat(rv.text.replace(/[^\d.]/g, '')) || 0 : 0;
  checks.push({ name: 'Car voltage at the OBD port', ok: voltage > 11, detail: voltage ? `${voltage.toFixed(1)} V` : 'not reported' });
  const t0 = Date.now();
  const probe = await elm.pid(0x01, 0x0c).catch(() => null);
  const rtt = probe && !probe.error ? Date.now() - t0 : null;
  const engineAnswered = !!probe && !probe.error && probe.frames.some((f) => f.service === 0x41);
  checks.push({ name: 'Engine computer answers', ok: engineAnswered, detail: engineAnswered ? `RPM reply in ${rtt} ms` : 'No reply: is the ignition ON?' });
  checks.push({
    name: 'Fast live data',
    ok: elm.fastPath,
    detail: elm.fastPath ? 'Engine-only + one-reply requests active' : 'Adapter waits for its timeout on each request (slower)',
  });
  return {
    ok: adapterOk && engineAnswered,
    adapter: adapterOk ? ati.text : '',
    protocol: elm.protocol,
    voltage,
    roundTripMs: rtt,
    engineAnswered,
    fastPath: elm.fastPath,
    checks,
  };
}

export interface Candidate {
  name: string;
  address: string;
}

const ELM_NAME = /elm|obd|v-?link|vgate|icar|konnwei|viecar|scan|kiwi|veepeak/i;

/** Order paired devices so the likely OBD adapters are tried first. */
export function rankCandidates<T extends Candidate>(devices: T[]): T[] {
  return [...devices].sort((a, b) => Number(ELM_NAME.test(b.name)) - Number(ELM_NAME.test(a.name)));
}

/**
 * Adapter auto-find: try each paired device (likely adapters first) and keep
 * the first one that answers like an ELM327. `probe` connects, sends ATI and
 * disconnects; it must resolve the ATI reply or reject.
 */
export async function autoFindAdapter<T extends Candidate>(
  devices: T[],
  probe: (d: T) => Promise<string>,
  onTry?: (d: T, index: number, total: number) => void,
): Promise<{ device: T; reply: string } | null> {
  const ranked = rankCandidates(devices);
  for (let i = 0; i < ranked.length; i++) {
    onTry?.(ranked[i], i, ranked.length);
    try {
      const reply = await probe(ranked[i]);
      if (/ELM|OBD|STN/i.test(reply)) return { device: ranked[i], reply: reply.trim() };
    } catch {
      /* not an adapter, or out of range */
    }
  }
  return null;
}
