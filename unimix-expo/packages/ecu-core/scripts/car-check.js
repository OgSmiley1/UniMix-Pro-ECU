/* Real-car regression checks.
   Part 1 replays the raw replies captured from the Lexus IS 300 2008 (3GR-FE) on 2026-12-11,
   which the old app mis-decoded into fake codes (C0300, C0700, P117F, P0A11, P127F).
   Part 2 runs diagnosis, deep-scan and safety scenarios on the simulator. No hardware needed. */
const assert = require('assert');
const P = require('../dist');

let n = 0;
const ok = (name) => console.log('ok', ++n, name);
const hex = (s) => require('../dist/utils/hex').parseHexBytes(s);

/** Plays back fixed replies; header-aware like a real CAN bus (7E0 engine, 7E1 gearbox). */
class ReplayTransport {
  constructor(replies) {
    this.kind = 'simulator';
    this.replies = replies;
    this.listeners = new Set();
    this.header = '7DF';
    this.open = false;
    this.log = [];
  }
  async discover() { return []; }
  async connect() { this.open = true; }
  async disconnect() { this.open = false; }
  isConnected() { return this.open; }
  onData(l) { this.listeners.add(l); return () => this.listeners.delete(l); }
  async write(data) {
    const cmd = data.trim().toUpperCase().replace(/\s+/g, '');
    this.log.push(cmd);
    let reply;
    if (cmd.startsWith('ATSH')) { this.header = cmd.slice(4); reply = 'OK'; }
    else if (cmd.startsWith('AT') && !(cmd in this.replies)) reply = 'OK';
    else {
      const full = this.replies[cmd] ?? 'NO DATA';
      const lines = full.split('\r');
      if (this.header === '7E0') reply = lines[0];
      else if (this.header === '7E1') reply = lines[1] ?? 'NO DATA';
      else if (this.header === '7DF') reply = full;
      else reply = 'NO DATA';
    }
    setImmediate(() => this.listeners.forEach((l) => l(`${reply}\r\r>`)));
  }
}

/** Replies exactly as the IS 300 sent them (ATS0: no spaces; two computers answer). */
function is300(stft = '88') {
  return {
    ATZ: 'ELM327 v1.5',
    ATRV: '13.1V',
    ATDP: 'ISO 15765-4 (CAN 11/500)',
    '0100': '4100BF9FA893\r410098188013',
    '0120': 'NO DATA',
    '0101': '410100040000\r410100040000',
    '0902': 'NO DATA',
    '03': '4300\r4300',
    '07': '4700\r4700',
    '0A': '7F0A11\r7F0A11',
    '020200': '7F0212\r7F0212',
    '010C': '410C0BF3', // 764.75 rpm
    '010D': '410D00',
    '0105': '410587', // 95 °C
    '010F': '410F67', // 63 °C
    '0111': '41112B', // 16.9 %
    '0104': '410425', // 14.5 %
    '0106': `4106${stft}`,
    '0107': '41077F', // -0.8 %
  };
}

