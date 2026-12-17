/**
 * End-to-end smoke check against the simulated ELM327. Starts the API in-process on a
 * random port, drives the main endpoints with fetch, and exits non-zero on any failure.
 */
import * as net from 'net';
import { AddressInfo } from 'net';
import { createServer } from 'http';
import { createApp } from '../src/app';

let failures = 0;
function check(label: string, ok: boolean, extra?: unknown): void {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${ok || extra === undefined ? '' : ` -> ${JSON.stringify(extra)}`}`);
  if (!ok) failures += 1;
}

async function main(): Promise<void> {
  const { app, sessions } = createApp();
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (method: string, path: string, body?: unknown): Promise<{ status: number; json: any }> => {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, json: text ? JSON.parse(text) : null };
  };

  const health = await call('GET', '/health');
  check('health ok and 11 profiles loaded', health.status === 200 && health.json.profiles === 11, health.json);

  const conn = await call('POST', '/api/ecu/connect', { transport: 'simulator' });
  check('connect (simulator) returns session', conn.status === 201 && typeof conn.json.sessionId === 'string', conn.json);
  const sid: string = conn.json.sessionId;
  check('VIN read via Mode 09', conn.json.metadata?.identity?.vin === 'JT2JA82J5M0123456', conn.json.metadata?.identity);
  check('Toyota manufacturer detected', conn.json.metadata?.identity?.manufacturer === 'Toyota');
  check('VIN matched Toyota profiles', conn.json.profileCandidates.length >= 3, conn.json.profileCandidates.length);

  const t = await call('GET', `/api/ecu/${sid}/telemetry`);
  check('telemetry has rpm and boostPsi', typeof t.json.rpm === 'number' && typeof t.json.boostPsi === 'number', t.json);

  const dtc = await call('GET', `/api/ecu/${sid}/dtc`);
  check('DTC read returns empty list', dtc.status === 200 && Array.isArray(dtc.json.codes) && dtc.json.codes.length === 0, dtc.json);

  const good = {
    profileId: 'toyota-2jz-gte',
    parameters: {
      afrTargets: { idle: 14.7, cruise: 14.5, wotBoost: 11.8 },
      boostTargetPsi: 9,
      timingDeg: { idle: 10, cruise: 15, wot: 20 },
      octane: 93,
      knockFeedbackAvailable: true,
    },
  };
  const ok = await call('POST', '/api/tune/validate', good);
  check('safe tune passes validation', ok.json.ok === true, ok.json);

  const lean = { ...good, parameters: { ...good.parameters, afrTargets: { ...good.parameters.afrTargets, wotBoost: 13.8 } } };
  const leanRes = await call('POST', '/api/tune/validate', lean);
  check('lean-under-boost tune is rejected', leanRes.json.ok === false && leanRes.json.issues.some((i: any) => i.rule === 'no-lean-under-boost'), leanRes.json);

  const hot = { ...good, parameters: { ...good.parameters, boostTargetPsi: 14, knockFeedbackAvailable: false } };
  const hotRes = await call('POST', '/api/tune/validate', hot);
  check('high boost without knock feedback is rejected', hotRes.json.ok === false && hotRes.json.issues.some((i: any) => i.rule === 'boost-needs-knock'), hotRes.json);

  const naBoost = { profileId: 'dodge-hemi-57', parameters: { ...good.parameters } };
  const naRes = await call('POST', '/api/tune/validate', naBoost);
  check('boost on NA engine is rejected', naRes.json.ok === false && naRes.json.issues.some((i: any) => i.rule === 'boost-on-na'), naRes.json);

  const noConfirm = await call('POST', `/api/tune/${sid}/write`, { ...good, confirmed: false });
  check('write without confirmation is refused (400)', noConfirm.status === 400, noConfirm);

  const write = await call('POST', `/api/tune/${sid}/write`, { ...good, confirmed: true });
  check('write on read-only OBD-II is refused (501)', write.status === 501, write);

  const read = await call('POST', `/api/tune/${sid}/read`);
  check('tune read on OBD-II is unsupported (501)', read.status === 501, read);

  const sim = await call('POST', `/api/tune/${sid}/simulate`, good);
  check('simulate returns validation + note', sim.status === 200 && sim.json.validation.ok === true && sim.json.changes.length === 1, sim.json);

  const planned = await call('POST', '/api/ecu/connect', { transport: 'simulator', family: 'haltech' });
  check('planned family (Haltech) reports not implemented (501)', planned.status === 501, planned);

  const dto = await call('GET', '/api/profiles/match/vin/JN1AZ34D55M123456');
  check('Nissan VIN matches Nissan profiles', dto.status === 200 && dto.json.candidates.every((p: any) => p.make === 'Nissan') && dto.json.candidates.length === 3, dto.json);

  const del = await call('DELETE', `/api/ecu/${sid}`);
  check('disconnect session (204)', del.status === 204, del);


  // ----- Phase 2: scan / export / clear / relay / bridge -----
  const dconn = await call('POST', '/api/ecu/connect', {
    transport: 'simulator',
    simulator: { dtcs: ['P0301', 'P0171', 'P0133', 'C1201'], pendingDtcs: ['P0420'], bus: 'can' },
  });
  const did: string = dconn.json.sessionId;
  const scan = await call('POST', `/api/diag/${did}/scan`, { vehicle: { make: 'Test', model: 'Car', year: 2008 } });
  check(
    'scan reads 4 stored codes incl. multi-frame CAN reply',
    scan.status === 200 && scan.json.storedDtcs.map((d: any) => d.code).join() === 'P0301,P0171,P0133,C1201',
    scan.json.storedDtcs,
  );
  check('scan reads pending code, MIL, battery, trims', scan.json.pendingDtcs[0]?.code === 'P0420' && scan.json.mil?.on === true && scan.json.mil?.dtcCount === 4 && scan.json.batteryVoltage === 12.6 && typeof scan.json.live.shortFuelTrimPct === 'number', scan.json);
  check('scan reports freeze-frame DTC and VIN', scan.json.freezeFrameDtc?.code === 'P0301' && scan.json.vin?.length === 17, scan.json.freezeFrameDtc);
  const scanId: string = scan.json.scanId;

  const c0 = await call('POST', `/api/diag/${did}/clear`, { scanId });
  check('clear without confirmation is refused (400)', c0.status === 400, c0);
  const c1 = await call('POST', `/api/diag/${did}/clear`, { confirmed: true, scanId });
  check('clear before export is refused (409)', c1.status === 409, c1);
  const c2 = await call('POST', `/api/diag/${did}/clear`, { confirmed: true, scanId: 'nope' });
  check('clear with unknown scan is refused (409)', c2.status === 409, c2);

  const exp = await call('GET', `/api/diag/${did}/scans/${scanId}`);
  check('export returns the scan', exp.status === 200 && exp.json.scanId === scanId);

  // Relay to a local fake relay; the token must reach it but never be stored or logged.
  const SECRET = 'tok-SECRET-1234';
  let relayed: { auth?: string; body?: any } = {};
  const relay = createServer((req, res) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', () => {
      relayed = { auth: req.headers.authorization, body: JSON.parse(data) };
      res.end('ok');
    });
  });
  await new Promise<void>((resolve) => relay.listen(0, '127.0.0.1', resolve));
  const relayUrl = `http://127.0.0.1:${(relay.address() as AddressInfo).port}/send`;
  const rl = await call('POST', `/api/diag/${did}/relay`, { scanId, endpoint: relayUrl, token: SECRET });
  check('relay posts {channel:obd-bridge,payload} with bearer token', rl.json.ok === true && relayed.body?.channel === 'obd-bridge' && relayed.body?.payload?.dtcs?.length === 4 && relayed.auth === `Bearer ${SECRET}`, { rl: rl.json, relayed });
  const badRelay = await call('POST', `/api/diag/${did}/relay`, { scanId, endpoint: 'file:///etc/passwd' });
  check('relay refuses non-http endpoints (400)', badRelay.status === 400, badRelay);
  relay.close();
  const audit = await call('GET', '/api/audit');
  check('relay token is not in the audit log', !JSON.stringify(audit.json).includes(SECRET));

  const clr = await call('POST', `/api/diag/${did}/clear`, { confirmed: true, scanId });
  check('clear after export succeeds and verifies codes are gone', clr.status === 200 && clr.json.remainingStored.length === 0, clr);
  const again = await call('POST', `/api/diag/${did}/clear`, { confirmed: true, scanId });
  check('a scan cannot be reused to clear twice (409)', again.status === 409, again);
  const post = await call('GET', `/api/ecu/${did}/dtc`);
  check('codes really cleared in the ECU', post.json.codes.length === 0, post.json);

  // K-line framing (no count byte): the case the old parser handled by guesswork.
  const kconn = await call('POST', '/api/ecu/connect', { transport: 'simulator', simulator: { dtcs: ['P1349', 'C1201'], bus: 'kline' } });
  const kscan = await call('POST', `/api/diag/${kconn.json.sessionId}/scan`, {});
  check('K-Line scan decodes P1349 + C1201 with Toyota text', kscan.json.storedDtcs.map((d: any) => d.code).join() === 'P1349,C1201' && /VVT|Variable|Valve/i.test(kscan.json.storedDtcs[0].description), kscan.json.storedDtcs);

  // WiFi bridge over a real TCP socket.
  const bport = 36000 + Math.floor(Math.random() * 2000);
  const bs = await call('POST', `/api/diag/${did}/bridge/start`, { port: bport });
  check('bridge starts and warns it is unauthenticated', bs.status === 200 && bs.json.running === true && /authentication/i.test(bs.json.warning), bs.json);
  const noScan = await call('POST', `/api/diag/${did}/scan`, {});
  check('scan is refused while the bridge is active (409)', noScan.status === 409, noScan);
  const tcp = await new Promise<string>((resolve, reject) => {
    const sock = net.connect(bport, '127.0.0.1');
    let got = '';
    const timer = setTimeout(() => reject(new Error('tcp timeout')), 3000);
    sock.on('data', (d) => {
      got += d.toString('latin1');
      if (got.includes('>')) {
        clearTimeout(timer);
        sock.end();
        resolve(got);
      }
    });
    sock.on('error', reject);
    sock.write('ATZ\r');
  });
  check('raw ELM327 command works through the TCP bridge', /ELM327/.test(tcp), tcp);
  const bst = await call('GET', `/api/diag/${did}/bridge`);
  check('bridge counts traffic', bst.json.bytesIn > 0 && bst.json.bytesOut > 0, bst.json);
  const bstop = await call('POST', `/api/diag/${did}/bridge/stop`);
  check('bridge stops', bstop.json.running === false);
  const rescan = await call('POST', `/api/diag/${did}/scan`, {});
  check('direct scanning works again after the bridge stops', rescan.status === 200 && rescan.json.storedDtcs.length === 0, rescan.status);

  const hal = await call('POST', `/api/diag/${did}/bridge/start`, { port: 70000 });
  check('invalid bridge port is rejected (400)', hal.status === 400, hal);

  await sessions.disconnectAll();
  server.close();
  console.log(failures === 0 ? '\nAll smoke checks passed.' : `\n${failures} smoke check(s) FAILED.`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
