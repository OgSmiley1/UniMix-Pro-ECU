/**
 * Decode stored (Mode 03), pending (Mode 07) and permanent (Mode 0A) DTCs.
 * Each DTC is two bytes; the top two bits pick the subsystem letter, the
 * next two bits give the first digit, and the remaining 12 bits give the
 * last three hex digits.
 */
export type DtcKind = 'stored' | 'pending' | 'permanent';
export type DtcDomain = 'P' | 'C' | 'B' | 'U';

export interface Dtc {
  code: string; // e.g. P0301
  raw: number; // 16-bit raw value
  domain: DtcDomain;
  ecu?: string;
  kind: DtcKind;
  description?: string;
}

const DOMAIN: DtcDomain[] = ['P', 'C', 'B', 'U'];

export function decodeDtc(hi: number, lo: number): string | null {
  const word = ((hi & 0xff) << 8) | (lo & 0xff);
  if (word === 0) return null; // 0000 means "no DTC" padding
  const domain = DOMAIN[(hi & 0xc0) >> 6];
  const first = (hi & 0x30) >> 4;
  const second = hi & 0x0f;
  const third = (lo & 0xf0) >> 4;
  const fourth = lo & 0x0f;
  return (
    domain +
    first.toString(16).toUpperCase() +
    second.toString(16).toUpperCase() +
    third.toString(16).toUpperCase() +
    fourth.toString(16).toUpperCase()
  );
}

/**
 * Decode a Mode 03 / 07 / 0A response. The leading byte is a DTC count on
 * CAN and may be absent on older K-line protocols; both are handled.
 */
export function decodeDtcList(
  bytes: number[],
  kind: DtcKind,
  ecu?: string,
): Dtc[] {
  if (bytes.length === 0) return [];
  // Heuristic: if byte count is odd, assume the first byte is a DTC count.
  let start = 0;
  if (bytes.length % 2 === 1) start = 1;
  const out: Dtc[] = [];
  for (let i = start; i + 1 < bytes.length; i += 2) {
    const raw = ((bytes[i] & 0xff) << 8) | (bytes[i + 1] & 0xff);
    if (raw === 0) continue;
    const code = decodeDtc(bytes[i], bytes[i + 1]);
    if (!code) continue;
    out.push({
      code,
      raw,
      domain: code[0] as DtcDomain,
      ecu,
      kind,
    });
  }
  return out;
}

/**
 * Decode the DTCs in one Mode 03/07/0A response message.
 *
 * On CAN the response is `4x <count> <pairs…>`. On K-line / KWP / J1850 it
 * is `4x <pairs…>` with no count byte (each line is its own message, padded
 * with 00 00). Deciding by protocol avoids the old odd/even heuristic, which
 * dropped the first code of K-line replies such as `43 13 49 52 01 00 00`
 * (P1349 + C1201). Zero pairs are padding, not "P0000".
 */
export function dtcsFromResponse(
  raw: number[],
  kind: DtcKind,
  ecu: string | undefined,
  can: boolean,
): Dtc[] {
  if (raw.length < 2) return [];
  const pairs = can ? raw.slice(2) : raw.slice(1);
  const out: Dtc[] = [];
  for (let i = 0; i + 1 < pairs.length; i += 2) {
    if (pairs[i] === 0 && pairs[i + 1] === 0) continue; // padding
    const code = decodeDtc(pairs[i], pairs[i + 1]);
    if (!code) continue;
    out.push({ code, raw: (pairs[i] << 8) | pairs[i + 1], domain: code[0] as DtcDomain, ecu, kind });
  }
  return out;
}

/**
 * Lookup table for DTCs this app explains in human language. We only
 * include SAE generic codes (P00xx–P0Fxx) and well-documented Toyota
 * manufacturer codes; anything else is shown with its raw code and
 * labelled "no stored description".
 */
