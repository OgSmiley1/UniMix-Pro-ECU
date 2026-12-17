import { describe, expect, it } from 'vitest';
import { LEXUS_IS_VARIANTS, thresholdsFor, matchVariants } from '../lib/vehicles/lexus-is';
import { evaluateHealth } from '../lib/vehicles/health';
import { DriveRecorder, toCsv, csvFileName } from '../lib/logging/recorder';
import { MemoryLogStore } from '../lib/logging/store';
import { classifyCommand } from '../lib/obd/guard';
import { dtcsFromResponse } from '../lib/obd/dtc';
import { parseFrames, isCanProtocol } from '../lib/obd/elm327';
import { rankCandidates, autoFindAdapter, runSelfTest } from '../lib/obd/selftest';
import type { ReadingSample } from '../lib/obd/modes';
import { ObdSession } from '../lib/obd/session';
import { FakeElm, lexusIs300 } from './helpers/fake-elm';

const sample = (pid: number, value: number, ts = 1000, short = `P${pid.toString(16)}`, unit = ''): ReadingSample => ({
  pid,
  name: short,
  short,
  unit,
  value,
  rawHex: '',
  ts,
  ok: true,
});

describe('Lexus IS 300 3GR-FE profile', () => {
  const v = LEXUS_IS_VARIANTS.find((x) => x.id === 'is300-gse22-3gr-fe')!;
  it('exists with the published engine figures', () => {
    expect(v).toBeDefined();
    expect(v.engineCode).toBe('3GR-FE');
    expect(v.generation).toBe('XE20');
    expect(v.displacementL).toBe(3.0);
    expect(v.powerHp).toBe(228);
    expect(v.torqueNm).toBe(300);
    expect(v.years[0]).toBeLessThanOrEqual(2008);
    expect(v.years[1]).toBeGreaterThanOrEqual(2008);
    expect(v.market).toContain('GCC');
  });
  it('carries its own redline, flagged as unverified', () => {
    expect(v.redlineRpm).toBe(6500);
    expect(v.redlineVerified).toBe(false);
  });
  it('has normal ranges for coolant, charging and fuel trim', () => {
    const t = thresholdsFor(v);
    expect(t.coolantNormalC[0]).toBeLessThan(t.coolantNormalC[1]);
    expect(t.chargingV[0]).toBeGreaterThanOrEqual(13);
    expect(t.fuelTrimWarnPct).toBe(10);
    expect(t.fuelTrimFaultPct).toBe(25);
  });
  it('every variant has a redline (no hardcoded fallback in the UI)', () => {
    for (const x of LEXUS_IS_VARIANTS) expect(x.redlineRpm).toBeGreaterThan(5000);
  });
  it('is not guessed from an unrelated VIN', () => {
    expect(matchVariants('JTHBK262X72000000').some((m) => m.variant.id === v.id && m.score > 0)).toBe(false);
  });
});

describe('health evaluation against the 3GR-FE ranges', () => {
  const t = thresholdsFor(LEXUS_IS_VARIANTS.find((x) => x.id === 'is300-gse22-3gr-fe')!);
  it('flags his real borderline charging voltage and lean bank-1 trim', () => {
    const r = {
      0x0c: sample(0x0c, 750),
      0x0d: sample(0x0d, 0),
      0x05: sample(0x05, 88),
      0x42: sample(0x42, 13.1),
      0x06: sample(0x06, 12.5),
      0x07: sample(0x07, -0.8),
    };
    const f = Object.fromEntries(evaluateHealth(r, t).map((x) => [x.key, x]));
    expect(f.volt.level).toBe('watch');
    expect(f.trim1.level).toBe('watch');
    expect(f.ect.level).toBe('ok');
  });
  it('does not judge trims on a cold engine', () => {
    const r = { 0x0c: sample(0x0c, 1200), 0x05: sample(0x05, 30), 0x06: sample(0x06, 30) };
    expect(evaluateHealth(r, t).find((x) => x.key === 'trim1')!.level).toBe('ok');
  });
  it('flags overheating as a fault', () => {
    expect(evaluateHealth({ 0x05: sample(0x05, 112) }, t)[0].level).toBe('fault');
  });
  it('spots one bank far off the other', () => {
    const r = {
      0x0c: sample(0x0c, 750),
      0x05: sample(0x05, 90),
      0x06: sample(0x06, 2),
      0x07: sample(0x07, 12),
      0x08: sample(0x08, 0),
      0x09: sample(0x09, 0),
    };
    expect(evaluateHealth(r, t).some((x) => x.key === 'bankdiff')).toBe(true);
  });
});

