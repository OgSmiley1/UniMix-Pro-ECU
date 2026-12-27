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
  /** UDS failure type byte (the "-11" in C1234-11), when the module gives one. */
  failure?: number;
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
 * Codes from the manufacturer read services on any module:
 * - 53: Toyota `53 <pairs>` or ISO 14230 `53 <count> <pairs>`. An odd number
 *   of bytes after 53 means a count byte is present.
 * - 58: `58 <count> (<hi> <lo> <status>)*`
 * - 59 02: `59 02 <mask> (<hi> <lo> <failure type> <status>)*`
 */
export function dtcsFromEnhanced(raw: number[], ecu?: string): Dtc[] {
  const out: Dtc[] = [];
  const add = (hi: number, lo: number, kind: DtcKind, failure?: number) => {
    const code = decodeDtc(hi, lo);
    if (code) out.push({ code, raw: (hi << 8) | lo, domain: code[0] as DtcDomain, ecu, kind, ...(failure ? { failure } : {}) });
  };
  if (raw[0] === 0x53) {
    const b = raw.slice(raw.length % 2 === 0 ? 2 : 1);
    for (let i = 0; i + 1 < b.length; i += 2) add(b[i], b[i + 1], 'stored');
  } else if (raw[0] === 0x58) {
    for (let i = 2; i + 2 < raw.length; i += 3) add(raw[i], raw[i + 1], 'stored');
  } else if (raw[0] === 0x59 && raw[1] === 0x02) {
    for (let i = 3; i + 3 < raw.length; i += 4) {
      const status = raw[i + 3];
      // Bit 3 = confirmed, bit 2 = pending, bit 0 = failing now. Anything else was only "not tested yet".
      if (status & 0x09) add(raw[i], raw[i + 1], 'stored', raw[i + 2]);
      else if (status & 0x04) add(raw[i], raw[i + 1], 'pending', raw[i + 2]);
    }
  }
  return out;
}