export const DTC_DESCRIPTIONS: Record<string, string> = {
  P0010: 'Camshaft position actuator A circuit (bank 1)',
  P0011: 'Camshaft position – timing over-advanced (bank 1)',
  P0012: 'Camshaft position – timing over-retarded (bank 1)',
  P0013: 'Camshaft position actuator B circuit (bank 1)',
  P0014: 'Camshaft position – timing over-advanced (exhaust, bank 1)',
  P0020: 'Camshaft position actuator A circuit (bank 2)',
  P0031: 'HO2S heater control circuit low (bank 1 sensor 1)',
  P0101: 'MAF sensor A circuit range / performance',
  P0102: 'MAF sensor A circuit low input',
  P0103: 'MAF sensor A circuit high input',
  P0107: 'MAP sensor circuit low input',
  P0108: 'MAP sensor circuit high input',
  P0110: 'IAT sensor circuit malfunction',
  P0115: 'ECT sensor circuit malfunction',
  P0120: 'Throttle/pedal position sensor A circuit',
  P0121: 'Throttle/pedal position sensor A performance',
  P0128: 'Coolant thermostat (below regulating temperature)',
  P0130: 'O2 sensor circuit (bank 1 sensor 1)',
  P0133: 'O2 sensor slow response (bank 1 sensor 1)',
  P0135: 'O2 sensor heater circuit (bank 1 sensor 1)',
  P0137: 'O2 sensor circuit low voltage (bank 1 sensor 2)',
  P0138: 'O2 sensor circuit high voltage (bank 1 sensor 2)',
  P0141: 'O2 sensor heater circuit (bank 1 sensor 2)',
  P0150: 'O2 sensor circuit (bank 2 sensor 1)',
  P0155: 'O2 sensor heater circuit (bank 2 sensor 1)',
  P0171: 'System too lean (bank 1)',
  P0172: 'System too rich (bank 1)',
  P0174: 'System too lean (bank 2)',
  P0175: 'System too rich (bank 2)',
  P0300: 'Random / multiple cylinder misfire detected',
  P0301: 'Cylinder 1 misfire detected',
  P0302: 'Cylinder 2 misfire detected',
  P0303: 'Cylinder 3 misfire detected',
  P0304: 'Cylinder 4 misfire detected',
  P0305: 'Cylinder 5 misfire detected',
  P0306: 'Cylinder 6 misfire detected',
  P0325: 'Knock sensor 1 circuit (bank 1)',
  P0330: 'Knock sensor 2 circuit (bank 2)',
  P0335: 'Crankshaft position sensor A circuit',
  P0340: 'Camshaft position sensor A circuit (bank 1)',
  P0401: 'EGR flow insufficient detected',
  P0420: 'Catalyst system efficiency below threshold (bank 1)',
  P0430: 'Catalyst system efficiency below threshold (bank 2)',
  P0440: 'Evaporative emission control system',
  P0441: 'Evaporative emission control system incorrect purge flow',
  P0442: 'Evaporative emission system small leak detected',
  P0446: 'Evaporative emission control system vent control circuit',
  P0450: 'Evaporative emission control system pressure sensor',
  P0500: 'Vehicle speed sensor A',
  P0505: 'Idle air control system',
  P0560: 'System voltage',
  P0603: 'Internal control module keep-alive memory error',
  P0606: 'ECM/PCM processor fault',
  P0700: 'Transmission control system (MIL request)',
  P0750: 'Shift solenoid A',
  P1100: 'Toyota: MAF sensor out of self-test range',
  P1120: 'Toyota: accelerator pedal position sensor circuit',
  P1125: 'Toyota: throttle control motor circuit',
  P1300: 'Toyota: igniter circuit malfunction (ignition coil 1)',
  P1346: 'Toyota: VVT sensor circuit range/performance (bank 1)',
  P1349: 'Toyota: VVT system malfunction (bank 1)',
  P1354: 'Toyota: VVT system malfunction (bank 2)',
  P1601: 'Toyota: ECM BAT line malfunction',
  P1604: 'Toyota: startability malfunction',
  P1605: 'Toyota: knock control CPU malfunction',
  P1633: 'Toyota: ECM malfunction (ETCS circuit)',
  U0100: 'Lost communication with ECM/PCM A',
  U0101: 'Lost communication with TCM',
  U0121: 'Lost communication with ABS control module',
  U0126: 'Lost communication with steering angle sensor',
  U0151: 'Lost communication with SRS control module',
  B1100: 'Body: battery backup system malfunction',
  C1201: 'ABS/VSC: engine control system malfunction',
  C1223: 'ABS: TRAC/VSC indicator circuit malfunction',
};

export function describeDtc(code: string): string | undefined {
  return DTC_DESCRIPTIONS[code];
}
