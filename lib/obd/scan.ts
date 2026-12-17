import { Elm327, isCanProtocol } from './elm327';
import { Dtc, dtcsFromResponse } from './dtc';

export interface EcuDescriptor {
  address: string;
  label: string;
  /** Request header to address this ECU. */
  reqHeader: string;
  /** Expected response header prefix. */
  respHeader: string;
  bus: '11bit' | '29bit';
}

/**
 * Candidate ECU addresses to probe during a multi-ECU scan. The order and
 * labels are tuned for Toyota/Lexus but every address here is part of the
 * standard ISO 15765-4 CAN addressing scheme and is probed harmlessly with
 * Mode 01 PID 00 — a read-only "which ECU are you?" query.
 */
export const COMMON_ECUS: EcuDescriptor[] = [
  { address: '7E0', label: 'Engine (ECM)', reqHeader: '7E0', respHeader: '7E8', bus: '11bit' },
  { address: '7E1', label: 'Transmission (TCM)', reqHeader: '7E1', respHeader: '7E9', bus: '11bit' },
  { address: '7E2', label: 'ABS / VSC', reqHeader: '7E2', respHeader: '7EA', bus: '11bit' },
  { address: '7E3', label: 'SRS airbag', reqHeader: '7E3', respHeader: '7EB', bus: '11bit' },
  { address: '7E4', label: 'Body / BCM', reqHeader: '7E4', respHeader: '7EC', bus: '11bit' },
  { address: '7E5', label: 'HVAC / climate', reqHeader: '7E5', respHeader: '7ED', bus: '11bit' },
  { address: '7E6', label: 'Immobilizer', reqHeader: '7E6', respHeader: '7EE', bus: '11bit' },
  { address: '7E7', label: 'Meter / instrument cluster', reqHeader: '7E7', respHeader: '7EF', bus: '11bit' },
  // 29-bit addresses for newer Toyota modules (ISO-TP over 29-bit CAN).
  { address: '18DA10F1', label: 'Engine (ECM, 29-bit)', reqHeader: '18DA10F1', respHeader: '18DAF110', bus: '29bit' },
  { address: '18DA18F1', label: 'TCM (29-bit)', reqHeader: '18DA18F1', respHeader: '18DAF118', bus: '29bit' },
  { address: '18DA28F1', label: 'ABS (29-bit)', reqHeader: '18DA28F1', respHeader: '18DAF128', bus: '29bit' },
  { address: '18DA40F1', label: 'Body (29-bit)', reqHeader: '18DA40F1', respHeader: '18DAF140', bus: '29bit' },
];

export interface EcuProbeResult {
  descriptor: EcuDescriptor;
  responded: boolean;
  supportedPids?: number[];
  stored: Dtc[];
  pending: Dtc[];
  permanent: Dtc[];
  error?: string;
}

/**
 * Walk a list of candidate ECUs, switching headers for each and collecting
 * any stored / pending / permanent DTCs. Non-responders are skipped. The
 * caller is expected to have run ATSP0 or set the correct protocol first.
 */
export async function scanEcus(
  elm: Elm327,
  candidates: EcuDescriptor[] = COMMON_ECUS,
  onProgress?: (e: { done: number; total: number; current: EcuDescriptor }) => void,
): Promise<EcuProbeResult[]> {
  const out: EcuProbeResult[] = [];
  let done = 0;
  const can = isCanProtocol(elm.protocol);
  const restoreHeader = elm.currentHeader;
  for (const c of candidates) {
    onProgress?.({ done, total: candidates.length, current: c });
    try {
      await elm.setHeader(c.reqHeader);
      // Probe with Mode 01 PID 00 (supported PIDs) — safe and informative.
      const probe = await elm.send('0100', { timeoutMs: 1500 }).catch(() => null);
      const responded = !!probe && !probe.error && probe.frames.length > 0;
      let stored: Dtc[] = [];
      let pending: Dtc[] = [];
      let permanent: Dtc[] = [];
      if (responded) {
        const r3 = await elm.send('03', { timeoutMs: 2500 }).catch(() => null);
        const r7 = await elm.send('07', { timeoutMs: 2500 }).catch(() => null);
        const rA = await elm.send('0A', { timeoutMs: 2500 }).catch(() => null);
        if (r3?.frames) {
          for (const f of r3.frames.filter((x) => x.service === 0x43))
            stored = stored.concat(dtcsFromResponse(f.raw, 'stored', f.ecu ?? c.respHeader, can));
        }
        if (r7?.frames) {
          for (const f of r7.frames.filter((x) => x.service === 0x47))
            pending = pending.concat(dtcsFromResponse(f.raw, 'pending', f.ecu ?? c.respHeader, can));
        }
        if (rA?.frames) {
          for (const f of rA.frames.filter((x) => x.service === 0x4a))
            permanent = permanent.concat(
              dtcsFromResponse(f.raw, 'permanent', f.ecu ?? c.respHeader, can),
            );
        }
      }
      out.push({
        descriptor: c,
        responded,
        stored,
        pending,
        permanent,
      });
    } catch (err: any) {
      out.push({
        descriptor: c,
        responded: false,
        stored: [],
        pending: [],
        permanent: [],
        error: err?.message || 'probe failed',
      });
    } finally {
      done += 1;
      onProgress?.({ done, total: candidates.length, current: c });
    }
  }
  // Put back the header live polling was using.
  try {
    await elm.setHeader(restoreHeader);
  } catch {}
  return out;
}
