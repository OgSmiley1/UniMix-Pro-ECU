import { Diagnosis, DtcEntry, Finding, FindingSeverity, ScanReport, TelemetrySample } from '@unimix/shared-types';
import { DriveAdvice, knowledgeFor } from './dtc-knowledge';

const RANK: Record<FindingSeverity, number> = { urgent: 0, soon: 1, info: 2, ok: 3 };
const DRIVE_RANK: Record<DriveAdvice | 'unknown', number> = { no: 0, 'with-care': 1, unknown: 2, yes: 3 };

const n1 = (v: number): string => (Math.round(v * 10) / 10).toString();
const pct = (v: number): string => `${v > 0 ? '+' : ''}${n1(v)}%`;

function codeFindings(report: ScanReport): { findings: Finding[]; drive: DriveAdvice | 'unknown'; rootCodes: string[] } {
  const findings: Finding[] = [];
  let drive: DriveAdvice | 'unknown' = 'yes';
  const all = new Map<string, { entry: DtcEntry; pending: boolean; source: string }>();
  const add = (list: DtcEntry[], pending: boolean, source: string): void => {
    for (const d of list) {
      const key = d.code.slice(0, 5);
      const prev = all.get(key);
      if (!prev || (prev.pending && !pending)) all.set(key, { entry: d, pending, source });
    }
  };
  add(report.storedDtcs, false, 'engine');
  add(report.pendingDtcs, true, 'engine');
  for (const ecu of report.ecus ?? []) {
    add(ecu.storedDtcs, false, ecu.name);
    add(ecu.pendingDtcs, true, ecu.name);
  }
  for (const m of report.modules ?? []) add(m.dtcs, false, `module ${m.address}`);

  const codes = Array.from(all.keys());
  const has = (re: RegExp): string[] => codes.filter((c) => re.test(c));
  const misfires = has(/^P030[0-9]$/);
  const rootCodes: string[] = [];

  for (const [code, { entry, pending, source }] of all) {
    const k = knowledgeFor(code);
    let severity: FindingSeverity = k.severity;
    if (pending && severity === 'urgent') severity = 'soon';
    else if (pending && severity === 'soon') severity = 'info';
    if (!k.companion) rootCodes.push(code);
    if (DRIVE_RANK[k.drive] < DRIVE_RANK[drive]) drive = k.drive;
    const notes: string[] = [];
    if (pending) notes.push('Pending: seen once, not yet confirmed. It becomes a stored code if it happens again on the next drive.');
    if (k.companion) {
      const others = codes.filter((c) => c !== code && !knowledgeFor(c).companion);
      notes.push(others.length ? `Side effect of ${others.join(', ')}: fix that first.` : 'Usually a side effect of an engine code that this scan could not see; read the engine computer with a Toyota-capable tool.');
    }
    findings.push({
      severity,
      title: `${code}: ${entry.description}`,
      detail: [k.meaning, ...notes].join(' '),
      evidence: [`Reported by: ${source}`, `System: ${k.system}`],
      causes: k.causes,
      actions: k.checks,
      codes: [code],
    });
  }

  // Patterns across codes
  const lean = has(/^P017[14]$/);
  if (lean.length === 2) {
    findings.push({
      severity: 'soon',
      title: 'Both engine banks are lean',
      detail: 'When both sides run lean at once, the cause is usually something they share rather than a part on one side.',
      causes: ['Air-flow (MAF) sensor reading low', 'Air leak before the intake splits (intake tube, throttle body, PCV, brake booster hose)', 'Low fuel pressure (pump, filter, regulator)'],
      actions: ['Clean the MAF sensor and inspect the intake tube first.', 'Then test fuel pressure.'],
      codes: lean,
    });
  }
  if (misfires.length > 0 && has(/^P04[23]0$/).length > 0) {
    findings.push({
      severity: 'urgent',
      title: 'Misfire plus catalytic-converter code',
      detail: 'The misfire is the likely cause of the catalyst code. Fix the misfire first; replacing the converter before that wastes money and the new one can be damaged too.',
      actions: ['Fix the misfire, clear, drive a few days, then re-scan for the catalyst code.'],
      codes: [...misfires, ...has(/^P04[23]0$/)],
    });
  }
  const cyl = misfires.filter((c) => c !== 'P0300');
  if (cyl.length === 1) {
    findings.push({
      severity: 'info',
      title: `Misfire is limited to one cylinder (${cyl[0].slice(-1)})`,
      detail: 'One cylinder points to a part on that cylinder (plug, coil, injector) rather than something shared like fuel pressure.',
      actions: ['Swap that cylinder\'s coil with a neighbour, clear codes, and see if the misfire moves.'],
      codes: cyl,
    });
  } else if (cyl.length > 1 || misfires.includes('P0300')) {
    findings.push({
      severity: 'info',
      title: 'Misfire on several cylinders',
      detail: 'Several cylinders at once usually means a shared cause: fuel pressure, vacuum leak, bad fuel or worn plugs across the board.',
      actions: ['Check for vacuum leaks and fuel pressure before replacing individual coils.'],
      codes: misfires,
    });
  }
  if (codes.filter((c) => c.startsWith('U')).length >= 2) {
    findings.push({
      severity: 'soon',
      title: 'Several network-communication codes',
      detail: 'Multiple "lost communication" codes usually come from low voltage or a bad earth, not from many broken modules.',
      actions: ['Test the battery and charging system and clean the main earth points first.'],
    });
  }
  return { findings, drive, rootCodes };
}

