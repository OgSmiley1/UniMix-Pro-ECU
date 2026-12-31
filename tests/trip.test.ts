import { describe, expect, it } from 'vitest';
import { SprintTimer, TripMeter, litresPerHour } from '../lib/vehicles/trip';
import { recordClears, recordScan } from '../lib/storage/history';
import { LEXUS_MODULES, ModuleReport } from '../lib/obd/modules';
import { ObdSession } from '../lib/obd/session';
import { ExtrasPoller } from '../lib/obd/extras';
import { FakeElm, lexusIs300 } from './helpers/fake-elm';

const s = (pid: number, value: number, ts: number) => ({ pid, value, ts, ok: true });

describe('trip', () => {
  it('one hour at 100 km/h and 20 g/s', () => {
    const t = new TripMeter();
    for (let i = 0; i <= 3600; i++) {
      t.add(s(0x0d, 100, i * 1000));
      t.add(s(0x10, 20, i * 1000));
    }
    const r = t.totals();
    expect(r.km).toBeCloseTo(100, 5);
    expect(r.litres).toBeCloseTo(litresPerHour(20), 5);
    expect(r.per100).toBeCloseTo(6.57, 1);
  });
  it('does not count a gap as driving, and gives no average too early', () => {
    const t = new TripMeter();
    t.add(s(0x0d, 100, 0));
    t.add(s(0x0d, 100, 60_000));
    expect(t.totals().km).toBe(0);
    expect(t.totals().per100).toBeNull();
  });
});

describe('0 to 100', () => {
  it('times a steady 10 km/h per second pull', () => {
    const t = new SprintTimer();
    for (let ms = 0; ms <= 1000; ms += 200) t.add(s(0x0d, 0, ms));
    for (let ms = 1200; t.state !== 'done' && ms < 20_000; ms += 200) t.add(s(0x0d, Math.floor((ms - 1000) / 100), ms));
    expect(Math.abs(t.seconds! - 10)).toBeLessThanOrEqual(t.margin!);
  });
  it('waits for a stop, and gives up if the car stops again', () => {
    const t = new SprintTimer();
    t.add(s(0x0d, 40, 0));
    expect(t.state).toBe('waiting-stop');
    t.add(s(0x0d, 0, 200));
    expect(t.state).toBe('ready');
    t.add(s(0x0d, 5, 400));
    expect(t.state).toBe('running');
    t.add(s(0x0d, 0, 600));
    expect(t.state).toBe('aborted');
  });
});

describe('code history', () => {
  const abs = LEXUS_MODULES.find((m) => m.id === '7B0')!;
  const rep = (...codes: string[]): ModuleReport => ({ module: abs, status: 'read', codes: codes.map((code) => ({ code, kind: 'stored', domain: 'C' }) as any), exchange: [] });
  it('new, then seen, then back after a proven clear', () => {
    const a = recordScan({}, [rep('C1241')], 1);
    expect(a.notes['7B0/C1241']).toEqual({ kind: 'new' });
    const b = recordScan(a.history, [rep('C1241')], 2);
    expect(b.notes['7B0/C1241']).toEqual({ kind: 'seen', since: 1 });
    const cleared = recordClears(b.history, [rep('C1241')], [{ module: abs, outcome: 'cleared', before: 1, after: rep(), detail: '', exchange: [] }], 3);
    expect(recordScan(cleared, [rep('C1241')], 4).notes['7B0/C1241']).toEqual({ kind: 'back', since: 3 });
  });
  it('a clear without proof is not remembered as cleared', () => {
    const a = recordScan({}, [rep('C1241')], 1);
    const h = recordClears(a.history, [rep('C1241')], [{ module: abs, outcome: 'unverified', before: 1, detail: '', exchange: [] }], 2);
    expect(h['7B0/C1241'].cleared).toBeUndefined();
  });
});

describe('quick gauges', () => {
  it('visits other modules only now and then, and never while timing', async () => {
    const t = new FakeElm(lexusIs300());
    const o = new ObdSession(t, { extrasGapMs: 60_000 });
    await o.start();
    o.setExtras(new ExtrasPoller());
    o.pollEverything();
    await o.pollOnce();
    t.sent = [];
    await o.pollOnce();
    expect(t.sent.filter((c) => c.startsWith('21') || c.startsWith('ATSH'))).toEqual([]);
    o.setFocus([0x0d]);
    t.sent = [];
    await o.pollOnce();
    expect(t.sent.map((c) => c.slice(0, 4))).toEqual(['010D']);
    await o.stop();
  });
});
