import { isCanProtocol, Elm327 } from './elm327';
import { decodeDtc, dtcsFromResponse, Dtc } from './dtc';
import { PID_BY_CODE, decodeSupportedBitmap } from './pids';

export interface ReadingSample {
  pid: number;
  name: string;
  short: string;
  unit: string;
  value: number | null;
  rawHex: string;
  ecu?: string;
  ts: number;
  ok: boolean;
  error?: string;
}

/** Mode 01 PID read with full decoding. */
export async function readPid(
  elm: Elm327,
  pid: number,
): Promise<ReadingSample> {
  const def = PID_BY_CODE.get(pid);
  const resp = await elm.pid(0x01, pid);
  const ts = Date.now();
  if (resp.error || !resp.frames.length) {
    return {
      pid,
      name: def?.name ?? `PID ${pid.toString(16)}`,
      short: def?.short ?? `P${pid.toString(16).toUpperCase()}`,
      unit: def?.unit ?? '',
      value: null,
      rawHex: resp.text,
      ts,
      ok: false,
      error: resp.error ?? 'No frame',
    };
  }
  // Pick the first frame whose service=0x41 and PID matches.
  const frame =
    resp.frames.find((f) => f.service === 0x41 && f.pid === pid) ??
    resp.frames[0];
  const bytes = frame.data;
  if (!def) {
    return {
      pid,
      name: `PID ${pid.toString(16)}`,
      short: `P${pid.toString(16).toUpperCase()}`,
      unit: '',
      value: null,
      rawHex: resp.text,
      ts,
      ok: false,
      error: 'No decoder for this PID',
    };
  }
  if (bytes.length < def.bytes) {
    return {
      pid,
      name: def.name,
      short: def.short,
      unit: def.unit,
      value: null,
      rawHex: resp.text,
      ecu: frame.ecu,
      ts,
      ok: false,
      error: `Short response (${bytes.length} bytes)`,
    };
  }
  const v = def.decode(bytes);
  return {
    pid,
    name: def.name,
    short: def.short,
    unit: def.unit,
    value: v,
    rawHex: resp.text,
    ecu: frame.ecu,
    ts,
    ok: v !== null,
  };
}

/**
 * Discover which Mode 01 PIDs the ECU supports by walking the bitmap PIDs
 * 00, 20, 40, 60, 80, A0 and C0 as per J1979-2.
 */
export async function discoverSupportedPids(elm: Elm327): Promise<Set<number>> {
  const supported = new Set<number>();
  const bases = [0x00, 0x20, 0x40, 0x60, 0x80, 0xa0, 0xc0];
  for (const base of bases) {
    const resp = await elm.pid(0x01, base).catch(() => null);
    if (!resp || resp.error) break;
    const f = resp.frames.find((x) => x.service === 0x41 && x.pid === base);
    if (!f || f.data.length < 4) break;
    const pids = decodeSupportedBitmap(base, f.data);
    for (const p of pids) supported.add(p);
    // If the top bit of byte D is 0, the next bitmap isn't supported.
    const more = (f.data[3] & 0x01) === 0x01;
    if (!more) break;
  }
  return supported;
}

/** Decode Mode 09 VIN response (PID 02, 5 frames × 3 chars + fill). */
export async function readVin(elm: Elm327): Promise<string | null> {
  const resp = await elm.send('0902', { timeoutMs: 4000 });
  if (resp.error) return null;
  const frame = resp.frames.find((f) => f.service === 0x49 && f.pid === 0x02);
  if (!frame) return null;
  // Message count byte precedes 17 ASCII bytes; keep only printable.
  const ascii = frame.data
    .slice(1)
    .map((b) => (b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : ''))
    .join('')
    .trim();
  return ascii.length ? ascii : null;
}

/** Calibration ID (Mode 09 PID 04) and CVN (PID 06), where supported. */
export async function readCalibrationIds(
  elm: Elm327,
): Promise<{ id: string; cvn?: string }[]> {
  const resp = await elm.send('0904', { timeoutMs: 4000 }).catch(() => null);
  if (!resp || resp.error) return [];
  const frames = resp.frames.filter((f) => f.service === 0x49 && f.pid === 0x04);
  const out: { id: string; cvn?: string }[] = [];
  for (const f of frames) {
    const ascii = f.data
      .slice(1)
      .map((b) => (b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : ' '))
      .join('')
      .trim();
    if (ascii) out.push({ id: ascii, cvn: f.ecu });
  }
  return out;
}

export async function readDtcs(elm: Elm327): Promise<{ stored: Dtc[]; pending: Dtc[]; permanent: Dtc[] }> {
  // Ask every computer (functional 7DF) so gearbox codes show too, then go
  // back to the engine-only header used for fast live polling.
  const restore = elm.currentHeader;
  if (restore !== '7DF') await elm.setHeader('7DF').catch(() => undefined);
  let stored, pending, permanent;
  try {
    stored = await elm.send('03', { timeoutMs: 4000 }).catch(() => null);
    pending = await elm.send('07', { timeoutMs: 4000 }).catch(() => null);
    permanent = await elm.send('0A', { timeoutMs: 4000 }).catch(() => null);
  } finally {
    if (restore !== '7DF') await elm.setHeader(restore).catch(() => undefined);
  }

  const parse = (resp: typeof stored, kind: Dtc['kind']) => {
    if (!resp || resp.error) return [];
    // A negative reply (7F 0A 11 = "not supported") is not a trouble code.
    const frames = resp.frames.filter((f) => [0x43, 0x47, 0x4a].includes(f.service));
    return frames.flatMap((f) => dtcsFromResponse(f.raw, kind, f.ecu, isCanProtocol(elm.protocol)));
  };

  return {
    stored: parse(stored, 'stored'),
    pending: parse(pending, 'pending'),
    permanent: parse(permanent, 'permanent'),
  };
}

