import { describe, expect, it } from 'vitest';
import { ObdSession } from '../lib/obd/session';
import { ExtraReading, ExtrasPoller, TOYOTA_READINGS, toyotaKey, validateReading } from '../lib/obd/extras';
import { LEXUS_MODULES } from '../lib/obd/modules';
import { dtcsFromEnhanced, describeDtc } from '../lib/obd/dtc';
import { compileFormula } from '../lib/obd/formula';
import { FakeElm, lexusIs300, withModules } from './helpers/fake-elm';

const start = async (modules: Parameters<typeof withModules>[1]) => {
  const t = new FakeElm(withModules(lexusIs300(), modules));
  const s = new ObdSession(t, { settleMs: 0, extrasGapMs: 0 });
  await s.start();
  return { t, s };
};
const only = (...ids: string[]) => LEXUS_MODULES.filter((m) => ids.includes(m.id));

describe('reading codes from every module', () => {
  it('finds codes in brakes, airbags and body, each in its own dialect', async () => {
    const { t, s } = await start({
      '7B0': (c) => (c === '13' ? '5312345241' : c === '3E' ? '7E' : '7F' + c.slice(0, 2) + '11'),
      '780': (c) => (c === '1902FF' ? '5902FF901500091C020050' : '7F' + c.slice(0, 2) + '11'),
      '750:40': (c) => (c === '1800FF00' ? '580191422D' : '7F' + c.slice(0, 2) + '11'),
    });
    const r = await s.scanModules();
    const by = Object.fromEntries(r.map((x) => [x.module.id, x]));
    expect(by['7B0'].codes.map((c) => c.code)).toEqual(['P1234', 'C1241']);
    expect(by['780'].codes.map((c) => c.code)).toEqual(['B1015']);
    expect(by['750:40'].codes.map((c) => c.code)).toEqual(['B1142']);
    expect(by['7E0'].status).toBe('read');
    expect(by['7E0'].codes).toEqual([]);
    expect(by['7C4'].status).toBe('silent');
    // Adapter is back on the engine and live readings still work.
    expect([t.header, t.rx, t.sub]).toEqual(['7E0', '', '']);
    s.pollEverything();
    expect((await s.pollOnce()).find((x) => x.pid === 0x10)!.value).toBe(4);
    await s.stop();
  });

  it('says so when a module is there but refuses', async () => {
    const { s } = await start({ '7C0': (c) => '7F' + c.slice(0, 2) + '11' });
    const [r] = await s.scanModules(only('7C0'));
    expect(r.status).toBe('refused');
    expect(r.exchange.length).toBeGreaterThan(0);
    await s.stop();
  });

  it('the full search finds a module that is not on the list', async () => {
    const { s } = await start({ '7D2': (c) => (c === '3E' ? '7E' : c === '13' ? '53C100' : null) });
    const r = await s.searchAllModules();
    expect(r.map((x) => x.module.tx)).toEqual(['7D2']);
    expect(r[0].codes[0].code).toBe('U0100');
    await s.stop();
  });

  it('live polling waits while a scan runs', async () => {
    const { t, s } = await start({ '7B0': (c) => (c === '13' ? '5300' : null) });
    s.pollEverything();
    t.sent = [];
    const scan = s.scanModules(only('7B0'));
    const poll = s.pollOnce();
    await Promise.all([scan, poll]);
    const restored = t.sent.lastIndexOf('ATSH7E0');
    expect(t.sent.findIndex((c) => /^01/.test(c))).toBeGreaterThan(restored);
    await s.stop();
  });
});