describe('drive log recorder and CSV export', () => {
  it('groups readings into timestamped rows and computes peaks', () => {
    const rec = new DriveRecorder(150);
    rec.start({ vehicle: 'IS 300' }, 10_000);
    rec.add(sample(0x0c, 800, 10_000, 'RPM', 'rpm'));
    rec.add(sample(0x0d, 0, 10_040, 'SPD', 'km/h'));
    rec.add(sample(0x0c, 3200, 10_400, 'RPM', 'rpm'));
    rec.add(sample(0x0d, 60, 10_430, 'SPD', 'km/h'));
    rec.add({ ...sample(0x05, 0, 10_450, 'ECT'), ok: false, value: null });
    const log = rec.stop(11_000);
    expect(log.rows.length).toBe(2);
    expect(log.columns.map((c) => c.short)).toEqual(['RPM', 'SPD']);
    expect(log.peaks.RPM).toEqual({ min: 800, max: 3200, avg: 2000 });
    expect(log.startedAt).toBe(10_000);
    expect(log.endedAt).toBe(11_000);
  });
  it('writes standard CSV with a header and one row per sample time', () => {
    const rec = new DriveRecorder(150);
    rec.start({}, 0);
    rec.add(sample(0x0c, 800, 0, 'RPM', 'rpm'));
    rec.add(sample(0x0d, 12, 500, 'SPD', 'km/h'));
    const csv = toCsv(rec.stop(1000));
    const lines = csv.trim().split('\r\n');
    expect(lines[0]).toBe('time_s,timestamp,RPM (rpm),SPD (km/h)');
    expect(lines[1]).toBe('0.000,1970-01-01T00:00:00.000Z,800,');
    expect(lines[2]).toBe('0.500,1970-01-01T00:00:00.500Z,,12');
  });
  it('quotes header cells that contain commas', () => {
    const rec = new DriveRecorder();
    rec.start({}, 0);
    rec.add(sample(0x2101, 1, 0, 'T01', 'a,b'));
    expect(toCsv(rec.stop(1)).split('\r\n')[0]).toBe('time_s,timestamp,"T01 (a,b)"');
  });
  it('names files safely', () => {
    const rec = new DriveRecorder();
    rec.start({ vehicle: '3.0L V6 3GR-FE (IS 300, GSE22)' }, Date.UTC(2026, 11, 17, 8, 30));
    expect(csvFileName(rec.stop())).toBe('autiq-drive-log-3-0L-V6-3GR-FE-IS-300-GSE22-2026-12-17T08-30-00.csv');
  });
  it('saves and lists sessions newest first', async () => {
    const store = new MemoryLogStore();
    for (const t0 of [1000, 5000]) {
      const rec = new DriveRecorder();
      rec.start({}, t0);
      rec.add(sample(0x0c, 900, t0, 'RPM'));
      await store.save(rec.stop(t0 + 100));
    }
    const list = await store.list();
    expect(list.map((l) => l.startedAt)).toEqual([5000, 1000]);
    expect(list[0].rowCount).toBe(1);
    expect((await store.get(list[0].id))!.rows.length).toBe(1);
  });
});

describe('terminal read-only guard', () => {
  it('allows reads', () => {
    for (const c of ['010C', '0100', '03', '07', '0A', '0902', '020200', '2101', 'ATI', 'ATRV', 'ATDPN', '22F190', '1902FF'])
      expect(classifyCommand(c)).toBe('read');
  });
  it('blocks clear, writes, actuation, reset and reprogramming', () => {
    for (const c of ['04', '14FFFFFF', '2EF190AA', '2F0102', '3101FF00', '11 01', '2701', '3B01', '34', '10 02', '08'])
      expect(classifyCommand(c)).toBe('write');
  });
  it('treats adapter-changing AT commands separately', () => {
    for (const c of ['ATZ', 'ATSP6', 'ATSH7E0', 'ATWS', 'ATPP 0C SV 08', 'STFAC']) expect(classifyCommand(c)).toBe('adapter');
  });
  it('blocks garbage it cannot classify', () => {
    expect(classifyCommand('hello')).toBe('write');
  });
});