function trimFindings(live: TelemetrySample, label: string): Finding[] {
  const out: Finding[] = [];
  const banks: Array<[string, number | undefined, number | undefined]> = [
    ['bank 1', live.shortFuelTrimPct, live.longFuelTrimPct],
    ['bank 2', live.shortFuelTrimB2Pct, live.longFuelTrimB2Pct],
  ];
  const totals: Record<string, number> = {};
  for (const [bank, st, lt] of banks) {
    if (st === undefined && lt === undefined) continue;
    const total = (st ?? 0) + (lt ?? 0);
    totals[bank] = total;
    const ev = [`${label} ${bank}: short ${st === undefined ? '—' : pct(st)}, long ${lt === undefined ? '—' : pct(lt)}, total ${pct(total)}`];
    if (Math.abs(lt ?? 0) >= 10 || Math.abs(total) >= 20) {
      const leanSide = total > 0;
      out.push({
        severity: Math.abs(total) >= 25 ? 'soon' : 'info',
        title: `Fuel trim ${leanSide ? 'high (running lean)' : 'low (running rich)'} on ${bank}`,
        detail: leanSide
          ? `The computer is adding about ${n1(total)}% fuel on ${bank} to keep the mixture right. A trouble code usually sets near 25%. It means extra air is getting in or not enough fuel is arriving.`
          : `The computer is removing about ${n1(-total)}% fuel on ${bank}. Something is adding fuel or the air reading is too low.`,
        evidence: ev,
        causes: leanSide
          ? ['Vacuum or intake air leak', 'Dirty MAF sensor', 'Weak fuel pump or clogged filter', 'Clogged injectors']
          : ['Leaking injector', 'Too-high fuel pressure', 'Dirty MAF reading low', 'Clogged air filter'],
        actions: [
          'Log trims at idle and at a steady 2500 rpm: a problem that is worst at idle is usually a vacuum leak; worst at higher airflow is usually fuel delivery or the MAF.',
          'Compare both banks: only one bank off points to a leak or injector on that side.',
        ],
      });
    } else if (st !== undefined && Math.abs(st) >= 10 && Math.abs(lt ?? 0) < 5) {
      out.push({
        severity: 'info',
        title: `Short-term trim swinging on ${bank}`,
        detail: `Short-term trim was ${pct(st)} while long-term is near zero. On its own this is often a momentary correction (just after start, a fan or AC kicking in). Watch it on a drive log before reading anything into it.`,
        evidence: ev,
        actions: ['Record a drive log and look at whether the short-term trim stays above ±10% for long periods.'],
      });
    }
  }
  if (totals['bank 1'] !== undefined && totals['bank 2'] !== undefined && Math.abs(totals['bank 1'] - totals['bank 2']) >= 10) {
    const worse = totals['bank 1'] > totals['bank 2'] ? 'bank 1' : 'bank 2';
    out.push({
      severity: 'info',
      title: `Banks disagree by ${n1(Math.abs(totals['bank 1'] - totals['bank 2']))}%`,
      detail: `When one bank needs much more fuel than the other, the cause is on that side: an intake-manifold or injector-seal leak, an injector, or an exhaust leak before that bank's oxygen sensor (${worse}).`,
      evidence: [`bank 1 total ${pct(totals['bank 1'])}`, `bank 2 total ${pct(totals['bank 2'])}`],
      actions: [`Inspect the ${worse} side of the intake manifold and its vacuum lines first.`],
    });
  }
  return out;
}

