import { readFileSync, readdirSync } from 'node:fs';
import { transformSync } from 'esbuild';
import { describe, expect, it } from 'vitest';

/** The PRO web code is edited in its built form, so nothing else would catch a slip. */
const dir = 'autiq-pro/web/assets/';
const file = readdirSync(dir).find((f) => f.endsWith('.js'))!;
const code = readFileSync(dir + file, 'utf8');

describe('PRO web code', () => {
  it('parses, so the app can start (0.5.3 declared one function twice)', () => {
    expect(() => transformSync(code, { format: 'esm', loader: 'js' })).not.toThrow();
  });
  it('is the file the page loads', () => {
    expect(readFileSync('autiq-pro/web/index.html', 'utf8')).toContain(file);
  });
  it('calls Android save and share on the bridge object', () => {
    expect(code).not.toMatch(/\([^()]*\?\w\.saveFile:\w\.shareFile\)\(/);
  });
});

/** Run a slice of the built code on its own. */
const slice = (from: string, to: string) => code.slice(code.indexOf(from), code.indexOf(to, code.indexOf(from)));
const health = new Function(
  'const aqFreshMs=12000;' + slice('function aqFresh(', 'function aqCleanText') + slice('const Ye=', 'const vm=') + slice('const vm=', 'function $g(') + 'return {Fg,aqFresh,vm};',
)() as { Fg: (r: Record<number, unknown>, v: unknown) => { key: string }[]; aqFresh: (r: unknown, now?: number) => boolean; vm: unknown };
const reading = (pid: number, value: number, age = 0) => ({ pid, value, ok: true, ts: Date.now() - age });
const set = (...r: ReturnType<typeof reading>[]) => Object.fromEntries(r.map((x) => [x.pid, x]));

describe('PRO faults seen on the car', () => {
  it('keeps slow readings on screen between polls, but not stale rpm', () => {
    expect(health.aqFresh(reading(5, 91, 30000))).toBe(true);
    expect(health.aqFresh(reading(12, 1500, 30000))).toBe(false);
  });
  it('does not call it idle when the speed is unknown', () => {
    const r = set(reading(12, 1426), reading(5, 91));
    expect(health.Fg(r, health.vm).map((n) => n.key)).not.toContain('idle');
    expect(health.Fg({ ...r, 13: reading(13, 0) }, health.vm).map((n) => n.key)).toContain('idle');
  });
  it('compares the two banks only when all four trims were read together', () => {
    const base = [reading(12, 2200), reading(6, -1), reading(7, -14), reading(9, -12)];
    const keys = (...more: ReturnType<typeof reading>[]) => health.Fg(set(...base, ...more), health.vm).map((n) => n.key);
    expect(keys()).not.toContain('bankdiff');
    expect(keys(reading(8, 12, 45000))).not.toContain('bankdiff');
    expect(keys(reading(8, 12))).toContain('bankdiff');
  });
  it('has no Toyota readings that decode to nonsense on this car', () => {
    for (const key of ['VLOAD', 'BATA', 'ODO']) expect(code).not.toContain(`"${key}","`);
  });
});