/** Mode 04 — clear emissions-related DTCs and freeze frame. */
export async function clearDtcs(elm: Elm327): Promise<boolean> {
  const resp = await elm.send('04', { timeoutMs: 4000 });
  if (resp.error) return false;
  // Positive response is 0x44 with no data.
  return resp.frames.some((f) => f.service === 0x44);
}

/** Mode 01 PID 01 readiness monitors. */
export interface Readiness {
  milOn: boolean;
  dtcCount: number;
  monitors: { name: string; supported: boolean; ready: boolean }[];
}

export async function readReadiness(elm: Elm327): Promise<Readiness | null> {
  const resp = await elm.pid(0x01, 0x01);
  if (resp.error) return null;
  const f = resp.frames.find((x) => x.service === 0x41 && x.pid === 0x01);
  if (!f || f.data.length < 4) return null;
  const [a, b, c, d] = f.data;
  const milOn = (a & 0x80) !== 0;
  const dtcCount = a & 0x7f;
  const monitors: Readiness['monitors'] = [
    { name: 'Misfire', supported: (b & 0x01) !== 0, ready: (b & 0x10) === 0 },
    { name: 'Fuel system', supported: (b & 0x02) !== 0, ready: (b & 0x20) === 0 },
    { name: 'Components', supported: (b & 0x04) !== 0, ready: (b & 0x40) === 0 },
    { name: 'Catalyst', supported: (c & 0x01) !== 0, ready: (d & 0x01) === 0 },
    { name: 'Heated catalyst', supported: (c & 0x02) !== 0, ready: (d & 0x02) === 0 },
    { name: 'Evap system', supported: (c & 0x04) !== 0, ready: (d & 0x04) === 0 },
    { name: 'Secondary air', supported: (c & 0x08) !== 0, ready: (d & 0x08) === 0 },
    { name: 'A/C refrigerant', supported: (c & 0x10) !== 0, ready: (d & 0x10) === 0 },
    { name: 'O2 sensor', supported: (c & 0x20) !== 0, ready: (d & 0x20) === 0 },
    { name: 'O2 sensor heater', supported: (c & 0x40) !== 0, ready: (d & 0x40) === 0 },
    { name: 'EGR system', supported: (c & 0x80) !== 0, ready: (d & 0x80) === 0 },
  ];
  return { milOn, dtcCount, monitors };
}

/** Mode 02 freeze frame: the values the ECU stored when a fault was set. */
export interface FreezeFrame {
  /** The trouble code that triggered the snapshot. */
  dtc: string;
  ecu?: string;
  values: ReadingSample[];
}

/** PIDs worth reading from a freeze frame (load, temps, trims, rpm, speed...). */
export const FREEZE_FRAME_PIDS = [0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0b, 0x0c, 0x0d, 0x0e, 0x0f, 0x10, 0x11];

/**
 * Read freeze frame 0 (Mode 02). Returns null when the ECU holds no freeze
 * frame (it answers NO DATA or "7F 02 12"), which is normal with no stored
 * fault. Each value request is `02 <pid> 00`; the reply is `42 <pid> 00 <data>`.
 */
export async function readFreezeFrame(elm: Elm327, pids: number[] = FREEZE_FRAME_PIDS): Promise<FreezeFrame | null> {
  const h = (n: number) => n.toString(16).toUpperCase().padStart(2, '0');
  const head = await elm.send('020200', { timeoutMs: 3000 }).catch(() => null);
  if (!head || head.error) return null;
  const f = head.frames.find((x) => x.service === 0x42 && x.pid === 0x02);
  if (!f || f.data.length < 3) return null;
  // data = [frame number, DTC hi, DTC lo]
  const dtc = decodeDtc(f.data[1], f.data[2]);
  if (!dtc) return null;
  const values: ReadingSample[] = [];
  for (const pid of pids) {
    const def = PID_BY_CODE.get(pid);
    if (!def) continue;
    const r = await elm.send(`02${h(pid)}00`, { timeoutMs: 1500 }).catch(() => null);
    const fr = r && !r.error ? r.frames.find((x) => x.service === 0x42 && x.pid === pid) : undefined;
    if (!fr || fr.data.length < 1 + def.bytes) continue;
    const v = def.decode(fr.data.slice(1, 1 + def.bytes));
    values.push({ pid, name: def.name, short: def.short, unit: def.unit, value: v, rawHex: r?.text ?? '', ecu: fr.ecu, ts: Date.now(), ok: v !== null });
  }
  return { dtc, ecu: f.ecu, values };
}