function electricalFinding(report: ScanReport): Finding | undefined {
  const v = report.live.batteryV ?? report.batteryVoltage;
  if (v === undefined) return undefined;
  const running = (report.live.rpm ?? 0) > 400;
  const ev = [`${n1(v)} V ${running ? 'with the engine running' : 'with the engine off'}${report.live.batteryV === undefined ? ' (measured by the adapter at the OBD port)' : ''}`];
  if (running) {
    if (v < 13.2) {
      return {
        severity: 'soon',
        title: 'Charging voltage is low',
        detail: 'With the engine running, the alternator normally holds roughly 13.5-14.5 V. Lower than that means the battery is not being charged fully, which can cause weak starts and odd electrical faults.',
        evidence: ev,
        causes: ['Weak alternator or regulator', 'Loose or worn drive belt', 'Corroded battery terminals or earth strap', 'Heavy electrical load at idle (AC, fans, lights)'],
        actions: ['Measure at the battery with a multimeter at about 2000 rpm with AC and lights off.', 'If it stays below about 13.2 V, have the alternator and battery load-tested.'],
      };
    }
    if (v > 15.0) {
      return { severity: 'soon', title: 'Charging voltage is high', detail: 'Above about 15 V the regulator may be overcharging, which boils the battery and can damage electronics.', evidence: ev, actions: ['Measure at the battery; if confirmed, test the alternator regulator.'] };
    }
    return { severity: 'ok', title: 'Charging system looks normal', detail: 'Voltage with the engine running is in the normal range.', evidence: ev, actions: [] };
  }
  if (v < 12.0) {
    return { severity: 'soon', title: 'Battery is low', detail: 'Below about 12 V at rest the battery is mostly discharged or failing.', evidence: ev, actions: ['Charge it fully, then have it load-tested.'] };
  }
  if (v < 12.4) {
    return { severity: 'info', title: 'Battery partly discharged', detail: 'A healthy rested battery sits around 12.4-12.8 V.', evidence: ev, actions: ['Re-check after a longer drive or a charge.'] };
  }
  return { severity: 'ok', title: 'Battery voltage normal', detail: 'Rested battery voltage is healthy.', evidence: ev, actions: [] };
}

function liveFindings(report: ScanReport): Finding[] {
  const live = report.live;
  const out: Finding[] = [];
  const running = (live.rpm ?? 0) > 400;
  if (live.coolantC !== undefined && live.coolantC >= 108) {
    out.push({
      severity: 'urgent',
      title: 'Engine is overheating',
      detail: `Coolant is at ${Math.round(live.coolantC)} °C. Normal is about 85-100 °C. Continuing can warp the cylinder heads.`,
      evidence: [`coolant ${Math.round(live.coolantC)} °C`],
      causes: ['Low coolant or a leak', 'Cooling fan not running', 'Stuck thermostat', 'Failing water pump'],
      actions: ['Stop and let it cool before opening anything.', 'Check the coolant level when cold, and whether the fans run when hot.'],
    });
  } else if (running && live.coolantC !== undefined && live.coolantC < 70 && (live.runTimeSec ?? 0) > 900) {
    out.push({
      severity: 'info',
      title: 'Engine is running cold',
      detail: `Coolant is only ${Math.round(live.coolantC)} °C after more than 15 minutes of running. That usually means the thermostat is stuck open.`,
      evidence: [`coolant ${Math.round(live.coolantC)} °C`, `run time ${Math.round((live.runTimeSec ?? 0) / 60)} min`],
      actions: ['Watch the coolant temperature on a drive; replace the thermostat if it never reaches about 85 °C.'],
    });
  }
  if (live.intakeAirC !== undefined && live.intakeAirC >= 60) {
    out.push({
      severity: 'info',
      title: 'Intake air is hot',
      detail: `Intake air reads ${Math.round(live.intakeAirC)} °C. This is common after idling in heat (heat soak), but if it stays this high while driving it costs power, and the computer pulls ignition timing to protect the engine.`,
      evidence: [`intake air ${Math.round(live.intakeAirC)} °C`, `speed ${live.speedKph ?? '—'} km/h`],
      actions: ['Check it again on a drive log at speed: it should fall close to outside temperature plus 10-20 °C.', 'Make sure the air intake draws cool air and its seals are in place.'],
    });
  }
  out.push(...trimFindings(live, 'Live'));
  return out;
}

