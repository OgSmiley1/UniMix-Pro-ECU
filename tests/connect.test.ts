import { afterEach, describe, expect, it, vi } from 'vitest';
import { Elm327 } from '../lib/obd/elm327';
import { LEXUS_MODULES, ModuleReport, clearModule, readModule } from '../lib/obd/modules';
import { ObdSession } from '../lib/obd/session';
import { FakeElm, lexusIs300, withModules } from './helpers/fake-elm';

const module = (id: string) => LEXUS_MODULES.find((m) => m.id === id)!;
afterEach(() => vi.useRealTimers());

async function ready(t: FakeElm) {
  const elm = new Elm327(t);
  await elm.open();
  await elm.negotiate();
  await elm.enableFastPath();
  t.sent = [];
  return elm;
}

describe('ignition off', () => {
  it('carries on by itself when the key is turned, on the same Bluetooth link', async () => {
    let on = false;
    const car = lexusIs300();
    const t = new FakeElm((c, f) => (/^0/.test(c) && !on ? 'UNABLE TO CONNECT' : car(c, f)));
    const s = new ObdSession(t, { knockMs: 5 });
    await s.start();
    expect(s.link.state).toBe('waiting');
    on = true;
    await vi.waitFor(() => expect(s.link.state).toBe('live'));
    expect(s.summary.supported).toContain(0x10);
    expect(t.connects).toBe(1);
    await s.stop();
  });

  it('makes a new connection when the adapter itself stops answering', async () => {
    let gone = false;
    const car = lexusIs300();
    const t = new FakeElm((c, f) => (gone ? null : /^0/.test(c) ? 'NO DATA' : car(c, f)));
    const s = new ObdSession(t, { knockMs: 5, backoffMs: [60_000] });
    await s.start();
    gone = true;
    await vi.waitFor(() => expect(s.link.state).toBe('reconnecting'), { timeout: 4500 });
    await s.stop();
  });
});

describe('adapter start', () => {
  it('survives an adapter that never answers a full reset', async () => {
    vi.useFakeTimers();
    const car = lexusIs300();
    const t = new FakeElm((c, f) => (c === 'ATZ' ? null : car(c, f)));
    const s = new ObdSession(t);
    const started = s.start();
    await vi.advanceTimersByTimeAsync(10_000);
    await started;
    expect(s.link.state).toBe('live');
    await s.stop();
  });
  it('tries the protocol that worked last time first', async () => {
    const t = new FakeElm(lexusIs300());
    const s = new ObdSession(t, { hint: 'ISO 15765-4 CAN 11/500' });
    await s.start();
    expect(t.sent.filter((c) => c.startsWith('ATSP'))).toEqual(['ATSP0', 'ATSP6']);
    await s.stop();
  });
  it('drops engine-only requests before searching protocols again', async () => {
    const t = new FakeElm(lexusIs300());
    const elm = await ready(t);
    await elm.negotiate();
    expect(t.sent.slice(0, 5)).toEqual(['ATD', 'ATE0', 'ATL0', 'ATS0', 'ATH1']);
    expect(t.sent).toContain('0100');
    expect(elm.currentHeader).toBe('7DF');
  });
});

describe('reaching modules', () => {
  it('gives other modules the full reply time, then goes back to quick', async () => {
    const t = new FakeElm(withModules(lexusIs300(), { '7B0': (c) => (c === '13' ? '5300' : null) }));
    const elm = await ready(t);
    await readModule(elm, module('7B0'));
    expect(t.sent.indexOf('ATAT0')).toBeLessThan(t.sent.indexOf('13'));
    expect(t.sent.filter((c) => c.startsWith('ATAT')).at(-1)).toBe('ATAT2');
  });

  it('reaches the body computer on an adapter without extended addressing', async () => {
    const car = lexusIs300();
    let raw = false;
    const t = new FakeElm((c, f) => {
      if (c.startsWith('ATCEA') || c.startsWith('ATTA') || c.startsWith('ATFC')) return '?';
      if (c === 'ATCAF0') raw = true;
      if (c === 'ATCAF1') raw = false;
      if (f.header === '750' && !c.startsWith('AT')) return raw && f.rx === '758' && c === '4001130000000000' ? '7584004530191420000'.slice(0, 19) : 'NO DATA';
      return car(c, f);
    });
    const elm = await ready(t);
    const r = await readModule(elm, module('750:40'));
    expect(r.status).toBe('read');
    expect(r.codes.map((c) => c.code)).toEqual(['B1142']);
    expect(raw).toBe(false);
    expect((await elm.pid(1, 0x0c)).frames[0].data).toEqual([0x0c, 0x80]);
  });

  it('asks again after line noise and after "busy"', async () => {
    const replies = ['CAN ERROR', '7B8037F1321', '7B8045301' + '5241'];
    const car = lexusIs300();
    const t = new FakeElm((c, f) => (f.header === '7B0' && c === '13' ? replies.shift()! : car(c, f)));
    const r = await readModule(await ready(t), module('7B0'));
    expect(r.codes.map((c) => c.code)).toEqual(['C1241']);
  });

  it('opens the diagnostic session only when a clear is refused for lack of one', async () => {
    let session = false;
    let codes = '901500' + '09';
    const t = new FakeElm(withModules(lexusIs300(), {
      '780': (c) => {
        if (c === '1902FF') return '5902FF' + codes;
        if (c === '1003') return (session = true), '5003003201F4';
        if (c === '14FFFFFF') return session ? ((codes = ''), '54') : '7F147F';
        return `7F${c.slice(0, 2)}11`;
      },
    }));
    const elm = await ready(t);
    const before: ModuleReport = await readModule(elm, module('780'));
    expect(t.sent).not.toContain('1003');
    expect((await clearModule(elm, before, 0)).outcome).toBe('cleared');
  });

  it('never repeats a clear after line noise', async () => {
    const t = new FakeElm(withModules(lexusIs300(), { '780': (c) => (c === '1902FF' ? '5902FF90150009' : `7F${c.slice(0, 2)}11`) }));
    const elm = await ready(t);
    const before = await readModule(elm, module('780'));
    const old = t.handler;
    t.handler = (c, f) => (c === '14FFFFFF' ? 'CAN ERROR' : old(c, f));
    await clearModule(elm, before, 0);
    expect(t.sent.filter((c) => c === '14FFFFFF')).toHaveLength(1);
  });
});