/**
 * Lookup table for DTCs this app explains in human language. We only
 * include SAE generic codes (P00xx–P0Fxx) and well-documented Toyota
 * manufacturer codes; anything else gets its general area and is marked as
 * having no exact text.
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
  P0100: 'Mass or Volume Air Flow Circuit Malfunction',
  P0105: 'Manifold Absolute Pressure/Barometric Pressure Circuit',
  P0106: 'MAP/Barometric Pressure Circuit Range/Performance',
  P0112: 'Intake Air Temperature Circuit Low',
  P0113: 'Intake Air Temperature Circuit High',
  P0117: 'Engine Coolant Temperature Circuit Low',
  P0118: 'Engine Coolant Temperature Circuit High',
  P0122: 'Throttle/Pedal Position Sensor A Circuit Low',
  P0123: 'Throttle/Pedal Position Sensor A Circuit High',
  P0125: 'Insufficient Coolant Temp for Closed Loop Fuel Control',
  P0131: 'O2 Sensor Circuit Low Voltage (Bank 1 Sensor 1)',
  P0132: 'O2 Sensor Circuit High Voltage (Bank 1 Sensor 1)',
  P0134: 'O2 Sensor Circuit No Activity Detected (Bank 1 Sensor 1)',
  P0136: 'O2 Sensor Circuit (Bank 1 Sensor 2)',
  P0161: 'O2 Sensor Heater Circuit (Bank 2 Sensor 2)',
  P0191: 'Fuel Rail Pressure Sensor Circuit Range/Performance',
  P0201: 'Injector Circuit Cylinder 1',
  P0202: 'Injector Circuit Cylinder 2',
  P0203: 'Injector Circuit Cylinder 3',
  P0204: 'Injector Circuit Cylinder 4',
  P0205: 'Injector Circuit Cylinder 5',
  P0206: 'Injector Circuit Cylinder 6',
  P0217: 'Engine Coolant Over Temperature Condition',
  P0230: 'Fuel Pump Primary Circuit',
  P0307: 'Cylinder 7 Misfire Detected',
  P0308: 'Cylinder 8 Misfire Detected',
  P0336: 'Crankshaft Position Sensor A Circuit Range/Performance',
  P0341: 'Camshaft Position Sensor A Circuit Range/Performance (Bank 1)',
  P0345: 'Camshaft Position Sensor A Circuit (Bank 2)',
  P0351: 'Ignition Coil A Primary/Secondary Circuit',
  P0352: 'Ignition Coil B Primary/Secondary Circuit',
  P0353: 'Ignition Coil C Primary/Secondary Circuit',
  P0354: 'Ignition Coil D Primary/Secondary Circuit',
  P0355: 'Ignition Coil E Primary/Secondary Circuit',
  P0356: 'Ignition Coil F Primary/Secondary Circuit',
  P0443: 'EVAP Purge Control Valve Circuit',
  P0455: 'EVAP Emission Control System Leak Detected (Large)',
  P0456: 'EVAP Emission Control System Leak Detected (Very Small)',
  P0506: 'Idle Control System RPM Lower Than Expected',
  P0507: 'Idle Control System RPM Higher Than Expected',
  P0562: 'System Voltage Low',
  P0563: 'System Voltage High',
  P0602: 'Control Module Programming Error',
  P0705: 'Transmission Range Sensor Circuit',
  P0715: 'Input/Turbine Speed Sensor A Circuit',
  P0717: 'Input/Turbine Speed Sensor A Circuit No Signal',
  P0741: 'Torque Converter Clutch Solenoid Performance/Stuck Off',
  P0761: 'Shift Solenoid C Performance/Stuck Off',
  P2102: 'Throttle Actuator Control Motor Circuit Low',
  P2103: 'Throttle Actuator Control Motor Circuit High',
  P2111: 'Throttle Actuator Control System Stuck Open',
  P2118: 'Throttle Actuator Control Motor Current Range/Performance',
  P2195: 'O2 Sensor Signal Biased/Stuck Lean (Bank 1 Sensor 1)',
  P2197: 'O2 Sensor Signal Biased/Stuck Lean (Bank 2 Sensor 1)',
  P2714: 'Pressure Control Solenoid D Performance/Stuck Off',
  P2757: 'Torque Converter Clutch Pressure Control Solenoid',
  U0129: 'Lost Communication With Brake System Control Module',
  P1346: 'Toyota: VVT sensor circuit range/performance (bank 1)',
  P1349: 'Toyota: VVT system malfunction (bank 1)',
  P1354: 'Toyota: VVT system malfunction (bank 2)',
  P1604: 'Toyota: startability malfunction',
  U0100: 'Lost communication with ECM/PCM A',
  U0101: 'Lost communication with TCM',
  U0121: 'Lost communication with ABS control module',
  U0126: 'Lost communication with steering angle sensor',
  U0151: 'Lost communication with SRS control module',
  C1201: 'ABS/VSC: engine control system malfunction',
};

/** What a code is about when its exact text is not in the table, from the SAE J2012 numbering. */
const P0_AREAS: Record<string, string> = {
  '0': 'fuel, air or auxiliary emission control', '1': 'fuel and air metering', '2': 'fuel and air metering (injectors)',
  '3': 'ignition or misfire', '4': 'emission control', '5': 'speed, idle control or auxiliary inputs',
  '6': 'engine computer and its outputs', '7': 'gearbox', '8': 'gearbox', '9': 'gearbox', A: 'hybrid drive',
};
const DOMAIN_AREAS = { P: 'engine or gearbox', C: 'chassis: brakes, steering or suspension', B: 'body: airbags, climate, doors or lights', U: 'communication between modules' };

export function describeDtc(code: string): string {
  const known = DTC_DESCRIPTIONS[code];
  if (known) return known;
  const cyl = /^P03(0[1-9]|1[0-2])$/.exec(code);
  if (cyl) return `Cylinder ${Number(cyl[1])} misfire detected`;
  const area = code.startsWith('P0') ? P0_AREAS[code[2]] : undefined;
  const maker = ['1', '3'].includes(code[1]) && code[0] !== 'U' ? 'Manufacturer code' : 'Code';
  return `${maker} for ${area ?? DOMAIN_AREAS[code[0] as DtcDomain]}. No exact text stored: look up ${code} in the Lexus repair manual.`;
}
