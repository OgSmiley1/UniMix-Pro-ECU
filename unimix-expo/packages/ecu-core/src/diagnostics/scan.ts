import { DtcEntry, EcuScanResult, ModuleProbe, ScanReport, TelemetrySample, VehicleInfo } from '@unimix/shared-types';
import { ELM327Driver } from '../adapters/obd2/elm327.driver';
import { OBD2_PIDS, STANDARD_BARO_KPA, boostPsiFromMap } from '../adapters/obd2/pid-definitions';
import { analyzeScan } from './analyze';
import { parseDtcLines, parseMilStatus, parseNegativeResponse } from './dtc-parser';

export interface ScanOptions {
  vehicle?: VehicleInfo;
  adapterLabel: string;
  scanId: string;
  /**
   * Deep scan: also probe every other diagnostic address on the CAN bus with read-only
   * requests. Only runs with the engine OFF (ignition ON), because it puts extra frames
   * on the car's network.
   */
  deep?: boolean;
  onProgress?: (message: string, fraction: number) => void;
  /** Injected for deterministic tests. */
  now?: () => Date;
}

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** The standard OBD-II computers on CAN (request IDs). */
const STANDARD_ECUS: Array<[string, string]> = [
  ['7E0', 'Engine (ECM)'],
  ['7E1', 'Transmission (TCM)'],
  ['7E2', 'Hybrid / other powertrain'],
];

/** Every 11-bit diagnostic request ID a deep scan tries (0x700-0x7F7, response = request + 8). */
export function deepScanAddresses(): number[] {
  const out: number[] = [];
  for (let id = 0x700; id <= 0x7f7; id++) {
    if ((id & 0x0f) >= 8) continue; // those are response IDs
    if (id >= 0x7e0 && id <= 0x7e7) continue; // read already as standard OBD computers
    out.push(id);
  }
  return out;
}

const FREEZE_PIDS = [0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0c, 0x0d, 0x0f, 0x10, 0x11];

/**
 * Full diagnostic scan. Every step is isolated: a failing request is recorded in `notes`
 * and the scan continues, so the report always says what was and was not read.
 */
