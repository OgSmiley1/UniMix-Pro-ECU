import { FakeElm, lexusIs300, withModules } from '../../tests/helpers/fake-elm';
const h2 = (n: number) => (Math.round(n) & 255).toString(16).toUpperCase().padStart(2, '0');
const h4 = (n: number) => h2(n >> 8) + h2(n);
const st: any = { abs: '5241', srs: '901500', body: '9142', eng: '0171' };
const neg = (c: string) => '7F' + c.slice(0, 2) + '11';
const base = lexusIs300();
const t0 = Date.now();
const wave = () => (window as any).__drive ? 0.5 + 0.5 * Math.sin((Date.now() - t0) / 1500) : 0;
const engine = (c: string) => {
  if ((window as any).__off) return null;
  const w = wave();
  if (/^010C/.test(c) && (window as any).__engineOff) return '410C0000';
  if (/^010C/.test(c)) return '410C' + h4((760 + w * 4700) * 4);
  if (/^010D/.test(c)) return '410D' + h2(w * 120);
  if (/^0110/.test(c)) return '4110' + h4((4 + w * 70) * 100);
  if (/^010F/.test(c)) return '410F' + h2(41 + 40);
  if (/^0105/.test(c)) return '4105' + h2(88 + 40);
  if (c === '03') return st.eng ? '4301' + st.eng : '4300';
  if (c === '04') { st.eng = ''; return '44'; }
  if (c === '2101') return '6101' + '40003201901E43657E0C800001002800000000300005000010' + '3520';
  return null;
};
const car = withModules(base, {
  '7E0': engine,
  '7E1': (c) => c === '03' ? (st.gear !== '' ? '430207612714' : '4300') : c === '07' ? '4700' : c === '0A' ? '4A00' : c === '04' ? (st.gear = '', '44') : neg(c),
  '7B0': (c) => c === '13' ? '53' + (st.abs || '00') : c.startsWith('14') ? (st.abs = '', '54') : c === '2103' ? '6103' + '0A0A0A0A' : neg(c),
  '780': (c) => c === '1902FF' ? '5902FF' + (st.srs ? st.srs + '09' : '') : c === '14FFFFFF' ? '54' : neg(c),
  '750:40': (c) => c === '1800FF00' ? (st.body ? '5801' + st.body + '2D' : '5800') : c.startsWith('14') ? '7F1422' : neg(c),
  '7C4': (c) => ({ '2121': '612180', '2122': '6122C8', '13': '5300' } as any)[c] ?? neg(c),
  '7C0': (c) => c === '13' ? '5300' : neg(c),
});
const elm = new FakeElm((c, f) => ((window as any).__off && !c.startsWith('AT') ? 'UNABLE TO CONNECT' : car(c, f)));
const enc = (b: Uint8Array) => Array.from(b).map((x) => x.toString(16).padStart(2, '0')).join('');
elm.onData((b) => setTimeout(() => (window as any).AndroidBluetooth.__emit('data', { hex: enc(b) }), 12));
(window as any).AndroidBluetoothNative = {
  isAvailable: () => true, isEnabled: () => true,
  requestPermissions: () => setTimeout(() => (window as any).AndroidBluetooth.__onPermissionGranted(), 5),
  listPairedDevicesJson: () => JSON.stringify([{ name: 'Car Stereo', address: '00:11:22:33:44:01', bondState: 12, deviceClass: 0 }, { name: 'OBDII', address: '00:11:22:33:44:02', bondState: 12, deviceClass: 0 }]),
  connectAsync: async (address: string, id: string) => {
    if (address !== '00:11:22:33:44:02') return (window as any).AndroidBluetooth.__emit('connect-failed', { id, message: 'no' });
    await elm.connect(); (window as any).AndroidBluetooth.__emit('connected', { id, address });
  },
  disconnect: () => {},
  writeHex: (h: string) => { void elm.write(new Uint8Array(h.match(/../g)!.map((x) => parseInt(x, 16)))); return '{"ok":true,"value":{}}'; },
  // Strict like Android: the method must be called on this object.
  saveFile(this: unknown, n: string) { if (this !== (window as any).AndroidBluetoothNative) throw new Error('non-injected object'); (window as any).__saved = n; return '{"ok":true,"value":{"where":"Downloads/' + n + '"}}'; },
  shareFile: function (this: unknown, n: string, _m: string, t: string) { if (this !== (window as any).AndroidBluetoothNative) throw new Error('non-injected object'); (window as any).__shared = { n, t }; return '{"ok":true,"value":{"where":"share sheet"}}'; },
};
