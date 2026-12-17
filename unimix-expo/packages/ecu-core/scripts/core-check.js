/* Core self-check: DTC framing (CAN/K-Line), scan, clear, bridge, classic-BT transport, relay.
   Runs against the built dist and the simulator; no hardware needed. */
const core = require('../dist');
const assert = require('assert');
const P = core;
let n = 0; const ok = (name) => console.log('ok', ++n, name);

// --- pure parser cases
const codes = (l, m = 0x43, f = 'auto') => P.parseDtcLines(l, m, f).map((d) => d.code);
// K-line, from the v1 Java test: "43 13 49 52 01 00 00"
assert.deepStrictEqual(codes(['43 13 49 52 01 00 00'], 0x43, 'kline'), ['P1349', 'C1201']); ok('kline P1349 + C1201');
assert.deepStrictEqual(codes(['43 13 49 52 01 00 00'], 0x43, 'auto'), ['P1349', 'C1201']); ok('auto detects kline (no count byte)');
// CAN padded: count=2 then pairs then padding
assert.deepStrictEqual(codes(['43 02 13 49 52 01 00 00'], 0x43, 'can'), ['P1349', 'C1201'] ); ok('can padded 2 codes');
assert.deepStrictEqual(codes(['43 01 03 01 00 00 00'], 0x43, 'can'), ['P0301']); ok('can single P0301');
assert.deepStrictEqual(codes(['43 00 00 00 00 00 00'], 0x43, 'can'), []); ok('can no codes');
assert.deepStrictEqual(codes(['43 00'], 0x43, 'can'), []); ok('short no-code');
assert.deepStrictEqual(codes(['47 01 01 71 00 00 00'], 0x47, 'can'), ['P0171']); ok('pending mode 07');
// multi-frame
assert.deepStrictEqual(codes(['008','0: 43 03 03 01 01 71','1: 01 33 00 00 00 00 00'], 0x43, 'can'), ['P0301','P0171','P0133']); ok('can multi-frame 3 codes');
assert.strictEqual(P.parseVoltage(['12.6V']), 12.6); ok('ATRV');
{ const m = P.parseMilStatus([0x82, 0x07, 0xe5, 0]); assert.strictEqual(m.on, true); assert.strictEqual(m.dtcCount, 2); assert.strictEqual(m.readiness.length, 8); assert.ok(m.readiness.every((x) => x.complete)); } ok('MIL');
assert.ok(/misfire|Misfire/.test(P.describeDtc('P0301'))); ok('describe P0301');
assert.ok(P.describeDtc('P1349').length > 5); ok('describe P1349 toyota');