function freezeFrameFinding(report: ScanReport): Finding | undefined {
  const ff = report.freezeFrameData;
  const dtc = report.freezeFrameDtc;
  if (!dtc) return undefined;
  const ev: string[] = [];
  const parts: string[] = [];
  if (ff) {
    if (ff.rpm !== undefined) ev.push(`${Math.round(ff.rpm)} rpm`);
    if (ff.speedKph !== undefined) ev.push(`${Math.round(ff.speedKph)} km/h`);
    if (ff.engineLoadPct !== undefined) ev.push(`load ${Math.round(ff.engineLoadPct)}%`);
    if (ff.coolantC !== undefined) ev.push(`coolant ${Math.round(ff.coolantC)} °C`);
    if (ff.throttlePct !== undefined) ev.push(`throttle ${Math.round(ff.throttlePct)}%`);
    if (ff.shortFuelTrimPct !== undefined || ff.longFuelTrimPct !== undefined) ev.push(`trims ${pct(ff.shortFuelTrimPct ?? 0)} / ${pct(ff.longFuelTrimPct ?? 0)}`);
    if ((ff.coolantC ?? 90) < 60) parts.push('It happened on a cold engine, so check it right after a cold start.');
    if ((ff.rpm ?? 0) < 1100 && (ff.speedKph ?? 0) < 3) parts.push('It happened at idle.');
    else if ((ff.engineLoadPct ?? 0) >= 60 || (ff.rpm ?? 0) >= 3000) parts.push('It happened under load / acceleration.');
    else if ((ff.speedKph ?? 0) > 60) parts.push('It happened while cruising.');
  }
  return {
    severity: 'info',
    title: `Conditions when ${dtc.code} was recorded`,
    detail: ff
      ? `The engine computer saved a snapshot at the moment the fault set. ${parts.join(' ')} To reproduce it, drive under the same conditions with a drive log running.`
      : 'The computer saved which code triggered the snapshot, but did not share the snapshot values.',
    evidence: ev.length ? ev : undefined,
    actions: [],
    codes: [dtc.code],
  };
}

function readinessFinding(report: ScanReport): Finding | undefined {
  const r = report.mil?.readiness;
  if (!r || r.length === 0) return undefined;
  const incomplete = r.filter((m) => !m.complete);
  const dist = report.live.distanceSinceClearKm;
  const ev = r.map((m) => `${m.name}: ${m.complete ? 'complete' : 'NOT complete'}`);
  if (dist !== undefined) ev.push(`${dist} km since codes were last cleared`);
  if (incomplete.length === 0) {
    return { severity: 'ok', title: 'All emissions self-tests complete', detail: 'Every self-test this computer supports has run and passed or finished since codes were last cleared.', evidence: ev, actions: [] };
  }
  return {
    severity: 'info',
    title: `${incomplete.length} emissions self-test(s) not finished`,
    detail: `${incomplete.map((m) => m.name).join(', ')} ${incomplete.length === 1 ? 'has' : 'have'} not finished yet. ${dist !== undefined && dist < 160 ? 'Codes were cleared recently, so this is expected.' : 'This happens after a battery disconnect or code clear, and on cars driven only short trips.'}`,
    evidence: ev,
    actions: ['Drive normally for a few days, including a cold start, 15+ minutes of mixed driving and some steady highway cruising.', 'Re-scan to see them complete.'],
  };
}

