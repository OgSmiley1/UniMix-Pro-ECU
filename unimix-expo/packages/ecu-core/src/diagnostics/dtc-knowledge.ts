/**
 * Plain-language knowledge for common trouble codes: what it means, how serious it is,
 * likely causes (most likely first) and what to check first.
 *
 * This is general OBD-II guidance, not a repair manual. Causes are ordered by how often
 * they are the culprit in practice, and every entry tells the user to confirm by testing
 * before replacing parts. Unknown codes fall back to a family description so the user
 * always gets *some* direction, never just a number.
 */
export type CodeSeverity = 'urgent' | 'soon' | 'info';
export type DriveAdvice = 'yes' | 'with-care' | 'no';

export interface DtcKnowledge {
  system: string;
  severity: CodeSeverity;
  drive: DriveAdvice;
  /** What it means and what you may notice, in plain words. */
  meaning: string;
  causes: string[];
  checks: string[];
  /** True when this code is a side effect of another one (fix the other first). */
  companion?: boolean;
}

const MISFIRE_CHECKS = [
  'If the check-engine light is FLASHING, stop driving hard: unburnt fuel can overheat and destroy the catalytic converter.',
  'Read the freeze frame: a misfire that happens only under load points to plugs/coils; at idle only points to vacuum leaks or injectors.',
  'Swap the coil (or plug) from the misfiring cylinder with a neighbour, clear, and see whether the misfire code follows it.',
  'Inspect spark plugs (gap, wear, oil or fuel fouling) and the coil boot/connector.',
];

const lean = (bank: string): DtcKnowledge => ({
  system: 'Fuel / air metering',
  severity: 'soon',
  drive: 'with-care',
  meaning: `The engine is running lean on ${bank}: the computer is adding extra fuel to compensate for too much air or too little fuel. You may notice rough idle, hesitation, poor economy.`,
  causes: [
    'Air leak after the air-flow sensor (cracked intake hose or boot, loose clamp, vacuum hose, intake gasket)',
    'Dirty or failing mass air flow (MAF) sensor',
    'Low fuel pressure (weak pump, clogged fuel filter, failing regulator)',
    'Clogged or weak injectors',
    'Exhaust leak ahead of the oxygen sensor, or a stuck-open PCV valve',
  ],
  checks: [
    'Listen and look for a hiss or cracked rubber around the intake tube and vacuum hoses; a smoke test finds hidden leaks.',
    'Compare fuel trims at idle and at ~2500 rpm: lean at idle that clears when revving = vacuum leak; lean that gets worse with airflow = fuel delivery or MAF.',
    'Check the air filter and clean the MAF sensor with MAF-sensor cleaner only (never touch the element).',
    'Measure fuel pressure against spec if the above is clean.',
  ],
});

const rich = (bank: string): DtcKnowledge => ({
  system: 'Fuel / air metering',
  severity: 'soon',
  drive: 'with-care',
  meaning: `The engine is running rich on ${bank}: too much fuel for the air. You may notice a fuel smell, black smoke, poor economy or a rough idle.`,
  causes: [
    'Leaking or stuck-open injector',
    'Faulty or contaminated MAF sensor reading too low',
    'Too-high fuel pressure (faulty regulator, restricted return line)',
    'Clogged air filter',
    'Faulty coolant temperature sensor (tells the ECU the engine is colder than it is)',
  ],
  checks: [
    'Check the air filter and intake path for restrictions.',
    'Look for fuel smell at the exhaust and wet plugs (rich fouling).',
    'Check the coolant temperature reading against reality (cold start should read ambient).',
    'Test fuel pressure and look for a leaking injector or regulator.',
  ],
});

const cylinderMisfire = (n: string): DtcKnowledge => ({
  system: 'Ignition / misfire',
  severity: 'urgent',
  drive: 'with-care',
  meaning: `Cylinder ${n} is not burning its fuel properly. You may feel shaking, loss of power or a rough idle. If it flashes the check-engine light, it is damaging the catalytic converter.`,
  causes: [
    `Worn or fouled spark plug in cylinder ${n}`,
    `Failing ignition coil or coil connector on cylinder ${n}`,
    `Clogged or failing injector on cylinder ${n}`,
    'Low compression (valve, ring or head-gasket problem): rarer, but check if swapping parts changes nothing',
  ],
  checks: MISFIRE_CHECKS,
});