describe('clearing codes', () => {
  const faulty = (clears: boolean, answer = '54') => {
    let codes = '5241';
    return (c: string) => {
      if (c === '13') return codes ? '53' + codes : '5300';
      if (c.startsWith('14')) {
        if (clears && answer === '54') codes = '';
        return answer;
      }
      return '7F' + c.slice(0, 2) + '11';
    };
  };

  it('needs confirmation', async () => {
    const { t, s } = await start({});
    await expect(s.clearModules(false, [])).rejects.toThrow('not confirmed');
    expect(t.sent).not.toContain('04');
    await s.stop();
  });

  it('clears a brake code and proves it by reading again', async () => {
    const { s } = await start({ '7B0': faulty(true) });
    const [c] = await s.clearModules(true, await s.scanModules(only('7B0')));
    expect(c.outcome).toBe('cleared');
    expect(c.before).toBe(1);
    expect(c.after!.codes).toEqual([]);
    await s.stop();
  });

  it('does not claim success when the code comes back', async () => {
    const { s } = await start({ '7B0': faulty(false) });
    const [c] = await s.clearModules(true, await s.scanModules(only('7B0')));
    expect(c.outcome).toBe('came-back');
    expect(c.after!.codes[0].code).toBe('C1241');
    await s.stop();
  });

  it('explains a refusal and does not try other clear requests', async () => {
    const { t, s } = await start({ '7B0': faulty(false, '7F1422') });
    const [c] = await s.clearModules(true, await s.scanModules(only('7B0')));
    expect(c.outcome).toBe('refused');
    expect(c.detail).toMatch(/engine OFF/);
    expect(t.sent.filter((x) => x.startsWith('14'))).toEqual(['14']);
    await s.stop();
  });

  it('clears the engine with service 04 even when no code is listed', async () => {
    let cleared = 0;
    const { s } = await start({ '7E0': (c) => (c === '04' ? (cleared++, '44') : null) });
    const [c] = await s.clearModules(true, await s.scanModules(only('7E0')));
    expect(cleared).toBe(1);
    expect(c.outcome).toBe('cleared');
    await s.stop();
  });

  it('reports silence as no answer', async () => {
    const { s } = await start({ '7E0': (c) => (c === '03' ? '43010171' : null) });
    const [c] = await s.clearModules(true, await s.scanModules(only('7E0')));
    expect(c.outcome).toBe('no-answer');
    await s.stop();
  });
});

describe('extra and custom readings', () => {
  const climate = (c: string) => ({ '2121': '612180', '2122': '612290' })[c] ?? '7F2112';

  it('reads cabin and outside temperature from the climate computer', async () => {
    const { t, s } = await start({ '7C4': climate });
    s.setExtras(new ExtrasPoller(TOYOTA_READINGS.filter((r) => r.tx === '7C4')));
    s.setPollingPids([]);
    const got = Object.fromEntries((await s.pollOnce()).map((x) => [x.pid, x.value]));
    expect(got[toyotaKey('CABIN')]).toBeCloseTo((0x80 * 63.75) / 255 - 6.5, 2);
    expect(got[toyotaKey('OUTSIDE')]).toBeCloseTo((0x90 * 89.25) / 255 - 23.3, 2);
    expect(t.header).toBe('7E0');
    // Refused requests are dropped; the good ones keep going.
    t.sent = [];
    await s.pollOnce();
    expect(t.sent.filter((c) => c.startsWith('21'))).toEqual(['2121', '2122']);
    await s.stop();
  });

  it('decodes airflow out of the long Toyota engine reply', async () => {
    const bytes = ['40', '0032', '0190', '1E', '43', '65', '7E', '0C80', '00', '0100', '28', '00', '00', '00', '00', '30', '00', '05', '00', '0010', '3520'].join('');
    const { s } = await start({ '7E0': (c) => (c === '2101' ? '6101' + bytes : null) });
    s.setPollingPids([]);
    s.setExtras(new ExtrasPoller(TOYOTA_READINGS.filter((r) => r.request === '2101')));
    const got = Object.fromEntries((await s.pollOnce()).map((x) => [x.short, x.value]));
    expect(got.MAF2).toBe(4);
    expect(got.ATM).toBe(101);
    expect(got.VECU).toBeCloseTo(13.6);
    await s.stop();
  });

  it('a reading the user added is polled, and an edited one uses the new formula', async () => {
    const { s } = await start({ '7B0': (c) => (c === '2103' ? '610364646464' : null) });
    const mine: ExtraReading = { key: 0x8000, tx: '7B0', rx: '7B8', request: '2103', short: 'MINE', name: 'My speed', unit: 'mph', formula: 'A*1.28*0.621', min: 0, max: 200, source: 'custom' };
    expect(validateReading(mine)).toBeNull();
    s.setExtras(new ExtrasPoller([mine]));
    s.setPollingPids([0x05]);
    s.setEdits({ 0x05: { name: 'Coolant', unit: '°F', formula: '(A-40)*9/5+32' } });
    const got = Object.fromEntries((await s.pollOnce()).map((x) => [x.pid, x]));
    expect(got[0x8000].value).toBeCloseTo(79.488);
    expect(got[0x05]).toMatchObject({ value: 186.8, unit: '°F', edited: true });
    await s.stop();
  });

  it('refuses live readings that would change the car, and broken formulas', () => {
    const r = { name: 'x', tx: '7E0', rx: '7E8', request: '04', formula: 'A' };
    expect(validateReading(r)).toMatch(/only use requests that read/);
    expect(validateReading({ ...r, request: '2101', formula: 'A+' })).toMatch(/ends too early/);
    expect(validateReading({ ...r, request: '2101', formula: 'alert(1)' })).toBeTruthy();
  });

  it('every built-in Toyota reading is valid', () => {
    for (const r of TOYOTA_READINGS) expect(validateReading(r), r.name).toBeNull();
    expect(new Set(TOYOTA_READINGS.map((r) => r.short)).size).toBe(TOYOTA_READINGS.length);
  });

  it('battery voltage comes from the adapter when the car lacks PID 42', async () => {
    const { s } = await start({});
    s.pollEverything();
    expect((await s.pollOnce()).find((x) => x.pid === 0x42)).toMatchObject({ value: 13.1, source: 'adapter' });
    await s.stop();
  });
});

