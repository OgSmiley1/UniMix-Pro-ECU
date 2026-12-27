import { afterEach, describe, expect, it, vi } from 'vitest';
import { exportCsv } from '../lib/logging/store';
import { Elm327 } from '../lib/obd/elm327';
import { LEXUS_MODULES, readModule } from '../lib/obd/modules';
import { FakeElm, canLines, lexusIs300 } from './helpers/fake-elm';

/** Regressions seen on the real car and phone. */
const module = (id: string) => LEXUS_MODULES.find((m) => m.id === id)!;
afterEach(() => vi.unstubAllGlobals());

describe('saving and sharing on Android', () => {
  // Android's WebView rejects a bridge method called without its object.
  const bridge = {
    saveFile(this: unknown, name: string) {
      if (this !== bridge) throw new Error("Java bridge method can't be invoked on a non-injected object");
      return JSON.stringify({ ok: true, value: { where: `Downloads/${name}` } });
    },
    shareFile(this: unknown) {
      if (this !== bridge) throw new Error("Java bridge method can't be invoked on a non-injected object");
      return JSON.stringify({ ok: true, value: { where: 'share sheet' } });
    },
  };
  it('calls the bridge on its own object', () => {
    vi.stubGlobal('window', { AndroidBluetoothNative: bridge });
    expect(exportCsv('a.csv', 'x', 'save')).toEqual({ ok: true, where: 'Downloads/a.csv' });
    expect(exportCsv('a.csv', 'x', 'share')).toEqual({ ok: true, where: 'share sheet' });
  });
  it('reports a failure instead of doing nothing', () => {
    vi.stubGlobal('window', { AndroidBluetoothNative: { saveFile: () => { throw new Error('disk full'); } } });
    expect(exportCsv('a.csv', 'x', 'save')).toEqual({ ok: false, where: 'disk full' });
  });
});

describe('codes stay with the computer that sent them', () => {
  const gearbox = canLines('7E9', '5302' + '0761' + '2714');

  it('does not give the gearbox reply to the climate control', async () => {
    const car = lexusIs300();
    const t = new FakeElm((c, f) => (f.header === '7C4' && !c.startsWith('AT') ? gearbox : car(c, f)));
    const elm = new Elm327(t);
    await elm.open();
    const r = await readModule(elm, module('7C4'));
    expect(r.codes).toEqual([]);
    expect(r.status).toBe('silent');
  });

  it('asks again when another computer answers late, and keeps its own answer', async () => {
    const car = lexusIs300();
    let first = true;
    const t = new FakeElm((c, f) => {
      if (f.header !== '7B0' || c.startsWith('AT')) return car(c, f);
      if (c !== '13') return 'NO DATA';
      if (first) return (first = false), gearbox;
      return canLines('7B8', '5301' + '5241');
    });
    const elm = new Elm327(t);
    await elm.open();
    expect((await readModule(elm, module('7B0'))).codes.map((d) => d.code)).toEqual(['C1241']);
  });

  it('gives the gearbox the full reply time', async () => {
    const t = new FakeElm(lexusIs300());
    const elm = new Elm327(t);
    await elm.open();
    await elm.negotiate();
    await elm.enableFastPath();
    t.sent = [];
    await readModule(elm, module('7E1'));
    expect(t.sent.indexOf('ATAT0')).toBeGreaterThan(-1);
    expect(t.sent.indexOf('ATAT0')).toBeLessThan(t.sent.indexOf('03'));
  });
});
