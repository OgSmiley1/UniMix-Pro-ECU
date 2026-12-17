import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObdSession, LinkStatus } from '../lib/obd/session';
import { FakeElm, lexusIs300 } from './helpers/fake-elm';
import { EnhancedPoller, enhancedKey } from '../lib/obd/enhanced';
import { TOYOTA_21_PIDS } from '../lib/obd/toyota';

const POLL = [0x0c, 0x0d, 0x11, 0x04, 0x0e, 0x10, 0x0b, 0x05, 0x0f, 0x06, 0x07, 0x08, 0x09, 0x42, 0x2f, 0x46, 0x5c, 0x33, 0x1f];

afterEach(() => {
  vi.useRealTimers();
});

describe('ObdSession on the Lexus IS 300 (3GR-FE) replies', () => {
  it('discovers supported PIDs and polls only those', async () => {
    const t = new FakeElm(lexusIs300());
    const s = new ObdSession(t);
    await s.start();
    s.setPollingPids(POLL);
    expect(s.summary.supported).toEqual([0x01, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0c, 0x0d, 0x0e, 0x0f, 0x10, 0x11, 0x13, 0x15, 0x19, 0x1c, 0x1f, 0x20]);
    // No MAP (0x0B), no control-module voltage (0x42), no fuel level, ambient, oil or baro on this car.
    expect(s.activePids).not.toContain(0x0b);
    expect(s.activePids).not.toContain(0x42);
    expect(s.activePids).not.toContain(0x2f);
    expect(s.activePids.sort((a, b) => a - b)).toEqual([0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0c, 0x0d, 0x0e, 0x0f, 0x10, 0x11, 0x1f]);
    expect(s.summary.protocol).toBe('ISO 15765-4 CAN 11/500');
    await s.stop();
  });

  it('switches to the engine-only "expect one reply" fast path', async () => {
    const t = new FakeElm(lexusIs300());
    const s = new ObdSession(t);
    await s.start();
    expect(s.summary.fastPath).toBe(true);
    expect(t.header).toBe('7E0');
    s.setPollingPids(POLL);
    t.sent = [];
    await s.pollOnce();
    // Mode 01 requests carry the "1" suffix so the adapter returns at once.
    expect(t.sent).toContain('010C1');
    expect(t.sent.filter((c) => /^01/.test(c)).every((c) => c.length === 5)).toBe(true);
    await s.stop();
  });

  it('reads every fast PID each round and rotates the slow tier', async () => {
    const t = new FakeElm(lexusIs300());
    const s = new ObdSession(t);
    await s.start();
    s.setPollingPids(POLL);
    const seen = new Map<number, number>();
    for (let i = 0; i < 4; i++) {
      for (const r of await s.pollOnce()) seen.set(r.pid, (seen.get(r.pid) ?? 0) + 1);
    }
    for (const fast of [0x0c, 0x0d, 0x11, 0x04, 0x0e, 0x10]) expect(seen.get(fast)).toBe(4);
    // 7 slow PIDs, 2 per round → each slow PID about once in 4 rounds.
    for (const slow of [0x05, 0x0f, 0x06, 0x07]) expect(seen.get(slow)).toBeGreaterThanOrEqual(1);
    expect(seen.get(0x05)!).toBeLessThan(4);
    const rpm = (await s.pollOnce()).find((r) => r.pid === 0x0c)!;
    expect(rpm.value).toBe(800);
    await s.stop();
  });

  it('reads DTCs functionally (engine + gearbox) and ignores the 7F 0A 11 "not supported" reply', async () => {
    const t = new FakeElm(lexusIs300());
    const s = new ObdSession(t);
    await s.start();
    const d = await s.readAllDtcs();
    // His real car: no codes. The old app turned 4300 / 7F0A11 into fake codes.
    expect(d.stored).toEqual([]);
    expect(d.pending).toEqual([]);
    expect(d.permanent).toEqual([]);
    // Header back on the engine for live polling.
    expect(t.header).toBe('7E0');
    expect(t.sent).toContain('ATSH7DF');
    await s.stop();
  });
});

