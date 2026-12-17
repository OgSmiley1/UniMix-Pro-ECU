import {
  EngineProfile,
  SwitchEvaluation,
  TuneHardware,
  TunePlan,
  TunePlanResult,
  TuneSwitchDef,
} from '@unimix/shared-types';

const ALL: TuneHardware[] = ['standalone', 'piggyback', 'reflash'];

/**
 * The switch board. Each switch says what it does, what it risks and which hardware can
 * actually apply it. Deliberately NOT included: anything that disables emissions
 * monitoring, hides trouble codes or defeats catalytic-converter checks.
 */
export const TUNE_SWITCHES: TuneSwitchDef[] = [
  {
    id: 'fuelWotPct',
    label: 'More fuel at full throttle',
    group: 'Fuel',
    kind: 'number',
    unit: '%',
    min: -2,
    max: 8,
    step: 0.5,
    defaultValue: 0,
    description: 'Adds (or removes) fuel only at wide-open throttle. A little richer is the safe direction on a naturally aspirated engine; it protects against knock and heat.',
    risks: ['Too rich: lost power, fouled plugs, higher fuel use', 'Leaner than stock: detonation risk at full load'],
    appliesWith: ALL,
  },
  {
    id: 'fuelCruisePct',
    label: 'Cruise fuel trim offset',
    group: 'Fuel',
    kind: 'number',
    unit: '%',
    min: -3,
    max: 3,
    step: 0.5,
    defaultValue: 0,
    description: 'Shifts fuel at light load. The stock computer corrects this itself with the oxygen sensors, so only use it to fix a known metering error (e.g. after an intake change).',
    risks: ['Fights the closed-loop correction; fuel trims will show it'],
    appliesWith: ALL,
  },
  {
    id: 'mafRescalePct',
    label: 'Air-flow sensor rescale (for an aftermarket intake)',
    group: 'Air & throttle',
    kind: 'number',
    unit: '%',
    min: -10,
    max: 10,
    step: 1,
    defaultValue: 0,
    description: 'Corrects the air-flow reading after changing the intake tube diameter. This is how "more air" is handled on a naturally aspirated engine: the engine only gains if the computer measures the extra air correctly.',
    risks: ['A wrong scale makes the engine lean or rich everywhere; verify with fuel trims on a drive log'],
    appliesWith: ALL,
  },
  {
    id: 'throttleMap',
    label: 'Throttle response',
    group: 'Air & throttle',
    kind: 'number',
    min: 0,
    max: 3,
    step: 1,
    defaultValue: 0,
    description: '0 = stock, 1 = sport, 2 = sport+, 3 = race. Changes how far the electronic throttle opens for a given pedal position. It feels faster; peak power does not change.',
    risks: ['Jerky in traffic at higher settings', 'Less control on wet or sandy roads'],
    appliesWith: ALL,
  },
  {
    id: 'boostPsi',
    label: 'Boost target',
    group: 'Air & throttle',
    kind: 'number',
    unit: 'psi',
    min: 0,
    max: 25,
    step: 0.5,
    defaultValue: 0,
    description: 'Turbo or supercharger pressure target.',
    risks: ['Needs fuel system, knock control and intercooling to match'],
    appliesWith: ['standalone', 'piggyback', 'reflash'],
    boostedOnly: true,
  },
  {
    id: 'timingWotDeg',
    label: 'Ignition advance at full throttle',
    group: 'Ignition',
    kind: 'number',
    unit: '°',
    min: -4,
    max: 3,
    step: 0.5,
    defaultValue: 0,
    description: 'Adds or removes spark advance at full load. More advance can add a little power on higher-octane fuel; the knock sensors must be working.',
    risks: ['Detonation (knock) can crack pistons', 'Needs the fuel octane the tune was made for'],
    appliesWith: ALL,
  },
  {
    id: 'revLimitRpm',
    label: 'Rev limiter',
    group: 'Limits',
    kind: 'number',
    unit: 'rpm',
    min: 5000,
    max: 7500,
    step: 100,
    defaultValue: 0,
    description: 'Where the engine cuts fuel or spark at high rpm. 0 means stock.',
    risks: ['Above the factory redline: valve-train and bearing wear, no power gain on a stock cam'],
    appliesWith: ['standalone', 'reflash'],
  },
  {
    id: 'popsAndBangs',
    label: 'Pops & bangs (overrun backfire)',
    group: 'Sound',
    kind: 'toggle',
    defaultValue: false,
    description:
      'When you lift off the throttle, the computer keeps injecting a little fuel and retards the spark so the fuel burns in the exhaust and pops. It is a sound effect only; it adds no power.',
    risks: [
      'Burns out catalytic converters within weeks',
      'Very high exhaust temperatures: can damage exhaust valves, oxygen sensors and the exhaust itself',
      'Fire risk near anything under the car',
      'Noise and modification rules on public roads: fines and inspection failure',
    ],
    appliesWith: ['standalone', 'reflash'],
    needsAcknowledge: true,
  },
  {
    id: 'popsIntensity',
    label: 'Pops intensity',
    group: 'Sound',
    kind: 'number',
    min: 1,
    max: 3,
    step: 1,
    defaultValue: 1,
    description: '1 = soft burble, 2 = crackle, 3 = loud bangs. Higher means more fuel and later spark on overrun: more heat in the exhaust.',
    risks: ['Every step up adds exhaust heat'],
    appliesWith: ['standalone', 'reflash'],
  },
  {
    id: 'launchControlRpm',
    label: 'Launch control',
    group: 'Launch',
    kind: 'number',
    unit: 'rpm',
    min: 0,
    max: 5000,
    step: 100,
    defaultValue: 0,
    description: 'Holds the engine at a set rpm while stationary with full throttle for repeatable starts. 0 = off.',
    risks: ['Hard on the transmission and drivetrain, especially automatics'],
    appliesWith: ['standalone'],
    needsAcknowledge: true,
  },
  {
    id: 'fanOnTempC',
    label: 'Cooling fan switch-on temperature',
    group: 'Cooling & idle',
    kind: 'number',
    unit: '°C',
    min: 85,
    max: 100,
    step: 1,
    defaultValue: 0,
    description: 'Start the cooling fans earlier so the engine runs a bit cooler in summer traffic. 0 = stock.',
    risks: ['Slightly more electrical load; the engine may take longer to reach temperature'],
    appliesWith: ['standalone', 'reflash'],
  },
  {
    id: 'idleRpm',
    label: 'Idle speed',
    group: 'Cooling & idle',
    kind: 'number',
    unit: 'rpm',
    min: 600,
    max: 1000,
    step: 25,
    defaultValue: 0,
    description: 'Target idle speed. A little higher can smooth an engine with a lumpy cam or heavy AC load. 0 = stock.',
    risks: ['Higher fuel use at idle; harder engagement on automatics'],
    appliesWith: ALL,
  },
];