const catalyst = (bank: string): DtcKnowledge => ({
  system: 'Emissions',
  severity: 'soon',
  drive: 'yes',
  meaning: `The catalytic converter on ${bank} is not cleaning the exhaust as well as it should. The car usually drives normally, but it will fail an emissions test and can get worse over time.`,
  causes: [
    'An unfixed misfire or rich/lean fault has damaged the catalyst (fix those codes first)',
    'Failing downstream oxygen sensor giving a false reading',
    'Exhaust leak near the sensors',
    'Worn-out catalytic converter (high mileage)',
  ],
  checks: [
    'Fix any misfire, fuel-trim or oxygen-sensor codes first, clear, and see whether this code returns.',
    'Check the exhaust for leaks before the downstream oxygen sensor.',
    'Only replace the converter once the above are ruled out.',
  ],
});

const evap = (what: string): DtcKnowledge => ({
  system: 'Evaporative emissions',
  severity: 'info',
  drive: 'yes',
  meaning: `Fuel-vapour system fault (${what}). It does not affect how the car drives, but it keeps the check-engine light on and fails an emissions test.`,
  causes: [
    'Fuel cap loose, cracked or missing seal (most common)',
    'Cracked vapour hose or filler neck',
    'Faulty purge or vent valve',
    'Leaking charcoal canister',
  ],
  checks: [
    'Tighten or replace the fuel cap, clear the code and drive a few days.',
    'If it returns, inspect the vapour hoses and the purge/vent valve.',
  ],
});

const o2 = (what: string, heater = false): DtcKnowledge => ({
  system: 'Oxygen sensors',
  severity: 'soon',
  drive: 'yes',
  meaning: `Oxygen sensor problem (${what}). The ECU can no longer trim fuel accurately, so economy and emissions suffer.`,
  causes: heater
    ? ['Blown heater fuse or wiring fault', 'Failed sensor heater element', 'Corroded connector']
    : ['Aged or contaminated sensor', 'Wiring or connector damage near the exhaust', 'Exhaust leak upstream skewing the reading'],
  checks: [
    'Inspect the sensor wiring and connector for heat damage or corrosion.',
    'Check for exhaust leaks near the sensor.',
    'Compare the live sensor voltage/trim with a good-known value before replacing it.',
  ],
});

