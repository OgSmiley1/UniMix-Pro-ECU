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