const HW_NAME: Record<TuneHardware, string> = {
  standalone: 'a standalone engine computer (e.g. Haltech)',
  piggyback: 'a piggyback (e.g. Unichip)',
  reflash: 'a reflash tool that supports this engine computer',
};

/** Plain explanation of pops/backfire for the in-app guide. */
export const POPS_GUIDE: string[] = [
  'What it is: on overrun (foot off the throttle) the computer injects a small amount of fuel and retards the spark a lot, so combustion finishes in the exhaust. That flame and pressure is the pop.',
  'What it needs: an engine computer whose overrun fuel-cut and ignition can be edited (standalone or a supported reflash), and an exhaust without catalytic converters, or the converters will overheat.',
  'What it costs: catalytic converters, oxygen sensors and exhaust valves run much hotter; exhaust parts wear faster; there is a fire risk.',
  'Where it is allowed: closed tracks. On public roads it breaks noise and modification rules and fails inspection.',
  'Milder alternative: a valved exhaust or a sport exhaust gives a deeper sound and some natural burble without adding fuel.',
];

/** Check a tune plan honestly against the profile and the hardware on the car. */
export function evaluateTunePlan(plan: TunePlan, profile?: EngineProfile): TunePlanResult {
  const evaluations: SwitchEvaluation[] = [];
  const hw = plan.setup.hardware;
  for (const def of TUNE_SWITCHES) {
    const value = plan.values[def.id] ?? def.defaultValue;
    const warnings: string[] = [];
    const push = (status: SwitchEvaluation['status'], reason: string): void => {
      evaluations.push({ id: def.id, value, status, reason, warnings });
    };
    if (value === def.defaultValue) {
      push('stock', 'Stock / off.');
      continue;
    }
    if (def.id === 'popsIntensity' && plan.values.popsAndBangs !== true) {
      push('stock', 'Only used when pops & bangs is on.');
      continue;
    }
    if (typeof value === 'number' && def.kind === 'number' && value !== 0 && ((def.min !== undefined && value < def.min) || (def.max !== undefined && value > def.max))) {
      push('blocked', `Outside the allowed range ${def.min}-${def.max}${def.unit ?? ''}.`);
      continue;
    }
    if (def.boostedOnly && profile && profile.aspiration === 'na') {
      push('blocked', `${profile.engine} is naturally aspirated: there is no turbo or supercharger to control.`);
      continue;
    }
    if (def.needsAcknowledge && !plan.acknowledged.includes(def.id)) {
      push('blocked', 'Read the risks and tick "I understand" first.');
      continue;
    }
    // Per-switch safety rules
    if (def.id === 'popsAndBangs' || def.id === 'popsIntensity') {
      if (plan.setup.catalyticConverters) {
        push('blocked', 'Catalytic converters are fitted: pops would overheat and destroy them.');
        continue;
      }
      if (!plan.setup.trackOnly) {
        push('blocked', 'Road use: pops break noise rules and are a fire risk. Mark the car as track-only to plan it.');
        continue;
      }
      warnings.push(...def.risks.slice(0, 3));
    }
    if (def.id === 'fuelWotPct' && typeof value === 'number' && value < 0) {
      warnings.push('Leaner than stock at full load. Confirm with a wideband sensor and a knock check before keeping it.');
    }
    if (def.id === 'timingWotDeg' && typeof value === 'number' && value > 0) {
      if (profile && plan.setup.fuelOctane < profile.fuel.recommendedOctane) {
        push('blocked', `More advance needs at least ${profile.fuel.recommendedOctane} octane; the plan says ${plan.setup.fuelOctane}.`);
        continue;
      }
      warnings.push('Verify no knock on a drive log after applying.');
    }
    if (def.id === 'revLimitRpm' && typeof value === 'number' && profile) {
      if (value > profile.redlineRpm + 300) {
        push('blocked', `More than 300 rpm above the profile redline (${profile.redlineRpm} rpm).`);
        continue;
      }
      if (value > profile.redlineRpm) warnings.push(`Above the profile redline of ${profile.redlineRpm} rpm.`);
    }
    if (def.id === 'mafRescalePct') warnings.push('Check fuel trims on both banks after the change: they should stay within about ±5%.');
    // Hardware reality
    if (hw === 'none') {
      push(
        'needs-hardware',
        `The stock engine computer cannot be changed over OBD-II. This needs ${def.appliesWith.map((h) => HW_NAME[h]).join(' or ')}.`,
      );
      continue;
    }
    if (!def.appliesWith.includes(hw)) {
      push('needs-hardware', `${HW_NAME[hw]} cannot do this one; it needs ${def.appliesWith.map((h) => HW_NAME[h]).join(' or ')}.`);
      continue;
    }
    push('plan-ready', `Ready to apply in your ${hw} tuning software. UniMix records and checks it but does not write to that hardware yet.`);
  }
  const blocked = evaluations.filter((e) => e.status === 'blocked').length;
  const ready = evaluations.filter((e) => e.status === 'plan-ready').length;
  const needs = evaluations.filter((e) => e.status === 'needs-hardware').length;
  const summary =
    hw === 'none'
      ? `Plan only: ${needs} change(s) need tuning hardware because the stock computer is read-only over OBD-II.${blocked ? ` ${blocked} blocked for safety.` : ''}`
      : `${ready} change(s) ready to apply with your ${hw}, ${needs} need other hardware, ${blocked} blocked for safety.`;
  return { ok: blocked === 0, evaluations, summary };
}

/** A sheet to hand to a tuner (or follow in the tuning software). */
export function formatTuneSheet(plan: TunePlan, result: TunePlanResult, profile?: EngineProfile): string {
  const lines = ['UNIMIX TUNE PLAN', profile ? `${profile.make} ${profile.model} — ${profile.engine}` : 'Engine profile: not selected', ''];
  lines.push(`Hardware: ${plan.setup.hardware}. Fuel: ${plan.setup.fuelOctane} octane. Catalytic converters: ${plan.setup.catalyticConverters ? 'fitted' : 'removed'}. Use: ${plan.setup.trackOnly ? 'track only' : 'road'}.`);
  lines.push(result.summary, '');
  for (const e of result.evaluations.filter((x) => x.status !== 'stock')) {
    const def = TUNE_SWITCHES.find((d) => d.id === e.id);
    lines.push(`- ${def?.label ?? e.id}: ${String(e.value)}${def?.unit ?? ''}  [${e.status}]`);
    lines.push(`    ${e.reason}`);
    e.warnings.forEach((w) => lines.push(`    ! ${w}`));
  }
  lines.push('', 'After applying: record a drive log and re-scan. Check fuel trims on both banks, knock and coolant temperature.');
  return lines.join('\n');
}