describe('console', () => {
  it('sends to a chosen module and needs confirmation for anything that writes', async () => {
    const { t, s } = await start({ '7B0': (c) => (c === '2103' ? '610300000000' : c === '3004' ? '7004' : null) });
    const abs = only('7B0')[0];
    expect((await s.sendCommand('2103', abs)).frames[0].service).toBe(0x61);
    await expect(s.sendCommand('3004', abs)).rejects.toThrow(/not confirmed/);
    expect(t.sent).not.toContain('3004');
    expect((await s.sendCommand('3004', abs, true)).frames[0].service).toBe(0x70);
    await s.stop();
  });
  it('pauses live readings after an adapter setting until restored', async () => {
    const { s } = await start({});
    await s.sendCommand('ATST10', undefined, true);
    expect(s.adapterTouched).toBe(true);
    await s.restoreAdapter();
    expect(s.adapterTouched).toBe(false);
    expect(s.summary.fastPath).toBe(true);
    await s.stop();
  });
});

describe('decoding', () => {
  it('Toyota replies with and without a count byte', () => {
    expect(dtcsFromEnhanced([0x53, 0x52, 0x71, 0x52, 0x72, 0x52, 0x73]).map((d) => d.code)).toEqual(['C1271', 'C1272', 'C1273']);
    expect(dtcsFromEnhanced([0x53, 0x01, 0x01, 0x30]).map((d) => d.code)).toEqual(['P0130']);
    expect(dtcsFromEnhanced([0x53, 0x00])).toEqual([]);
  });
  it('formulas: bytes past Z, bits and signed values', () => {
    const b = Array.from({ length: 30 }, (_, i) => i);
    expect(compileFormula('AA*2+Z')(b)).toBe(77);
    expect(compileFormula('{A:7}')([0x80])).toBe(1);
    expect(compileFormula('SIGNED(A)/50')([0xce])).toBe(-1);
    expect(compileFormula('SIGNED(A)')([0x7f])).toBe(127);
    expect(compileFormula('B')([1])).toBeNull();
    expect(() => compileFormula('ABC')).toThrow();
  });
  it('always says something useful about a code', () => {
    expect(describeDtc('P0312')).toBe('Cylinder 12 misfire detected');
    expect(describeDtc('C1999')).toMatch(/brakes/);
  });
});