let r0Diag;
(async () => {
  // ---------- Part 1: the exact bytes from the car ----------
  assert.deepStrictEqual(P.parseDtcLines(['4300', '4300'], 0x43, 'can'), []);
  assert.deepStrictEqual(P.parseDtcLines(['4300', '4300'], 0x43, 'auto'), []);
  ok('"4300 4300" = no stored codes (old app showed C0300)');
  assert.deepStrictEqual(P.parseDtcLines(['4700', '4700'], 0x47, 'auto'), []);
  ok('"4700 4700" = no pending codes (old app showed C0700)');
  assert.deepStrictEqual(P.parseDtcLines(['7F0A11'], 0x43, 'auto'), []);
  const neg = P.parseNegativeResponse(['7F0A11']);
  assert.strictEqual(neg.service, 0x0a);
  assert.strictEqual(neg.meaning, 'service not supported');
  ok('"7F0A11" = permanent-code request not supported (old app showed P117F, P0A11)');
  assert.strictEqual(P.parseFreezeFrameDtc(['7F0212']), undefined);
  assert.strictEqual(P.parseNegativeResponse(['7F0212']).service, 0x02);
  ok('"7F0212" = no freeze frame (old app showed P127F)');
  const mil = P.parseMilStatus(hex('410100040000').slice(2));
  assert.strictEqual(mil.on, false);
  assert.strictEqual(mil.dtcCount, 0);
  assert.deepStrictEqual(mil.readiness, [{ name: 'Components', supported: true, complete: true }]);
  ok('MIL off, 0 codes, readiness decoded');

  const t = new ReplayTransport(is300());
  const a = new P.OBD2Adapter(t, 'is300');
  await a.connect();
  const r = await a.runScan({ scanId: 'is300-1', vehicle: { make: 'Lexus', model: 'IS 300', year: 2008 } });
  assert.deepStrictEqual(r.supportedPids, [1, 3, 4, 5, 6, 7, 8, 9, 12, 13, 14, 15, 16, 17, 19, 21, 25, 28, 31, 32]);
  ok('supported list = engine computer only (matches the car)');
  assert.ok(t.log.includes('ATSH7E0'));
  ok('engine addressed directly with ATSH7E0');
  assert.deepStrictEqual(r.storedDtcs, []);
  assert.deepStrictEqual(r.pendingDtcs, []);
  assert.strictEqual(r.freezeFrameDtc, undefined);
  ok('no fake codes from the real replies');
  assert.ok(Math.abs(r.live.rpm - 764.75) < 0.01 && r.live.coolantC === 95 && r.live.intakeAirC === 63);
  assert.ok(Math.abs(r.live.shortFuelTrimPct - 6.25) < 0.01 && Math.abs(r.live.longFuelTrimPct + 0.78) < 0.01);
  ok('live values match the car (764.75 rpm, 95 °C, trims +6.3 / -0.8)');
  assert.ok(r.notes.some((x) => /sub-function/.test(x)));
  ok('freeze-frame refusal explained in notes, not shown as a code');
  const d = r.diagnosis;
  r0Diag = d;
  assert.strictEqual(d.status, 'attention');
  assert.strictEqual(d.findings[0].title, 'Charging voltage is low');
  assert.ok(d.findings.some((f) => f.title === 'Intake air is hot'));
  assert.ok(!d.findings.some((f) => /trim/i.test(f.title)));
  ok('verdict: charging voltage first, hot intake noted, trims fine');
  assert.ok(r.ecus.some((e) => e.address === '7E1' && e.responded && e.storedDtcs.length === 0));
  ok('gearbox computer (7E1) read separately: no codes');
  const text = P.formatReportText(r);
  assert.ok(text.includes('VERDICT') && text.includes('DO THIS NEXT') && text.includes('Lexus IS 300'));
  ok('plain-text report for a mechanic');
  await a.disconnect();

  const t2 = new ReplayTransport(is300('90')); // second scan: STFT +12.5 %
  const a2 = new P.OBD2Adapter(t2, 'is300');
  await a2.connect();
  const r2 = await a2.runScan({ scanId: 'is300-2' });
  assert.ok(r2.diagnosis.findings.some((f) => f.title === 'Short-term trim swinging on bank 1'));
  ok('second scan: +12.5 % short-term trim flagged as "watch", not a fault');
  await a2.disconnect();

  // ---------- Part 2: simulator scenarios ----------
  const sim = async (opts, scanOpts = {}) => {
    const st = new P.SimulatedELM327Transport(opts);
    const ad = new P.OBD2Adapter(st, 'sim');
    await ad.connect();
    const rep = await ad.runScan({ scanId: 's', ...scanOpts });
    await ad.disconnect();
    return rep;
  };

  const c = await sim({ compact: true, dtcs: ['P0301', 'P0171', 'P0174', 'P0420'] });
  assert.deepStrictEqual(c.storedDtcs.map((x) => x.code), ['P0301', 'P0171', 'P0174', 'P0420']);
  ok('unspaced multi-frame CAN reply decoded (4 codes)');
  assert.strictEqual(c.freezeFrameDtc.code, 'P0301');
  assert.strictEqual(c.freezeFrameData.rpm, 3150);
  assert.strictEqual(c.freezeFrameData.speedKph, 92);
  ok('freeze-frame values read (3150 rpm, 92 km/h)');
  const titles = c.diagnosis.findings.map((f) => f.title);
  assert.strictEqual(c.diagnosis.status, 'urgent');
  assert.ok(titles.includes('Both engine banks are lean'));
  assert.ok(titles.includes('Misfire plus catalytic-converter code'));
  assert.ok(titles.includes('Misfire is limited to one cylinder (1)'));
  assert.ok(c.diagnosis.findings.find((f) => f.title.startsWith('Conditions when P0301')).detail.includes('under load'));
  ok('patterns: both banks lean, misfire before catalyst, one cylinder, under load');
  assert.ok(c.diagnosis.findings.find((f) => f.codes?.[0] === 'P0171').causes.length >= 4);
  ok('every code has ordered causes and checks');

  const toy = await sim({ dtcs: ['P1349', 'C1201'] });
  const c1201 = toy.diagnosis.findings.find((f) => f.codes?.[0] === 'C1201');
  assert.ok(c1201.detail.includes('Side effect of P1349'));
  assert.ok(toy.diagnosis.nextSteps[0].startsWith('P1349:'));
  ok('Toyota: C1201 explained as side effect, P1349 first in next steps');

  const tcm = await sim({ tcmDtcs: ['P0715'] });
  assert.ok(tcm.ecus.find((e) => e.address === '7E1').storedDtcs[0].code === 'P0715');
  assert.ok(tcm.diagnosis.findings.some((f) => f.codes?.[0] === 'P0715'));
  ok('gearbox code read from 7E1 and analysed');

  const hot = await sim({ overrides: { coolantC: 112, longFuelTrimPct: 18, shortFuelTrimPct: 6 } });
  assert.strictEqual(hot.diagnosis.status, 'urgent');
  assert.strictEqual(hot.diagnosis.driveable, 'no');
  assert.ok(hot.diagnosis.findings.some((f) => f.title === 'Fuel trim high (running lean) on bank 1'));
  ok('overheat = urgent / not driveable; lean trim found without any code');

  const ready = await sim({ readinessIncomplete: true });
  assert.ok(ready.diagnosis.findings.some((f) => /self-test\(s\) not finished/.test(f.title) && /cleared recently/.test(f.detail)));
  ok('unfinished emissions self-tests explained (recently cleared)');

  const skip = await sim({ modules: { '7B0': { protocol: 'uds', dtcs: ['C1241'] } } }, { deep: true });
  assert.ok(skip.notes.some((x) => /Deep scan skipped/.test(x)) && !skip.modules);
  ok('deep scan refuses to run with the engine running');

  const deep = await sim(
    { engineOff: true, modules: { '7B0': { protocol: 'uds', dtcs: ['C1241'] }, '780': { protocol: 'kwp', dtcs: ['B0100'] } } },
    { deep: true },
  );
  assert.strictEqual(deep.modules.length, 2);
  const abs = deep.modules.find((m) => m.address === '7B0');
  assert.strictEqual(abs.protocol, 'uds');
  assert.strictEqual(abs.dtcs[0].code.slice(0, 5), 'C1241');
  assert.ok(abs.dtcs[0].status.includes('confirmed'));
  const srs = deep.modules.find((m) => m.address === '780');
  assert.strictEqual(srs.protocol, 'kwp');
  assert.strictEqual(srs.dtcs[0].code, 'B0100');
  assert.ok(abs.raw['3E00'] && abs.raw['1902FF']);
  ok('deep scan finds UDS + KWP modules, decodes their codes, keeps raw replies');
  assert.ok(deep.diagnosis.findings.some((f) => f.codes?.[0] === 'B0100'));
  ok('module codes included in the verdict');

  for (const bad of ['04', '14FFFFFF', '2E F1 90 00', '3101FF00', '1003', '2701', '1101', '3400', '85 02']) {
    assert.throws(() => P.assertReadOnly(bad), /not read-only|blocked/);
  }
  for (const good of ['0100', '0902', '22F190', '1902FF', '3E00', '1800FF00', '21 01']) P.assertReadOnly(good);
  ok('write/clear/flash/reset/security services blocked; reads allowed');


  // ---------- Part 3: tune switches ----------
  const fs = require('fs');
  const lexus = JSON.parse(fs.readFileSync(require('path').join(__dirname, '../profiles/lexus/lexus-is300-3gr-fe.profile.json'), 'utf8'));
  const base = { catalyticConverters: true, trackOnly: false, fuelOctane: 95, hardware: 'none' };
  let res = P.evaluateTunePlan({ setup: base, values: { fuelWotPct: 3, popsAndBangs: true, boostPsi: 6, timingWotDeg: 1 }, acknowledged: ['popsAndBangs'] }, lexus);
  const st = (id) => res.evaluations.find((e) => e.id === id);
  assert.strictEqual(st('fuelWotPct').status, 'needs-hardware');
  assert.ok(/cannot be changed over OBD-II/.test(st('fuelWotPct').reason));
  ok('stock ECU: switches are honest "needs hardware", not fake writes');
  assert.strictEqual(st('boostPsi').status, 'blocked');
  ok('boost blocked on the naturally aspirated 3GR-FE');
  assert.strictEqual(st('popsAndBangs').status, 'blocked');
  assert.ok(/Catalytic converters/.test(st('popsAndBangs').reason));
  ok('pops blocked with catalytic converters fitted');
  res = P.evaluateTunePlan({ setup: { ...base, catalyticConverters: false, trackOnly: true, hardware: 'standalone' }, values: { popsAndBangs: true, popsIntensity: 2 }, acknowledged: [] }, lexus);
  assert.ok(/I understand/.test(st('popsAndBangs').reason));
  ok('pops needs the risks acknowledged');
  res = P.evaluateTunePlan({ setup: { ...base, catalyticConverters: false, trackOnly: true, hardware: 'standalone' }, values: { popsAndBangs: true, popsIntensity: 2, revLimitRpm: 7200 }, acknowledged: ['popsAndBangs'] }, lexus);
  assert.strictEqual(st('popsAndBangs').status, 'plan-ready');
  assert.ok(st('popsAndBangs').warnings.length >= 3);
  assert.strictEqual(st('revLimitRpm').status, 'blocked');
  ok('track car + standalone: pops plan-ready with warnings; rev limit 700 over redline blocked');
  res = P.evaluateTunePlan({ setup: { ...base, fuelOctane: 91, hardware: 'piggyback' }, values: { timingWotDeg: 2, revLimitRpm: 6600 }, acknowledged: [] }, lexus);
  assert.strictEqual(st('timingWotDeg').status, 'blocked');
  assert.strictEqual(st('revLimitRpm').status, 'needs-hardware');
  ok('more timing on 91 octane blocked; piggyback cannot move the rev limiter');
  assert.ok(P.formatTuneSheet({ setup: base, values: { fuelWotPct: 3 }, acknowledged: [] }, P.evaluateTunePlan({ setup: base, values: { fuelWotPct: 3 }, acknowledged: [] }, lexus), lexus).includes('3GR-FE'));
  ok('tune sheet for the tuner');

  // ---------- Part 4: live speed (timing modelled on the real car: 200 ms adapter wait) ----------
  const timing = { timeoutMs: 200, replyMs: 25 };
  const cycle = async (opts) => {
    const st = new P.SimulatedELM327Transport({ ...opts, timing, overrides: { speedKph: 57, coolantC: 94, afr: 14.6, rpm: 1509 } });
    const ad = new P.OBD2Adapter(st, 'speed');
    await ad.connect();
    await ad.readTelemetry();
    const t0 = Date.now();
    const smp = await ad.readTelemetry();
    const ms = Date.now() - t0;
    await ad.disconnect();
    return { ms, smp, mode: ad.pollingMode };
  };
  const good = await cycle({});
  assert.ok(good.ms < 500, `cycle ${good.ms} ms`);
  assert.ok(good.smp.rpm !== undefined && good.smp.afrB2 !== undefined && good.smp.pedalPct !== undefined);
  ok(`normal adapter: live cycle ${good.ms} ms (was ~2600 ms) using ${good.mode}`);
  const clone = await cycle({ noReplyCount: true });
  assert.ok(clone.ms < 900 && clone.mode.includes('multi-PID'), `clone ${clone.ms} ${clone.mode}`);
  ok(`old clone: live cycle ${clone.ms} ms using ${clone.mode}`);
  const g1 = good.smp, g2 = clone.smp;
  for (const k of ['speedKph', 'coolantC', 'afr', 'rpm']) assert.ok(g1[k] !== undefined && Math.abs(g1[k] - g2[k]) < 0.05, k);
  ok('multi-PID replies decode to the same values as single requests');
  const full = await (async () => {
    const st = new P.SimulatedELM327Transport({});
    const ad = new P.OBD2Adapter(st, 'full');
    await ad.connect();
    let smp;
    for (let i = 0; i < 12; i++) smp = await ad.readTelemetry();
    await ad.disconnect();
    return smp;
  })();
  for (const k of ['oilTempC', 'catTempB1C', 'catTempB2C', 'ambientC', 'fuelLevelPct', 'shortFuelTrimB2Pct', 'longFuelTrimPct', 'o2B1S2V', 'fuelRateLph', 'batteryV']) {
    assert.ok(full[k] !== undefined, `missing ${k}`);
  }
  ok('rotating slow readings fill in within a few cycles (oil, catalyst, trims, O2, fuel rate...)');

  // ---------- Part 5: performance maths ----------
  {
    // Constant acceleration 0->100 km/h in 7.30 s, samples every 330 ms (like the real link).
    const a = 100 / 7.3; // km/h per s
    let tm = P.newTimer();
    const t0 = 1_000_000;
    for (let i = 0; i < 4; i++) tm = P.updateTimer(tm, { timestamp: t0 - 2000 + i * 330, speedKph: 0 });
    assert.strictEqual(tm.phase, 'ready');
    const launch = t0 + 50; // car starts moving 50 ms after the last stopped sample... interpolated
    for (let t = t0 - 2000 + 4 * 330; t < t0 + 32000; t += 330) {
      const sec = Math.max(0, (t - launch) / 1000);
      const v = Math.min(240, a * sec);
      tm = P.updateTimer(tm, { timestamp: t, speedKph: v, mafGs: 60 + v });
      if (tm.phase === 'waiting-stop' && tm.results.length) break;
    }
    const r = Object.fromEntries(tm.results.map((x) => [x.kind, x]));
    assert.ok(Math.abs(r['0-100'].seconds - 7.3) <= 0.35, `0-100 ${r['0-100'].seconds}`);
    assert.ok(Math.abs(r['0-60mph'].seconds - 7.3 * 0.9656) <= 0.35, `0-60 ${r['0-60mph'].seconds}`);
    assert.ok(r['0-100'].accuracyS > 0.1 && r['0-100'].accuracyS < 0.2);
    // quarter mile under constant a (m/s^2): t = sqrt(2d/a)
    const ams = a / 3.6;
    const qt = Math.sqrt((2 * 402.336) / ams);
    assert.ok(Math.abs(r['quarter-mile'].seconds - qt) <= 0.35, `1/4 ${r['quarter-mile'].seconds} vs ${qt.toFixed(2)}`);
    assert.ok(Math.abs(r['quarter-mile'].trapKph - a * qt) <= 4);
    assert.ok(Math.abs(r['100-200'].seconds - 7.3) <= 0.4, `100-200 ${r['100-200'].seconds}`);
    ok(`timer: 0-100 ${r['0-100'].seconds}s (true 7.30), 1/4 mile ${r['quarter-mile'].seconds}s @ ${r['quarter-mile'].trapKph} km/h (true ${qt.toFixed(2)}s), 100-200 ${r['100-200'].seconds}s, ±${r['0-100'].accuracyS}s`);

    let ab = P.newTimer();
    for (let i = 0; i < 4; i++) ab = P.updateTimer(ab, { timestamp: i * 300, speedKph: 0 });
    ab = P.updateTimer(ab, { timestamp: 1500, speedKph: 20 });
    ab = P.updateTimer(ab, { timestamp: 1800, speedKph: 40 });
    ab = P.updateTimer(ab, { timestamp: 2100, speedKph: 30 });
    assert.strictEqual(ab.phase, 'waiting-stop');
    assert.strictEqual(ab.results.length, 0);
    ok('timer: run abandoned when the car slows down, nothing recorded');

    assert.ok(Math.abs(P.estimateHp(173) - 228) < 2);
    assert.ok(Math.abs(P.estimateTorqueNm(228, 6200) - 261.8) < 1);
    ok('estimates: 173 g/s ~ 228 hp; 228 hp @ 6200 rpm ~ 262 Nm');

    let ec = P.newEconomy();
    for (let i = 0; i <= 3600; i++) ec = P.updateEconomy(ec, { timestamp: i * 1000, speedKph: 100, fuelRateLph: 9 });
    assert.ok(Math.abs(ec.distanceKm - 100) < 0.1 && Math.abs(ec.fuelL - 9) < 0.01 && Math.abs(ec.averageL100 - 9) < 0.01);
    assert.strictEqual(ec.instant.unit, 'L/100km');
    const idle = P.updateEconomy(P.newEconomy(), { timestamp: 0, speedKph: 0, mafGs: 3.2, afr: 14.6 });
    assert.ok(idle.instant.unit === 'L/h' && Math.abs(idle.instant.value - 1.06) < 0.03);
    assert.strictEqual(P.fuelLph({ timestamp: 0, mafGs: 5, afr: 18.2 }), 0);
    ok('economy: 1 h at 100 km/h & 9 L/h = 9.0 L/100km; idle from MAF ~1.06 L/h; fuel cut = 0');

    const hs = P.healthScore(r0Diag);
    assert.ok(hs.score >= 75 && hs.grade !== 'Critical');
    ok(`health score for your IS 300 scan: ${hs.score}/100 (${hs.grade})`);
  }

  // ---------- Part 6: one-tap health check + fix plan ----------
  {
    const run = async (opts) => {
      const st = new P.SimulatedELM327Transport(opts);
      const ad = new P.OBD2Adapter(st, 'hc');
      await ad.connect();
      const res = await P.runHealthCheck(ad, { scanId: 'hc', idleSeconds: 2 });
      await ad.disconnect();
      return res;
    };
    const idleOv = { speedKph: 0, throttlePct: 0, rpm: 720, afr: 14.7, coolantC: 90 };
    const good = await run({ overrides: idleOv });
    assert.strictEqual(good.verdict, 'running-well', JSON.stringify(good.report.diagnosis.findings.map((f) => f.title)));
    assert.ok(good.idle.samples >= 5 && good.score.score >= 90);
    assert.ok(good.report.diagnosis.findings.some((f) => f.title === 'Idle is smooth'));
    assert.strictEqual(good.fixes.length, 0);
    ok(`healthy car: "${good.verdictText}" score ${good.score.score}, ${good.idle.samples} idle readings, nothing to fix`);

    const bad = await run({ dtcs: ['P1349', 'C1201'], overrides: { ...idleOv, longFuelTrimPct: 14, shortFuelTrimPct: 4 } });
    assert.notStrictEqual(bad.verdict, 'running-well');
    const vvt = bad.fixes.find((f) => f.title.startsWith('P1349'));
    assert.ok(vvt && vvt.appAction === 'clear-codes' && vvt.steps.some((s) => s.who === 'you') && vvt.steps.some((s) => s.who === 'app'));
    const trim = bad.fixes.find((f) => /Fuel trim high/.test(f.title));
    assert.ok(trim && trim.appAction === 'reset-learning');
    ok(`faulty car: "${bad.verdictText}" score ${bad.score.score}; P1349 -> you fix, app clears; lean trim -> you clean, app resets learning`);

    const moving = await run({ overrides: { speedKph: 60 } });
    assert.ok(moving.report.notes.some((n) => /car is moving/.test(n)) && !moving.idle);
    ok('idle test refuses to run while the car is moving');

    // rough idle detection from the statistics
    const rough = P.idleFindings(P.idleStats(Array.from({ length: 30 }, (_, i) => ({ timestamp: i, rpm: 700 + (i % 2 ? 90 : -90), afr: 14.7, coolantC: 90 })), 10));
    assert.ok(rough.some((f) => f.title === 'Rough or hunting idle'));
    ok('rough idle (±90 rpm) detected from the idle test');
  }

  console.log('ALL REAL-CAR CHECKS PASSED', n);
})().catch((e) => {
  console.error('FAIL', e);
  process.exit(1);
});
