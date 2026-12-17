import {
  EngineProfile,
  Range,
  TuneParameters,
  ValidationIssue,
  ValidationResult,
} from '@unimix/shared-types';

/** Lean mixtures above this under boost are refused no matter what the profile says. */
const HARD_MAX_BOOST_AFR = 12.8;
const TIMING_TOLERANCE_DEG = 1;

const within = (value: number, r: Range): boolean => value >= r.min && value <= r.max;

/**
 * Check a proposed tune against an engine profile. Errors block the write; warnings are
 * shown to the user but do not block.
 */
export function validateTune(params: TuneParameters, profile: EngineProfile): ValidationResult {
  const issues: ValidationIssue[] = [];
  const error = (rule: string, message: string): number => issues.push({ severity: 'error', rule, message });
  const warn = (rule: string, message: string): number => issues.push({ severity: 'warning', rule, message });

  const boost = params.boostTargetPsi ?? 0;
  const isBoosted = profile.aspiration !== 'na';

  // --- AFR targets ---
  if (!within(params.afrTargets.idle, profile.afr.idle)) {
    error('afr-idle', `Idle AFR ${params.afrTargets.idle} is outside ${profile.afr.idle.min}-${profile.afr.idle.max}.`);
  }
  if (!within(params.afrTargets.cruise, profile.afr.cruise)) {
    error('afr-cruise', `Cruise AFR ${params.afrTargets.cruise} is outside ${profile.afr.cruise.min}-${profile.afr.cruise.max}.`);
  }
  if (params.afrTargets.wotNa !== undefined && profile.afr.wotNa && !within(params.afrTargets.wotNa, profile.afr.wotNa)) {
    error('afr-wot-na', `WOT AFR ${params.afrTargets.wotNa} is outside ${profile.afr.wotNa.min}-${profile.afr.wotNa.max}.`);
  }
  if (boost > 0) {
    const wotBoost = params.afrTargets.wotBoost;
    if (wotBoost === undefined) {
      error('afr-wot-boost-missing', 'A boosted tune must define a WOT boost AFR target.');
    } else {
      if (wotBoost > HARD_MAX_BOOST_AFR) {
        error('no-lean-under-boost', `AFR ${wotBoost} under boost is too lean (hard limit ${HARD_MAX_BOOST_AFR}).`);
      }
      if (profile.afr.wotBoost && !within(wotBoost, profile.afr.wotBoost)) {
        error('afr-wot-boost', `WOT boost AFR ${wotBoost} is outside ${profile.afr.wotBoost.min}-${profile.afr.wotBoost.max}.`);
      }
    }
  }

  // --- Boost ---
  if (boost > 0 && (!isBoosted || !profile.boostPsi)) {
    error('boost-on-na', 'This engine profile is naturally aspirated; a boost target is not allowed.');
  } else if (boost > 0 && profile.boostPsi) {
    const limits = profile.boostPsi;
    if (boost > limits.absoluteMax) {
      error('boost-absolute-max', `Boost ${boost} psi exceeds the absolute maximum of ${limits.absoluteMax} psi.`);
    } else if (boost > limits.aftermarket.max) {
      error('boost-aftermarket-max', `Boost ${boost} psi exceeds the aftermarket limit of ${limits.aftermarket.max} psi.`);
    } else if (boost > limits.stockSafe.max) {
      if (!params.knockFeedbackAvailable) {
        error('boost-needs-knock', `Boost above ${limits.stockSafe.max} psi requires working knock feedback.`);
      } else {
        warn('boost-above-stock', `Boost ${boost} psi is above stock-safe (${limits.stockSafe.max} psi); verify supporting mods and fuel system.`);
      }
    }
  }

  // --- Timing ---
  const t = params.timingDeg;
  if (t.idle > profile.timingDeg.idle + TIMING_TOLERANCE_DEG) {
    error('timing-idle', `Idle timing ${t.idle}° exceeds ${profile.timingDeg.idle}° (+${TIMING_TOLERANCE_DEG}°).`);
  }
  if (t.cruise > profile.timingDeg.cruise + TIMING_TOLERANCE_DEG) {
    error('timing-cruise', `Cruise timing ${t.cruise}° exceeds ${profile.timingDeg.cruise}° (+${TIMING_TOLERANCE_DEG}°).`);
  }
  const stockMax = profile.boostPsi?.stockSafe.max ?? 0;
  const pull = (profile.timingDeg.retardPerPsi ?? 0) * Math.max(0, boost - stockMax);
  const allowedWot = profile.timingDeg.wot - pull;
  if (t.wot > allowedWot + TIMING_TOLERANCE_DEG) {
    error('timing-wot', `WOT timing ${t.wot}° exceeds ${allowedWot.toFixed(1)}° allowed at ${boost} psi.`);
  }
  const worst = Math.max(t.idle, t.cruise, t.wot);
  if (worst > profile.timingDeg.maxTotal) {
    error('timing-max-total', `Timing ${worst}° exceeds the engine's total limit of ${profile.timingDeg.maxTotal}°.`);
  }

  // --- Fuel ---
  if (params.octane < profile.fuel.minOctane) {
    error('octane-min', `Fuel octane ${params.octane} is below the minimum ${profile.fuel.minOctane}.`);
  } else if (params.octane < profile.fuel.recommendedOctane && boost > stockMax) {
    warn('octane-recommended', `Octane ${params.octane} is below the recommended ${profile.fuel.recommendedOctane} for this boost level.`);
  }

  return { ok: !issues.some((i) => i.severity === 'error'), issues };
}

/** Human readable diff used by the simulate endpoint. */
export function describeChanges(current: TuneParameters, next: TuneParameters): string[] {
  const out: string[] = [];
  const cmp = (label: string, a: number | undefined, b: number | undefined): void => {
    if (a !== b) out.push(`${label}: ${a ?? '—'} → ${b ?? '—'}`);
  };
  cmp('AFR idle', current.afrTargets.idle, next.afrTargets.idle);
  cmp('AFR cruise', current.afrTargets.cruise, next.afrTargets.cruise);
  cmp('AFR WOT (NA)', current.afrTargets.wotNa, next.afrTargets.wotNa);
  cmp('AFR WOT (boost)', current.afrTargets.wotBoost, next.afrTargets.wotBoost);
  cmp('Boost target (psi)', current.boostTargetPsi, next.boostTargetPsi);
  cmp('Timing idle (°)', current.timingDeg.idle, next.timingDeg.idle);
  cmp('Timing cruise (°)', current.timingDeg.cruise, next.timingDeg.cruise);
  cmp('Timing WOT (°)', current.timingDeg.wot, next.timingDeg.wot);
  cmp('Octane', current.octane, next.octane);
  return out;
}
