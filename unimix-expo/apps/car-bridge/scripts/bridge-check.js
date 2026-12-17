/* End-to-end check of the car bridge with a real MCP client.
   A fake WiFi ELM327 (the simulator behind a TCP port, like a WiFi adapter or the phone bridge)
   is started, then the bridge is driven over stdio (Claude Desktop / Claude Code path) and HTTP
   (claude.ai custom connector path). No hardware needed. */
const assert = require('assert');
const net = require('net');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');
const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js');
const { SimulatedELM327Transport } = require('@unimix/ecu-core');

let n = 0;
const ok = (name) => console.log('ok', ++n, name);
const textOf = (r) => r.content.map((c) => c.text).join('\n');

function fakeWifiElm(port) {
  const server = net.createServer((socket) => {
    const sim = new SimulatedELM327Transport({
      dtcs: ['P1349', 'C1201'],
      compact: true,
      modules: { '7B0': { protocol: 'uds', dtcs: ['C1241'] } },
    });
    sim.connect();
    sim.onData((chunk) => socket.write(chunk));
    socket.on('data', (d) => sim.write(d.toString('latin1')));
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)));
}

async function exercise(client, label) {
  const tools = (await client.listTools()).tools.map((t) => t.name).sort();
  assert.deepStrictEqual(tools, ['car_clear_codes', 'car_explain_code', 'car_live', 'car_log', 'car_raw', 'car_scan', 'car_status', 'car_tune_plan']);
  ok(`${label}: 8 tools listed`);

  const status = textOf(await client.callTool({ name: 'car_status', arguments: {} }));
  assert.ok(status.includes('Car connected') && status.includes('JT2JA82J5M0123456'));
  ok(`${label}: car_status connects over TCP and reads the VIN`);

  const scan = await client.callTool({ name: 'car_scan', arguments: { make: 'Lexus', model: 'IS 300', year: 2008 } });
  const st = textOf(scan);
  assert.ok(st.includes('VERDICT') && st.includes('P1349') && st.includes('Side effect of P1349'));
  assert.ok(st.includes('RAW DATA'));
  ok(`${label}: car_scan returns verdict, Toyota logic and raw data`);

  const live = textOf(await client.callTool({ name: 'car_live', arguments: { keys: ['rpm', 'coolantC'], samples: 3 } }));
  assert.ok(live.includes('"summary"') && live.includes('"rpm"'));
  ok(`${label}: car_live with 3 samples + summary`);

  const raw = textOf(await client.callTool({ name: 'car_raw', arguments: { request: '0100' } }));
  assert.ok(/4100/.test(raw));
  ok(`${label}: car_raw talks to the car`);

  const mod = textOf(await client.callTool({ name: 'car_raw', arguments: { request: '1902FF', address: '7B0' } }));
  assert.ok(/5902/.test(mod));
  ok(`${label}: car_raw reaches a module at 7B0`);

  for (const bad of ['04', '14FFFFFF', '2EF19000', '1003', '1101']) {
    const r = await client.callTool({ name: 'car_raw', arguments: { request: bad } });
    assert.ok(r.isError && /not read-only|blocked/.test(textOf(r)), bad);
  }
  ok(`${label}: clear/write/session/reset requests refused`);

  const exp = textOf(await client.callTool({ name: 'car_explain_code', arguments: { code: 'p1349' } }));
  assert.ok(exp.includes('VVT'));
  ok(`${label}: car_explain_code`);

  const plan = textOf(
    await client.callTool({
      name: 'car_tune_plan',
      arguments: { values: { popsAndBangs: true, fuelWotPct: 3 }, hardware: 'none', catalyticConverters: true, trackOnly: false, fuelOctane: 95, acknowledged: ['popsAndBangs'], profileId: 'lexus-is300-3gr-fe' },
    }),
  );
  assert.ok(plan.includes('Catalytic converters are fitted') && plan.includes('cannot be changed over OBD-II') && plan.includes('3GR-FE'));
  ok(`${label}: car_tune_plan is honest about the stock ECU and blocks pops with cats`);

  const clr = await client.callTool({ name: 'car_clear_codes', arguments: { scanId: 'x', confirmation: 'CLEAR CODES' } });
  assert.ok(clr.isError && /disabled/.test(textOf(clr)));
  ok(`${label}: clearing disabled by default`);
}

(async () => {
  const port = 36000 + Math.floor(Math.random() * 1000);
  const wifi = await fakeWifiElm(port);
  const logDir = fs.mkdtempSync(path.join(os.tmpdir(), 'carlog-'));
  const entry = path.join(__dirname, '../dist/index.js');

  // stdio (Claude Desktop / Claude Code)
  const stdio = new StdioClientTransport({ command: process.execPath, args: [entry, '--car', `tcp://127.0.0.1:${port}`, '--log-dir', logDir] });
  const c1 = new Client({ name: 'check', version: '1' });
  await c1.connect(stdio);
  await exercise(c1, 'stdio');
  await c1.close();

  const logs = fs.readdirSync(logDir).map((f) => fs.readFileSync(path.join(logDir, f), 'utf8')).join('');
  assert.ok(logs.includes('"kind":"tx"') && logs.includes('"kind":"rx"') && logs.includes('"kind":"scan"'));
  ok('session log keeps every raw request and reply');

  // HTTP (claude.ai custom connector through a tunnel)
  const httpPort = port + 1000;
  const token = 'test-token-123456789';
  const proc = spawn(process.execPath, [entry, '--car', `tcp://127.0.0.1:${port}`, '--http', String(httpPort), '--token', token, '--log-dir', logDir], { stdio: ['ignore', 'ignore', 'pipe'] });
  await new Promise((resolve) => proc.stderr.on('data', (d) => d.toString().includes('MCP path') && resolve()));
  const bad = await fetch(`http://127.0.0.1:${httpPort}/mcp/wrong`, { method: 'POST', body: '{}' });
  assert.strictEqual(bad.status, 404);
  ok('http: wrong token gets 404');
  const c2 = new Client({ name: 'check', version: '1' });
  await c2.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${httpPort}/mcp/${token}`)));
  await exercise(c2, 'http');
  await c2.close();
  proc.kill();
  wifi.close();

  // --car auto finds the fake WiFi adapter on 127.0.0.1:35000-style discovery
  const autoPort = 35000;
  const auto = await fakeWifiElm(autoPort).catch(() => null);
  if (auto) {
    const c3 = new Client({ name: 'check', version: '1' });
    await c3.connect(new StdioClientTransport({ command: process.execPath, args: [entry, '--car', 'auto', '--log-dir', logDir] }));
    const st = textOf(await c3.callTool({ name: 'car_status', arguments: {} }));
    assert.ok(st.includes('tcp://127.0.0.1:35000'), st);
    await c3.close();
    auto.close();
    ok('--car auto finds the adapter by itself');
  } else {
    console.log('skip --car auto test: port 35000 busy');
  }

  console.log('ALL BRIDGE CHECKS PASSED', n);
  process.exit(0);
})().catch((e) => {
  console.error('FAIL', e);
  process.exit(1);
});
