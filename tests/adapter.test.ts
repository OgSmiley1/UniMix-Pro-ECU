import { afterEach, describe, expect, it, vi } from 'vitest';
import { Elm327, parseFrames, splitReply } from '../lib/obd/elm327';
import { discoverSupportedPids } from '../lib/obd/modes';
import { ObdSession } from '../lib/obd/session';
import { FakeElm, canLines, lexusIs300 } from './helpers/fake-elm';

afterEach(() => void vi.useRealTimers());

describe('adapter replies that used to be lost', () => {
  it('"SEARCHING..." in front of data is not an error', async () => {
    const car = lexusIs300();
    const t = new FakeElm((c, f) => (c === '0100' ? 'SEARCHING...\r' + car(c, f) : car(c, f)));
    const elm = new Elm327(t);
    await elm.open();
    const r = await elm.send('0100');
    expect(r.error).toBeUndefined();
    expect(r.frames[0].service).toBe(0x41);
    expect(splitReply('SEARCHING...7E8064100BF9FA893').lines).toEqual(['7E8064100BF9FA893']);
  });

  it('real failures are still failures', () => {
    expect(splitReply('SEARCHING...\rUNABLE TO CONNECT').error).toBe('UNABLE TO CONNECT');
    expect(splitReply('BUS INIT: ...ERROR').error).toBe('BUS INIT: ERROR');
    expect(splitReply('NO DATA').error).toBe('NO DATA');
    expect(splitReply('?').error).toBe('?');
  });

  it('reads the replies this car gave with headers off', () => {
    const [a, b] = parseFrames('4100BF9FA893\r410098188013', true, 0x01);
    expect([a.service, a.pid, a.data]).toEqual([0x41, 0x00, [0xbf, 0x9f, 0xa8, 0x93]]);
    expect(b.data).toEqual([0x98, 0x18, 0x80, 0x13]);
    expect(parseFrames('410C0BF3', true, 0x01)[0].data).toEqual([0x0b, 0xf3]);
    expect(parseFrames('7F0A11', true, 0x0a)[0].service).toBe(0x7f);
  });

  it('joins a headers-off multi-line reply', () => {
    const f = parseFrames('014\r0:490201314731\r1:4A433534343452\r2:37323532333637', true, 0x09);
    expect(f).toHaveLength(1);
    expect(f[0].raw).toHaveLength(20);
  });

  it('joins replies longer than 15 frames and drops one with a missing frame', () => {
    const payload = '6101' + Array.from({ length: 130 }, (_, i) => (i % 256).toString(16).padStart(2, '0')).join('').toUpperCase();
    const lines = canLines('7E8', payload);
    const f = parseFrames(lines, true, 0x21);
    expect(f[0].data).toEqual(Array.from({ length: 130 }, (_, i) => i));
    const broken = lines.split('\r').filter((_, i) => i !== 3).join('\r');
    expect(parseFrames(broken, true, 0x21)).toHaveLength(0);
  });

  it('waits for the real answer after "still working" (7F xx 78)', () => {
    const f = parseFrames('7B8037F1378\r7B8055301234512', true, 0x13);
    expect(f).toHaveLength(1);
    expect(f[0].service).toBe(0x53);
  });

  it('a late reply never lands on the next command', async () => {
    vi.useFakeTimers();
    const car = lexusIs300();
    let slow = false;
    const t = new FakeElm((c, f) => (slow && c === '010C' ? null : car(c, f)));
    const elm = new Elm327(t);
    await elm.open();
    slow = true;
    const first = elm.send('010C', { timeoutMs: 1000 }).catch((e: Error) => e.message);
    const second = elm.send('0105');
    await vi.advanceTimersByTimeAsync(1100);
    expect(await first).toMatch(/Timeout/);
    expect(t.sent).not.toContain('0105');
    t.push('7E804410C0C80\r\r>'); // the answer to 010C, too late
    await vi.advanceTimersByTimeAsync(10);
    expect((await second).frames[0].pid).toBe(0x05);
  });
});

describe('finding the car', () => {
  it('uses the engine list when the gearbox answers first, so airflow is kept', async () => {
    const t = new FakeElm((c) => (c === '0100' ? '7E906410098188013\r7E8064100BF9FA892' : c.startsWith('AT') ? 'OK' : 'NO DATA'));
    const elm = new Elm327(t);
    await elm.open();
    expect(await discoverSupportedPids(elm)).toContain(0x10);
  });

  it('tries every protocol by hand when automatic search fails', async () => {
    let protocol = '0';
    const car = lexusIs300();
    const t = new FakeElm((c, f) => {
      if (c.startsWith('ATSP')) protocol = c.slice(4);
      if (/^01/.test(c)) return protocol === '8' ? car(c, f) : 'UNABLE TO CONNECT';
      return car(c, f);
    });
    const s = new ObdSession(t);
    await s.start();
    expect(s.summary.protocol).toBe('ISO 15765-4 CAN 11/250');
    expect(s.summary.supported).toContain(0x10);
    expect(t.sent.filter((c) => c.startsWith('ATSP'))).toEqual(['ATSP0', 'ATSP0', 'ATSP6', 'ATSP8']);
    await s.stop();
  });

  it('works on an older K-line car', async () => {
    let protocol = '0';
    const t = new FakeElm((c) => {
      if (c === 'ATZ' || c === 'ATI') return 'ELM327 v1.5';
      if (c === 'ATRV') return '12.4V';
      if (c.startsWith('ATSP')) protocol = c.slice(4);
      if (c.startsWith('AT')) return 'OK';
      if (protocol !== '3') return 'BUS INIT: ...ERROR';
      if (c === '0100') return 'BUS INIT: OK\r486B104100BE3FA811C9';
      if (c === '0110') return '486B1041100190AB';
      if (c === '03') return '486B104301710000000000';
      return 'NO DATA';
    });
    const s = new ObdSession(t, { settleMs: 0 });
    await s.start();
    expect(s.summary.protocol).toBe('ISO 9141-2');
    s.pollEverything();
    const maf = (await s.pollOnce()).find((r) => r.pid === 0x10)!;
    expect(maf.value).toBe(4);
    const [engine] = await s.scanModules();
    expect(engine.module.name).toBe('Engine');
    expect(engine.codes.map((c) => c.code)).toEqual(['P0171']);
    await s.stop();
  });

  it('stays connected and says so when the ignition is off', async () => {
    const car = lexusIs300();
    const t = new FakeElm((c, f) => (/^0/.test(c) ? 'UNABLE TO CONNECT' : car(c, f)));
    const s = new ObdSession(t);
    const warnings: string[] = [];
    s.on('warning', (w) => warnings.push(w));
    await s.start();
    expect(warnings.join()).toMatch(/ignition ON/);
    expect(s.summary.voltage).toBeCloseTo(13.1);
    await s.stop();
  });

  it('can be told which protocol to use', async () => {
    const t = new FakeElm(lexusIs300());
    const s = new ObdSession(t);
    await s.start();
    t.sent = [];
    expect(await s.useProtocol('ISO 15765-4 CAN 11/500')).toBe(true);
    expect(t.sent.filter((c) => c.startsWith('ATSP'))).toEqual(['ATSP6']);
    await s.stop();
  });
});