/** Turn a raw scan into a plain-language verdict with ordered next steps. */
export function analyzeScan(report: ScanReport): Diagnosis {
  const findings: Finding[] = [];
  const noAnswer = report.supportedPids.length === 0 && !report.vin && report.live.rpm === undefined;
  if (noAnswer) {
    findings.push({
      severity: 'soon',
      title: 'The car did not answer',
      detail: 'The adapter is connected but the engine computer did not reply, so nothing could be read.',
      actions: ['Turn the ignition ON (engine running is best).', 'Re-seat the adapter in the OBD port under the dashboard.', 'Run the scan again.'],
    });
  }
  const { findings: codeF, drive: codeDrive, rootCodes } = codeFindings(report);
  findings.push(...codeF);

  const mil = report.mil;
  const codeCount = report.storedDtcs.length + report.pendingDtcs.length;
  if (mil?.on && codeCount === 0) {
    findings.push({
      severity: 'soon',
      title: 'Check-engine light is on, but no codes were shared',
      detail: 'The light is requested by a computer this generic scan cannot read in detail (often the gearbox or a manufacturer-only code).',
      evidence: [`MIL on, count ${mil.dtcCount}`],
      actions: ['Run a deep scan, or read the car with a Toyota-capable tool.'],
    });
  } else if (mil && !mil.on && report.storedDtcs.length > 0) {
    findings.push({
      severity: 'info',
      title: 'Codes stored but the light is off',
      detail: 'The fault happened before but is not active right now (intermittent), or it is a type that does not light the lamp.',
      evidence: ['MIL off'],
      actions: ['Keep the scan; if it comes back, the freeze frame shows when.'],
    });
  }
  if ((report.live.milDistanceKm ?? 0) > 0) {
    findings.push({ severity: 'info', title: `Driven ${report.live.milDistanceKm} km with the light on`, detail: 'This is how far the car went since the check-engine light came on.', evidence: [`${report.live.milDistanceKm} km`], actions: [] });
  }

  const ff = freezeFrameFinding(report);
  if (ff) findings.push(ff);
  findings.push(...liveFindings(report));
  const elec = electricalFinding(report);
  if (elec) findings.push(elec);
  const ready = readinessFinding(report);
  if (ready) findings.push(ready);

  findings.sort((a, b) => RANK[a.severity] - RANK[b.severity]);

  const urgent = findings.filter((f) => f.severity === 'urgent');
  const soon = findings.filter((f) => f.severity === 'soon');
  const status: Diagnosis['status'] = urgent.length ? 'urgent' : soon.length || codeCount ? 'attention' : 'ok';
  let driveable: Diagnosis['driveable'] = noAnswer ? 'unknown' : codeDrive;
  if (urgent.some((f) => /overheat/i.test(f.title))) driveable = 'no';
  if (driveable === 'yes' && soon.length) driveable = 'with-care';

  const headline = noAnswer
    ? 'No answer from the car yet.'
    : status === 'ok'
      ? 'No faults found. The engine computer reports no trouble codes and the readings look normal.'
      : urgent.length
        ? `${urgent[0].title}. Deal with this first.`
        : `${soon.length + codeCount === 0 ? 'A few things to watch' : soon[0]?.title ?? 'Trouble codes stored'}.`;

  const nextSteps: string[] = [];
  for (const f of urgent) if (f.actions[0]) nextSteps.push(f.actions[0]);
  for (const code of rootCodes.slice(0, 3)) {
    const k = knowledgeFor(code);
    if (k.checks[0]) nextSteps.push(`${code}: ${k.checks[0]}`);
  }
  for (const f of soon) if (f.actions[0] && !f.codes && !nextSteps.includes(f.actions[0])) nextSteps.push(f.actions[0]);
  if (codeCount > 0) {
    nextSteps.push('Save or share this report before clearing anything. Clearing does not fix a fault and erases the evidence.');
    nextSteps.push('After the repair, clear the codes, drive for a few days, and scan again to confirm they stay away.');
  }
  if (nextSteps.length === 0) {
    nextSteps.push(
      status === 'ok'
        ? 'Nothing to fix right now. If you feel a problem while driving, record a drive log when it happens so it can be analysed.'
        : 'Record a drive log so the items above can be checked under real driving.',
    );
  }

  return {
    status,
    headline,
    driveable,
    findings,
    nextSteps: Array.from(new Set(nextSteps)).slice(0, 7),
    caveats: [
      'Generic OBD-II mainly sees the engine and emissions systems. ABS, airbag, body and many gearbox details need the deep scan or a manufacturer tool.',
      'Causes are listed most-likely first. Confirm with a test before replacing parts.',
    ],
  };
}