const KNOWN: Record<string, DtcKnowledge> = {
  P0300: {
    system: 'Ignition / misfire',
    severity: 'urgent',
    drive: 'with-care',
    meaning: 'Random misfires across several cylinders. You may feel shaking, hesitation or loss of power. A flashing check-engine light means active damage to the catalytic converter.',
    causes: [
      'Worn spark plugs or weak coils (check all cylinders)',
      'Vacuum or intake air leak',
      'Low fuel pressure, or a dirty/failing fuel pump or filter',
      'Bad fuel, or water in the fuel',
      'Valve timing or compression problem (less common)',
    ],
    checks: MISFIRE_CHECKS,
  },
  P0171: lean('bank 1'),
  P0174: lean('bank 2'),
  P0172: rich('bank 1'),
  P0175: rich('bank 2'),
  P0420: catalyst('bank 1'),
  P0430: catalyst('bank 2'),
  P0100: {
    system: 'Air flow',
    severity: 'soon',
    drive: 'with-care',
    meaning: 'The mass air flow (MAF) sensor circuit is faulty. The engine may idle badly, hesitate or run in a limp, fixed-fuel mode.',
    causes: ['Faulty MAF sensor', 'Damaged wiring or connector', 'Air leak around the sensor', 'Blown fuse or relay feeding the sensor'],
    checks: ['Check the connector and wiring for damage.', 'Clean the MAF element with MAF-cleaner spray only.', 'Compare the live MAF reading at idle with the expected value for the engine size.'],
  },
  P0101: {
    system: 'Air flow',
    severity: 'soon',
    drive: 'with-care',
    meaning: 'The air-flow sensor reading does not match what the engine is doing.',
    causes: ['Dirty MAF sensor', 'Air leak between the MAF and the engine', 'Clogged air filter or restricted intake', 'Exhaust restriction'],
    checks: ['Inspect the air filter and intake tube.', 'Clean the MAF sensor with MAF-cleaner spray.', 'Look for cracked boots after the sensor.'],
  },
  P0113: {
    system: 'Intake air temperature',
    severity: 'info',
    drive: 'yes',
    meaning: 'The intake-air temperature sensor reads far too hot (usually an open circuit). Fuel mixture and economy can be slightly off.',
    causes: ['Unplugged or damaged sensor connector', 'Failed sensor', 'Wiring break'],
    checks: ['Check the connector first.', 'Compare the live reading with the outside temperature on a cold engine.'],
  },
  P0117: {
    system: 'Coolant temperature',
    severity: 'soon',
    drive: 'with-care',
    meaning: 'The coolant temperature sensor reads too low. The engine may run rich, use more fuel and the fans may run constantly.',
    causes: ['Failed coolant temperature sensor', 'Shorted wiring or connector'],
    checks: ['Compare the live coolant reading with an infrared thermometer on the thermostat housing.', 'Inspect the connector.'],
  },
  P0118: {
    system: 'Coolant temperature',
    severity: 'soon',
    drive: 'with-care',
    meaning: 'The coolant temperature sensor reads too high, or the circuit is open. The engine may start badly or run rich, and the cooling fans may behave oddly.',
    causes: ['Failed coolant temperature sensor', 'Open circuit or corroded connector'],
    checks: ['Check the live coolant reading when the engine is cold: it should be near ambient.', 'Inspect the connector and wiring.'],
  },
  P0128: {
    system: 'Cooling system',
    severity: 'info',
    drive: 'yes',
    meaning: 'The engine is not reaching normal operating temperature fast enough. Economy and heater output suffer.',
    causes: ['Thermostat stuck open', 'Faulty coolant temperature sensor', 'Low coolant level'],
    checks: ['Check the coolant level.', 'Watch the live coolant temperature: it should rise to about 80-95 °C within 10-15 minutes of driving.'],
  },
  P0131: o2('bank 1 sensor 1, low voltage'),
  P0132: o2('bank 1 sensor 1, high voltage'),
  P0133: o2('bank 1 sensor 1, slow response'),
  P0134: o2('bank 1 sensor 1, no activity'),
  P0135: o2('bank 1 sensor 1 heater circuit', true),
  P0141: o2('bank 1 sensor 2 heater circuit', true),
  P0335: {
    system: 'Engine position',
    severity: 'urgent',
    drive: 'no',
    meaning: 'No reliable signal from the crankshaft position sensor. The engine may stall, refuse to start or cut out while driving.',
    causes: ['Failed crankshaft position sensor', 'Damaged wiring or connector', 'Damaged reluctor ring / timing marks'],
    checks: ['Inspect the sensor connector and wiring.', 'Check the sensor air gap and tip for metal debris.', 'Do not rely on the car until this is fixed: it can stall in traffic.'],
  },
  P0340: {
    system: 'Engine position',
    severity: 'soon',
    drive: 'with-care',
    meaning: 'No reliable signal from the camshaft position sensor. Hard starting, rough running or limp mode are common.',
    causes: ['Failed camshaft position sensor', 'Wiring or connector fault', 'Timing chain/belt stretched or jumped a tooth'],
    checks: ['Inspect the connector and wiring.', 'Check engine oil level and condition.', 'If the car ran well before, replace the sensor; if it runs poorly, check cam timing.'],
  },
  P0011: {
    system: 'Variable valve timing',
    severity: 'soon',
    drive: 'with-care',
    meaning: 'Intake camshaft timing is over-advanced (bank 1): the variable valve timing is not following what the ECU asks.',
    causes: ['Low, dirty or wrong-grade engine oil', 'Sticking VVT oil control valve', 'Worn VVT actuator / cam gear', 'Stretched timing chain'],
    checks: ['Check the oil level and condition; change oil if overdue.', 'Inspect or clean the VVT oil control valve and its screen.'],
  },
  P0012: {
    system: 'Variable valve timing',
    severity: 'soon',
    drive: 'with-care',
    meaning: 'Intake camshaft timing is over-retarded (bank 1): the variable valve timing is not following what the ECU asks.',
    causes: ['Low, dirty or wrong-grade engine oil', 'Sticking VVT oil control valve', 'Worn VVT actuator / cam gear', 'Stretched timing chain'],
    checks: ['Check the oil level and condition; change oil if overdue.', 'Inspect or clean the VVT oil control valve and its screen.'],
  },
  P1349: {
    system: 'Variable valve timing (Toyota/Lexus)',
    severity: 'soon',
    drive: 'with-care',
    meaning:
      'The engine computer says the variable valve timing (VVT-i) on bank 1 is not behaving as commanded. You may notice rough idle, poor economy or hesitation, and it often sets under acceleration. On Toyota/Lexus it usually also lights the VSC/TRAC lights through C1201.',
    causes: [
      'Dirty or old engine oil (the VVT system uses oil as its hydraulic fluid) or a low oil level',
      'Blocked or sticking VVT oil control valve (OCV) or its filter screen',
      'Faulty OCV circuit (connector, wiring)',
      'Worn VVT controller / cam actuator',
      'Valve timing off (after a timing belt/chain job) or, rarely, the engine computer',
    ],
    checks: [
      'Check the oil level now; if the oil is dark or overdue, change it with the correct grade and filter.',
      'Remove the bank-1 oil control valve and its filter screen; clean it and check it moves freely, and check its connector.',
      'Read the freeze frame: a fault recorded at higher rpm/load fits a sticking valve.',
      'Clear the code once, drive normally and re-scan. If it returns quickly, move on to the OCV circuit and the VVT controller.',
      'The same code on a V6/V8 has a matching code for the other bank (P1354).',
    ],
  },
  P1354: {
    system: 'Variable valve timing (Toyota/Lexus)',
    severity: 'soon',
    drive: 'with-care',
    meaning: 'The same as P1349 but on bank 2: the variable valve timing is not behaving as commanded.',
    causes: ['Dirty or low engine oil', 'Blocked or sticking VVT oil control valve (bank 2)', 'Faulty OCV circuit', 'Worn VVT controller'],
    checks: ['Check oil level and condition.', 'Clean and test the bank-2 oil control valve and check its connector.'],
  },
  C1201: {
    system: 'Chassis / stability control (Toyota/Lexus)',
    severity: 'info',
    drive: 'with-care',
    meaning:
      'This is not a brake problem. The stability-control computer has switched VSC and traction control off because the ENGINE computer has its own fault. Brakes and ABS normally work; the stability aids do not.',
    causes: ['Whatever engine trouble code is also stored in the engine computer'],
    checks: ['Fix the engine code(s) shown with it; C1201 normally clears by itself once the engine fault is gone.', 'Drive more gently and allow extra distance: VSC and traction control are off.'],
    companion: true,
  },
  P0505: {
    system: 'Idle control',
    severity: 'info',
    drive: 'yes',
    meaning: 'The idle speed is not being controlled properly. Idle may be too high, too low or hunting.',
    causes: ['Dirty throttle body or idle valve', 'Vacuum leak', 'Faulty idle air control / throttle body'],
    checks: ['Clean the throttle body and idle passages.', 'Check for vacuum leaks.'],
  },
  P0562: {
    system: 'Electrical',
    severity: 'soon',
    drive: 'with-care',
    meaning: 'System voltage is low. The battery may not be charging properly, which can cause other random fault codes.',
    causes: ['Weak or sulphated battery', 'Failing alternator or loose/slipping belt', 'Corroded battery terminals or poor earth'],
    checks: ['Measure battery voltage at rest (about 12.4-12.8 V) and with the engine running (about 13.5-14.7 V).', 'Clean and tighten the terminals and earth strap.'],
  },
  P0700: {
    system: 'Transmission',
    severity: 'soon',
    drive: 'with-care',
    meaning: 'The transmission computer has stored a fault and asked for the check-engine light. The real fault is in the transmission codes.',
    causes: ['A fault stored in the transmission control module'],
    checks: ['Read the transmission-specific codes with a tool that supports the gearbox module; a generic scan will not show them.'],
    companion: true,
  },
};