export async function runDiagnosticScan(driver: ELM327Driver, opts: ScanOptions): Promise<ScanReport> {
  const notes: string[] = [];
  const progress = (m: string, f: number): void => opts.onProgress?.(m, f);
  const report: ScanReport = {
    app: 'unimix-pro-ecu',
    version: 3,
    scanId: opts.scanId,
    timestamp: (opts.now?.() ?? new Date()).toISOString(),
    vehicle: opts.vehicle,
    adapter: opts.adapterLabel,
    supportedPids: [],
    storedDtcs: [],
    pendingDtcs: [],
    live: { timestamp: Date.now() },
    raw: { mode03: [], mode07: [], freezeFrame: [] },
    notes,
  };

  progress('Reading battery voltage', 0.02);
  report.batteryVoltage = await driver.readVoltage();

  // Protocol discovery with the same fallbacks the standalone app used.
  progress('Finding the car protocol', 0.05);
  let supported: Set<number> | null = null;
  for (const protocol of ['ATSP0', 'ATSP6', 'ATSP3'] as const) {
    try {
      if (protocol !== 'ATSP0') {
        notes.push(`No reply on the previous protocol, trying ${protocol}.`);
        await driver.setProtocol(protocol);
      }
      supported = await driver.supportedPids();
      if (supported.size > 0) break;
    } catch (e) {
      notes.push(`Supported-data query failed (${protocol}): ${errText(e)}`);
    }
  }
  if (!supported || supported.size === 0) {
    notes.push('The engine computer did not answer. Check the ignition is ON and the adapter is seated.');
    supported = new Set();
  }
  report.protocol = await driver.detectFraming();

  // On CAN, talk to the engine computer alone so the gearbox's replies don't mix in.
  if (driver.framing === 'can') {
    try {
      await driver.setTarget('7E0');
      const engineOnly = await driver.supportedPids();
      if (engineOnly.size > 0) supported = engineOnly;
    } catch {
      notes.push('Could not address the engine computer directly; using combined replies.');
      await driver.setTarget(null).catch(() => undefined);
    }
  }
  report.supportedPids = Array.from(supported).sort((a, b) => a - b);

  progress('Reading warning light and self-tests', 0.15);
  try {
    const mil = parseMilStatus(await driver.queryPid(0x01, 0x01));
    if (mil) report.mil = mil;
  } catch (e) {
    notes.push(`Warning-light status unavailable: ${errText(e)}`);
  }

  progress('Reading VIN', 0.2);
  try {
    report.vin = await driver.readVin();
    if (!report.vin) notes.push('VIN not reported by this car over generic OBD.');
  } catch (e) {
    notes.push(`VIN unavailable: ${errText(e)}`);
  }

  progress('Reading trouble codes', 0.28);
  const readCodes = async (mode: 0x03 | 0x07, label: string): Promise<{ codes: DtcEntry[]; raw: string[] }> => {
    try {
      const r = await driver.readDtcsRaw(mode);
      const neg = parseNegativeResponse(r.raw);
      if (neg) notes.push(`${label} codes: the computer replied "${neg.meaning}" (that is not a fault code).`);
      return r;
    } catch (e) {
      notes.push(`${label} codes unavailable: ${errText(e)}`);
      return { codes: [], raw: [] };
    }
  };
  const stored = await readCodes(0x03, 'Stored');
  report.storedDtcs = stored.codes;
  report.raw.mode03 = stored.raw;
  const pending = await readCodes(0x07, 'Pending');
  report.pendingDtcs = pending.codes;
  report.raw.mode07 = pending.raw;

  progress('Reading freeze frame', 0.36);
  try {
    const freeze = await driver.readFreezeFrameDtc();
    report.freezeFrameDtc = freeze.dtc;
    report.raw.freezeFrame = freeze.raw;
    const neg = parseNegativeResponse(freeze.raw);
    if (neg) notes.push(`Freeze frame: the computer replied "${neg.meaning}" (normal when no fault is stored).`);
    if (freeze.dtc) {
      const ff: TelemetrySample = { timestamp: Date.now() };
      for (const pid of FREEZE_PIDS) {
        const def = OBD2_PIDS.find((p) => p.pid === pid);
        if (!def) continue;
        const data = await driver.readFreezeFramePid(pid, def.bytes).catch(() => undefined);
        if (data) (ff as unknown as Record<string, number>)[def.key] = def.decode(data);
      }
      if (Object.keys(ff).length > 1) report.freezeFrameData = ff;
    }
  } catch (e) {
    notes.push(`Freeze frame unavailable: ${errText(e)}`);
  }

  // One live snapshot of everything the engine computer advertised (both banks, trims, distances).
  progress('Reading live data', 0.45);
  const live: TelemetrySample = { timestamp: Date.now() };
  let baro = STANDARD_BARO_KPA;
  for (const def of OBD2_PIDS) {
    if (supported.size > 0 && !supported.has(def.pid)) continue;
    try {
      const data = await driver.queryPid(0x01, def.pid, 2500);
      if (data.length < def.bytes) continue;
      const value = def.decode(data);
      if (def.key === 'baroKpa') baro = value;
      else (live as unknown as Record<string, number>)[def.key] = value;
    } catch {
      /* a PID the car does not implement is normal, not an error */
    }
  }
  if (live.mapKpa !== undefined) live.boostPsi = Math.round(boostPsiFromMap(live.mapKpa, baro) * 10) / 10;
  report.live = live;

  // Other standard computers (gearbox etc.), each addressed on its own.
  if (driver.framing === 'can') {
    progress('Checking the gearbox and other standard computers', 0.55);
    const ecus: EcuScanResult[] = [];
    for (const [address, name] of STANDARD_ECUS) {
      const result: EcuScanResult = { name, address, responded: false, storedDtcs: [], pendingDtcs: [], raw: {} };
      try {
        await driver.setTarget(address);
        for (const [mode, key] of [[0x03, '03'], [0x07, '07']] as const) {
          const r = await driver.readDtcsRaw(mode).catch(() => ({ codes: [] as DtcEntry[], raw: [] as string[] }));
          result.raw[key] = r.raw;
          if (r.raw.some((l) => /^[0-9A-F]/i.test(l) && !/NO DATA/i.test(l))) result.responded = true;
          if (mode === 0x03) result.storedDtcs = parseDtcLines(r.raw, 0x43, 'can');
          else result.pendingDtcs = parseDtcLines(r.raw, 0x47, 'can');
        }
      } catch (e) {
        result.raw.error = [errText(e)];
      }
      if (result.responded) ecus.push(result);
    }
    await driver.setTarget('7E0').catch(() => undefined);
    report.ecus = ecus;
    // Codes from non-engine computers are shown per computer; engine codes stay in storedDtcs.
  }

  // Deep scan of every other module (engine off only).
  if (opts.deep) {
    if (driver.framing !== 'can') {
      notes.push('Deep scan needs a CAN car; this one uses an older bus, so it was skipped.');
    } else if ((live.rpm ?? 0) > 0) {
      notes.push('Deep scan skipped: switch the engine OFF and leave the ignition ON, then run it again.');
    } else {
      const addresses = deepScanAddresses();
      const modules: ModuleProbe[] = [];
      for (let i = 0; i < addresses.length; i++) {
        progress(`Deep scan: probing ${addresses[i].toString(16).toUpperCase()}`, 0.6 + (0.38 * i) / addresses.length);
        try {
          const probe = await driver.probeModule(addresses[i]);
          if (probe.present) modules.push(probe);
        } catch (e) {
          notes.push(`Probe ${addresses[i].toString(16).toUpperCase()} failed: ${errText(e)}`);
        }
      }
      report.modules = modules;
      notes.push(`Deep scan probed ${addresses.length} addresses; ${modules.length} module(s) answered.`);
    }
  }

  await driver.setTarget(null).catch(() => undefined);
  progress('Analysing', 0.99);
  report.diagnosis = analyzeScan(report);
  progress('Done', 1);
  return report;
}