/** Human-readable report for sharing with a mechanic. */
export function formatReportText(report: ScanReport): string {
  const d = report.diagnosis ?? analyzeScan(report);
  const v = report.vehicle;
  const lines: string[] = [];
  lines.push('UNIMIX PRO ECU — SCAN REPORT');
  lines.push(new Date(report.timestamp).toLocaleString());
  if (v && (v.make || v.model || v.year)) lines.push(`Vehicle: ${[v.year, v.make, v.model].filter(Boolean).join(' ')}`);
  if (report.vin) lines.push(`VIN: ${report.vin}`);
  if (report.protocol) lines.push(`Protocol: ${report.protocol}`);
  lines.push('');
  lines.push(`VERDICT: ${d.headline}`);
  lines.push(`Safe to drive: ${{ yes: 'yes', 'with-care': 'yes, with care', no: 'no', unknown: 'unknown' }[d.driveable]}`);
  lines.push('');
  lines.push('DO THIS NEXT');
  d.nextSteps.forEach((s, i) => lines.push(`${i + 1}. ${s}`));
  lines.push('');
  lines.push('FINDINGS');
  for (const f of d.findings) {
    lines.push(`[${f.severity.toUpperCase()}] ${f.title}`);
    lines.push(`  ${f.detail}`);
    if (f.evidence?.length) lines.push(`  Based on: ${f.evidence.join('; ')}`);
    if (f.causes?.length) {
      lines.push('  Likely causes:');
      f.causes.forEach((c, i) => lines.push(`    ${i + 1}. ${c}`));
    }
    if (f.actions.length) {
      lines.push('  Check:');
      f.actions.forEach((a) => lines.push(`    - ${a}`));
    }
  }
  const l = report.live;
  lines.push('');
  lines.push('LIVE SNAPSHOT');
  const row = (label: string, value: number | undefined, unit: string, digits = 0): void => {
    if (value !== undefined) lines.push(`  ${label}: ${value.toFixed(digits)} ${unit}`);
  };
  row('RPM', l.rpm, 'rpm');
  row('Speed', l.speedKph, 'km/h');
  row('Coolant', l.coolantC, '°C');
  row('Intake air', l.intakeAirC, '°C');
  row('Engine load', l.engineLoadPct, '%');
  row('Throttle', l.throttlePct, '%');
  row('MAF', l.mafGs, 'g/s', 1);
  row('Fuel trim B1 short / long', l.shortFuelTrimPct, `% / ${l.longFuelTrimPct?.toFixed(1) ?? '—'} %`, 1);
  row('Fuel trim B2 short / long', l.shortFuelTrimB2Pct, `% / ${l.longFuelTrimB2Pct?.toFixed(1) ?? '—'} %`, 1);
  row('Voltage', l.batteryV ?? report.batteryVoltage, 'V', 1);
  if (report.modules?.length) {
    lines.push('');
    lines.push('MODULES FOUND (deep scan)');
    for (const m of report.modules.filter((x) => x.present)) {
      lines.push(`  ${m.address} (${m.label}, ${m.protocol ?? 'unknown'}): ${m.dtcs.length ? m.dtcs.map((x) => x.code).join(', ') : 'no codes'}`);
    }
  }
  if (report.notes.length) {
    lines.push('');
    lines.push('NOTES');
    report.notes.forEach((n) => lines.push(`  - ${n}`));
  }
  lines.push('');
  d.caveats.forEach((c) => lines.push(`* ${c}`));
  return lines.join('\n');
}