const U_FAMILY: DtcKnowledge = {
  system: 'Network communication',
  severity: 'soon',
  drive: 'with-care',
  meaning: 'Two control modules cannot talk to each other on the car network. Several unrelated lights at once is typical.',
  causes: ['Low battery voltage or a bad earth', 'Damaged network (CAN) wiring or connector', 'A failed control module'],
  checks: ['Check battery voltage and the main earth points first: low voltage causes many network codes.', 'Inspect the connector at the named module.'],
};

function family(code: string): DtcKnowledge {
  const letter = code[0];
  const digit = code[1];
  const num = parseInt(code.slice(2), 16);
  if (letter === 'U') return U_FAMILY;
  if (letter === 'C') {
    return {
      system: 'Chassis (ABS / stability / suspension)',
      severity: 'soon',
      drive: 'with-care',
      meaning: 'A chassis system (ABS, stability control, steering or suspension) has a fault. Normal braking usually still works but the safety aids may be off.',
      causes: ['Wheel-speed sensor or its wiring', 'Brake or steering sensor', 'Related engine or network fault'],
      checks: ['Read the ABS/chassis module with a tool that supports it; generic OBD only sees this code.', 'Check the wheel-speed sensor connectors and tone rings.'],
    };
  }
  if (letter === 'B') {
    return {
      system: 'Body (airbag / comfort)',
      severity: 'soon',
      drive: 'yes',
      meaning: 'A body-electronics system has a fault (airbags, locks, climate or similar).',
      causes: ['Sensor or switch fault', 'Wiring or connector fault'],
      checks: ['If it is an airbag (SRS) code, have it checked promptly: the airbags may not deploy.', 'Use a tool that reads the body module for details.'],
    };
  }
  // P-codes by range
  const manufacturerSpecific = digit === '1' || digit === '3';
  const base: DtcKnowledge = {
    system: 'Powertrain',
    severity: 'soon',
    drive: 'with-care',
    meaning: 'The engine or transmission computer has stored a fault.',
    causes: ['A faulty sensor, actuator or wiring in the system named by the description'],
    checks: ['Search the exact code with your car make and model for the known causes.', 'Inspect the connector and wiring of the named part before replacing it.'],
  };
  if (digit === '0' || digit === '2') {
    if (num >= 0x100 && num < 0x200) return { ...base, system: 'Fuel / air metering', meaning: 'A sensor or system that measures air or fuel (air flow, pressure, temperature, throttle, oxygen sensor) is out of range.', checks: ['Check the connector and wiring of the named sensor.', 'Compare the live reading of that sensor with what it should be.'] };
    if (num >= 0x200 && num < 0x300) return { ...base, system: 'Fuel injector circuit', meaning: 'A fuel injector or its circuit is not working properly. Expect misfire, rough running or poor economy.', causes: ['Failed injector or connector', 'Wiring fault', 'ECU driver fault (rare)'], checks: ['Check the injector connector and resistance against spec.', 'Listen for the injector click with a stethoscope.'] };
    if (num >= 0x300 && num < 0x400) return { ...base, severity: 'urgent', system: 'Ignition / misfire', meaning: 'An ignition or misfire fault. Do not keep driving hard with a flashing light.', causes: ['Spark plug or coil', 'Fuel or air problem', 'Mechanical fault'], checks: MISFIRE_CHECKS };
    if (num >= 0x400 && num < 0x500) return { ...base, severity: 'info', drive: 'yes', system: 'Emissions control', meaning: 'An emissions-control system (EVAP, EGR, secondary air or catalyst) has a fault. The car usually drives normally.', causes: ['Loose fuel cap or leaking vapour hose', 'Sticking purge/EGR valve', 'Failing sensor'], checks: ['Start with the fuel cap, then the hoses and valve named in the description.'] };
    if (num >= 0x500 && num < 0x600) return { ...base, severity: 'info', system: 'Idle / speed control', meaning: 'A vehicle-speed, idle or auxiliary-input system fault.', causes: ['Speed sensor or wiring', 'Idle control / throttle body dirt', 'Battery or charging issue'], checks: ['Check the sensor connector and battery voltage first.'] };
    if (num >= 0x600 && num < 0x700) return { ...base, system: 'Engine computer / outputs', meaning: 'The engine computer or one of its outputs reports an internal or circuit fault.', causes: ['Low battery voltage or a bad earth', 'Wiring fault', 'Failed computer (rare)'], checks: ['Check battery voltage and earth connections first, clear and re-scan.'] };
    if (num >= 0x700 && num < 0xa00) return { ...base, system: 'Transmission', meaning: 'A transmission fault is stored. Shifting may be harsh, late or stuck in limp mode.', causes: ['Low or burnt fluid', 'Faulty solenoid or sensor', 'Wiring fault'], checks: ['Check the transmission fluid level and condition.', 'Use a tool that reads the transmission module for specifics.'] };
  }
  if (manufacturerSpecific) {
    return { ...base, meaning: `A manufacturer-specific engine code (${code}). It is defined by the car maker, so it is looked up by make and model.` };
  }
  return base;
}

const cylinderMatch = /^P030([1-9])$/;

/** Always returns something useful, even for codes we have no entry for. */
export function knowledgeFor(code: string): DtcKnowledge {
  const upper = code.toUpperCase();
  if (KNOWN[upper]) return KNOWN[upper];
  const cyl = cylinderMatch.exec(upper);
  if (cyl) return cylinderMisfire(cyl[1]);
  if (/^P01(3[6-9]|4[0-9]|5[0-9]|6[0-7])$/.test(upper)) return o2('oxygen sensor circuit');
  if (/^P04(4[0-9]|5[0-9])$/.test(upper)) return evap('see description');
  return family(upper);
}