describe('disconnect detection and reconnect', () => {
  it('goes reconnecting when the link drops, backs off, then comes back live', async () => {
    vi.useFakeTimers();
    const t = new FakeElm(lexusIs300());
    const s = new ObdSession(t, { backoffMs: [1000, 2000, 4000] });
    const states: LinkStatus[] = [];
    s.on('link', (l) => states.push(l));
    await s.start();
    expect(s.link.state).toBe('live');
    t.refuseConnect = true;
    t.drop();
    expect(s.link.state).toBe('reconnecting');
    expect(s.link.attempt).toBe(1);
    await vi.advanceTimersByTimeAsync(1000); // attempt 1 fails
    expect(s.link.state).toBe('reconnecting');
    expect(s.link.attempt).toBe(2);
    t.refuseConnect = false;
    await vi.advanceTimersByTimeAsync(2000); // attempt 2 succeeds
    expect(s.link.state).toBe('live');
    expect(t.connects).toBe(2);
    expect(states.map((x) => `${x.state}:${x.attempt}`)).toEqual(['live:0', 'reconnecting:1', 'reconnecting:2', 'live:0']);
    await s.stop();
  });

  it('uses exponential backoff and gives up after maxAttempts', async () => {
    vi.useFakeTimers();
    const t = new FakeElm(lexusIs300());
    const s = new ObdSession(t, { backoffMs: [1000, 2000, 4000, 8000], maxAttempts: 3 });
    const delays: number[] = [];
    s.on('link', (l) => {
      if (l.state === 'reconnecting' && l.nextRetryAt) delays.push(l.nextRetryAt - Date.now());
    });
    await s.start();
    t.refuseConnect = true;
    t.drop();
    await vi.advanceTimersByTimeAsync(1000 + 2000 + 4000 + 10);
    expect(delays).toEqual([1000, 2000, 4000]);
    expect(s.link.state).toBe('disconnected');
    // Manual Reconnect still works after giving up.
    t.refuseConnect = false;
    expect(await s.reconnectNow()).toBe(true);
    expect(s.link.state).toBe('live');
    await s.stop();
  });

  it('treats rounds with no answers as a lost link', async () => {
    let dead = false;
    const base = lexusIs300();
    const t = new FakeElm((cmd, f) => (dead && /^01/.test(cmd) ? 'NO DATA' : base(cmd, f)));
    const s = new ObdSession(t, { deadRounds: 2, backoffMs: [60_000] });
    await s.start();
    s.setPollingPids(POLL);
    await s.pollOnce();
    expect(s.link.state).toBe('live');
    dead = true;
    await s.pollOnce();
    expect(s.link.state).toBe('live');
    await s.pollOnce();
    expect(s.link.state).toBe('reconnecting');
    await s.stop();
    expect(s.link.state).toBe('disconnected');
  });
});

describe('Toyota Mode 21 enhanced PIDs', () => {
  it('drops PIDs the ECU rejects and keeps polling the rest', async () => {
    const t = new FakeElm(lexusIs300({ mode21: new Set([0x01, 0x05]) }));
    const s = new ObdSession(t);
    await s.start();
    const poller = new EnhancedPoller();
    const results = [];
    for (const def of TOYOTA_21_PIDS) results.push(await poller.read(s.elm, def));
    expect(poller.status.get(enhancedKey({ mode: 0x21, pid: 0x01 }))).toBe('ok');
    expect(poller.status.get(enhancedKey({ mode: 0x21, pid: 0x05 }))).toBe('ok');
    expect(poller.status.get(enhancedKey({ mode: 0x21, pid: 0x09 }))).toBe('unsupported');
    expect(poller.supportedCount).toBe(2);
    expect(poller.active.map((d) => d.pid).sort()).toEqual([0x01, 0x05]);
    // Asked once each; unsupported ones are never asked again.
    t.sent = [];
    for (let i = 0; i < 6; i++) await poller.next(s.elm, 1);
    expect(t.sent.filter((c) => c.startsWith('21')).sort()).toEqual(['2101', '2101', '2101', '2105', '2105', '2105']);
    await s.stop();
  });

  it('addresses the engine directly even when the session is on the functional header', async () => {
    const t = new FakeElm(lexusIs300({ mode21: new Set([0x01]) }));
    const s = new ObdSession(t);
    await s.start();
    await s.elm.setHeader('7DF');
    const poller = new EnhancedPoller();
    const r = await poller.read(s.elm, TOYOTA_21_PIDS.find((d) => d.pid === 0x01)!);
    expect(r).not.toBeNull();
    expect(r!.pid).toBe(0x2101);
    expect(t.header).toBe('7DF');
    await s.stop();
  });

  it('falls back silently when the ECU answers nothing at all', async () => {
    const t = new FakeElm(lexusIs300());
    const s = new ObdSession(t);
    await s.start();
    s.enableEnhanced(new EnhancedPoller());
    s.setPollingPids(POLL);
    for (let i = 0; i < 12; i++) await s.pollOnce();
    expect(s.enhancedPoller!.active.length).toBe(0);
    expect(s.link.state).toBe('live');
    await s.stop();
  });
});

describe('Mode 02 freeze frame', () => {
  it('returns null when no freeze frame is stored (7F 02 12)', async () => {
    const t = new FakeElm(lexusIs300());
    const s = new ObdSession(t);
    await s.start();
    expect(await s.readFreezeFrame()).toBeNull();
    await s.stop();
  });

  it('reads the triggering DTC and the stored values', async () => {
    const t = new FakeElm(lexusIs300({ freezeFrame: true }));
    const s = new ObdSession(t);
    await s.start();
    const ff = await s.readFreezeFrame();
    expect(ff).not.toBeNull();
    expect(ff!.dtc).toBe('P0171');
    const by = Object.fromEntries(ff!.values.map((v) => [v.pid, v.value]));
    expect(by[0x05]).toBe(90); // 0x82 - 40
    expect(by[0x0c]).toBe(2000); // 0x1F40 / 4
    expect(by[0x0d]).toBe(80);
    expect(Math.round(by[0x06] as number)).toBe(25); // (0xA0-128)*100/128
    expect(t.sent).toContain('020C00');
    await s.stop();
  });
});

describe('Mode 04 clear', () => {
  it('refuses without confirmation', async () => {
    const t = new FakeElm(lexusIs300());
    const s = new ObdSession(t);
    await s.start();
    await expect(s.clearDtcsWithConfirm(false)).rejects.toThrow('not confirmed');
    expect(t.sent).not.toContain('04');
    await s.stop();
  });
});