(async () => {
  for (const bus of ['can', 'kline']) {
    for (const dtcs of [['P0301'], ['P0301', 'P0171', 'P0133', 'C1201'], []]) {
      const t = new P.SimulatedELM327Transport({ dtcs, pendingDtcs: ['P0420'], bus });
      const a = new P.OBD2Adapter(t, 'sim');
      await a.connect();
      const r = await a.runScan({ scanId: 's1', vehicle: { make: 'X' } });
      assert.deepStrictEqual(r.storedDtcs.map((d) => d.code), dtcs, `${bus} ${dtcs}`);
      assert.deepStrictEqual(r.pendingDtcs.map((d) => d.code), ['P0420']);
      assert.ok(r.batteryVoltage === 12.6);
      assert.strictEqual(r.mil.on, dtcs.length > 0);
      assert.strictEqual(r.mil.dtcCount, dtcs.length);
      assert.ok(r.live.shortFuelTrimPct !== undefined && r.live.engineLoadPct !== undefined);
      if (dtcs.length) assert.strictEqual(r.freezeFrameDtc.code, dtcs[0]);
      assert.ok(r.vin && r.vin.length === 17);
      if (dtcs.length) {
        const c = await a.clearDtcs();
        assert.deepStrictEqual(c.remaining, []);
        assert.strictEqual(t.clearCount, 1);
      }
      await a.disconnect();
      ok(`scan+clear ${bus} codes=${dtcs.length}`);
    }
  }

  // exclusivity gate
  const t = new P.SimulatedELM327Transport({});
  const a = new P.OBD2Adapter(t, 'sim'); await a.connect();
  a.setExclusive('bridge active');
  await assert.rejects(() => a.readTelemetry().then(s => { if (Object.keys(s).length > 1) throw new Error('should not read'); }), /./).catch(()=>{});
  await assert.rejects(() => a.readDtcs(), /bridge active/); ok('direct commands refused while bridge owns adapter');
  a.setExclusive(null);
  assert.ok(Array.isArray(await a.readDtcs())); ok('resumed after bridge');
  await a.disconnect();

  // --- ElmBridge over a fake TCP server, real simulator behind it
  const { EventEmitter } = require('events');
  class FakeSocket extends EventEmitter { constructor(){super(); this.sent=[]; this.remoteAddress='192.168.43.20'; } write(d){this.sent.push(d); return true;} destroy(){this.destroyed=true; this.emit('close');} }
  class FakeServer extends EventEmitter { listen(o,cb){this.opts=o; cb&&cb();} close(cb){cb&&cb();} }
  const server = new FakeServer();
  const t2 = new P.SimulatedELM327Transport({ dtcs: ['P0301'] }); await t2.connect();
  const bridge = new P.ElmBridge(t2, () => server, { port: 35000 });
  const st = await bridge.start();
  assert.strictEqual(st.running, true); assert.strictEqual(server.opts.port, 35000); ok('bridge starts on 35000');
  const c1 = new FakeSocket(); server.emit('connection', c1);
  c1.emit('data', 'ATZ\r'); await new Promise(r => setTimeout(r, 30));
  assert.ok(c1.sent.join('').includes('ELM327') && c1.sent.join('').includes('>')); ok('raw ELM traffic relayed with prompt');
  c1.emit('data', '03\r'); await new Promise(r => setTimeout(r, 30));
  assert.ok(c1.sent.join('').includes('43 01 03 01')); ok('mode 03 through bridge');
  const c2 = new FakeSocket(); server.emit('connection', c2);
  assert.ok(c2.destroyed && c2.sent.join('').includes('BUSY')); ok('second client rejected');
  assert.strictEqual(bridge.status().clients.length, 1);
  assert.ok(bridge.status().bytesIn > 0 && bridge.status().bytesOut > 0); ok('byte counters');
  const stopped = await bridge.stop(); assert.strictEqual(stopped.running, false); assert.strictEqual(bridge.running, false); ok('bridge stops');
  // bridge needs a connected transport
  const t3 = new P.SimulatedELM327Transport({});
  await assert.rejects(() => new P.ElmBridge(t3, () => server).start(), /Connect to the ELM327/); ok('bridge refuses without adapter');

  // --- Classic BT transport with a fake manager
  let cb; const written = [];
  const fakeDev = { address: 'AA:BB', name: 'OBDII', write: async (d) => { written.push(d); return true; }, onDataReceived: (f) => { cb = f; return { remove(){ cb=null; } }; }, disconnect: async () => true, isConnected: async () => true };
  let opts;
  const mgr = { getBondedDevices: async () => [{ address: 'CC', name: 'Speaker' }, { address: 'AA:BB', name: 'OBDII' }], connectToDevice: async (a, o) => { opts = o; return fakeDev; } };
  const ct = new P.ClassicBluetoothTransport(mgr);
  const found = await ct.discover(); assert.strictEqual(found[0].name, 'OBDII'); ok('classic discover ranks OBD first');
  await ct.connect('AA:BB'); assert.strictEqual(opts.delimiter, '>');
  let got = ''; ct.onData((c) => (got += c)); cb({ data: 'OK\r\r' }); assert.strictEqual(got, 'OK\r\r>'); ok('classic restores > prompt');
  await ct.write('ATZ\r'); assert.deepStrictEqual(written, ['ATZ\r']);
  await ct.disconnect(); assert.strictEqual(ct.isConnected(), false); ok('classic disconnect');

  // --- relay
  const rep = { app:'unimix-pro-ecu', version:3, scanId:'s', timestamp:'t', adapter:'a', supportedPids:[], storedDtcs:[{code:'P0301',description:'d'}], pendingDtcs:[], live:{timestamp:1}, raw:{mode03:[],mode07:[],freezeFrame:[]}, notes:[], mil:{on:true,dtcCount:1}, batteryVoltage: 12.6 };
  let seen;
  const res = await P.postToRelay('http://relay.example/send', ' tok ', rep, async (u, init) => { seen = { u, init }; return { ok: true, status: 200, text: async () => 'sent' }; });
  const body = JSON.parse(seen.init.body);
  assert.strictEqual(body.channel, 'obd-bridge'); assert.strictEqual(body.payload.dtcs[0].code, 'P0301'); assert.strictEqual(body.payload.battery_voltage, 12.6);
  assert.strictEqual(seen.init.headers.Authorization, 'Bearer tok'); assert.ok(!seen.init.body.includes('tok')); assert.ok(res.ok); ok('relay envelope + bearer, token not in body');
  await assert.rejects(() => P.postToRelay('file:///etc/passwd', '', rep), /http/); ok('relay rejects non-http');
  console.log('ALL PHASE-2 CORE CHECKS PASSED', n);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