describe('DTC decoding by protocol', () => {
  it('CAN: skips the count byte', () => {
    expect(dtcsFromResponse([0x43, 0x02, 0x01, 0x71, 0x03, 0x00], 'stored', '7E8', true).map((d) => d.code)).toEqual(['P0171', 'P0300']);
  });
  it('CAN: "43 00" means no codes (the old app showed C0300)', () => {
    expect(dtcsFromResponse([0x43, 0x00], 'stored', '7E8', true)).toEqual([]);
  });
  it('K-line: keeps the first code (old heuristic dropped it)', () => {
    const codes = dtcsFromResponse([0x43, 0x13, 0x49, 0x52, 0x01, 0x00, 0x00], 'stored', '10', false).map((d) => d.code);
    expect(codes).toEqual(['P1349', 'C1201']);
  });
  it('parses K-line ISO 9141 frames with headers and checksum', () => {
    const f = parseFrames('486B104301710300000000AB', false);
    expect(f.length).toBe(1);
    expect(f[0].ecu).toBe('10');
    expect(f[0].service).toBe(0x43);
    expect(dtcsFromResponse(f[0].raw, 'stored', f[0].ecu, false).map((d) => d.code)).toEqual(['P0171', 'P0300']);
  });
  it('knows which protocols are CAN', () => {
    expect(isCanProtocol('ISO 15765-4 CAN 11/500')).toBe(true);
    expect(isCanProtocol('ISO 9141-2')).toBe(false);
    expect(isCanProtocol('ISO 14230-4 KWP (fast)')).toBe(false);
    expect(isCanProtocol('SAE J1850 VPW')).toBe(false);
  });
});

describe('adapter auto-find and self-test', () => {
  it('tries likely OBD adapters first', () => {
    const r = rankCandidates([
      { name: 'Galaxy Buds', address: 'A' },
      { name: 'OBDBLE', address: 'B' },
      { name: 'Car stereo', address: 'C' },
    ]);
    expect(r[0].name).toBe('OBDBLE');
  });
  it('connects to the first device that answers like an ELM327', async () => {
    const tried: string[] = [];
    const found = await autoFindAdapter(
      [
        { name: 'Headphones', address: 'H' },
        { name: 'OBDII', address: 'X' },
        { name: 'OBDBLE', address: 'O' },
      ],
      async (d) => {
        tried.push(d.address);
        if (d.address === 'X') throw new Error('timeout');
        return d.address === 'O' ? 'ELM327 v1.5' : 'OK';
      },
    );
    expect(found?.device.address).toBe('O');
    expect(tried).toEqual(['X', 'O']);
  });
  it('returns null when nothing answers', async () => {
    expect(await autoFindAdapter([{ name: 'A', address: 'A' }], async () => 'garbage')).toBeNull();
  });
  it('self-test reports adapter, voltage, engine reply and fast path', async () => {
    const t = new FakeElm(lexusIs300());
    const s = new ObdSession(t);
    await s.start();
    const r = await runSelfTest(s.elm);
    expect(r.ok).toBe(true);
    expect(r.adapter).toContain('ELM327');
    expect(r.voltage).toBeCloseTo(13.1);
    expect(r.engineAnswered).toBe(true);
    expect(r.fastPath).toBe(true);
    expect(r.checks.every((c) => c.ok)).toBe(true);
    await s.stop();
  });
  it('self-test fails clearly when the engine does not answer (ignition off)', async () => {
    const base = lexusIs300();
    const t = new FakeElm((cmd, f) => (/^01/.test(cmd) ? 'NO DATA' : base(cmd, f)));
    const s = new ObdSession(t);
    await s.start();
    const r = await runSelfTest(s.elm);
    expect(r.ok).toBe(false);
    expect(r.checks.find((c) => c.name === 'Engine computer answers')!.detail).toMatch(/ignition/i);
    await s.stop();
  });
});
