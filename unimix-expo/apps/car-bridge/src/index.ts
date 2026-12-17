#!/usr/bin/env node
import * as http from 'http';
import { randomBytes, timingSafeEqual } from 'crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CarSession } from './car';
import { registerCarTools } from './tools';

/**
 * UniMix car bridge: an MCP server that gives Claude live, read-only access to a car through
 * an ELM327 adapter.
 *
 *   unimix-car-bridge --car tcp://192.168.0.10:35000            (stdio, for Claude Desktop / Claude Code)
 *   unimix-car-bridge --car serial:COM5 --http 8790            (HTTP, for a claude.ai custom connector via a tunnel)
 *   unimix-car-bridge --car auto                                (find the phone bridge / WiFi adapter by itself)
 *   unimix-car-bridge --car sim                                 (simulated car, for trying it out)
 *
 * Env equivalents: CAR, HTTP_PORT, BRIDGE_TOKEN, ALLOW_CLEAR=1, LOG_DIR.
 */
function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const flag = (name: string): boolean => process.argv.includes(`--${name}`);

function makeServer(car: CarSession): McpServer {
  const server = new McpServer(
    { name: 'unimix-car-bridge', version: '0.1.0' },
    {
      instructions:
        'This server is connected to a real car through an OBD-II adapter. Start with car_status, then car_scan. ' +
        'Explain findings in plain words: what it means, how urgent, likely causes, what to check first. ' +
        'Everything is read-only except car_clear_codes, which needs the user to ask explicitly. ' +
        'Never ask the driver to interact with a screen while driving.',
    },
  );
  registerCarTools(server, car);
  return server;
}

async function main(): Promise<void> {
  const car = new CarSession({
    car: arg('car') ?? process.env.CAR ?? 'sim',
    allowClear: flag('allow-clear') || process.env.ALLOW_CLEAR === '1',
    logDir: arg('log-dir') ?? process.env.LOG_DIR ?? 'car-logs',
  });
  const httpPort = arg('http') ?? process.env.HTTP_PORT;

  if (!httpPort) {
    await makeServer(car).connect(new StdioServerTransport());
    process.stderr.write(`unimix-car-bridge: stdio ready, car=${car.options.car}, log=${car.logPath}\n`);
    return;
  }

  // HTTP mode. The secret token is part of the URL path (works with clients that cannot send
  // headers) and is also accepted as "Authorization: Bearer <token>".
  const token = arg('token') ?? process.env.BRIDGE_TOKEN ?? randomBytes(18).toString('base64url');
  const expected = Buffer.from(token);
  const authorised = (req: http.IncomingMessage): boolean => {
    const url = new URL(req.url ?? '/', 'http://x');
    const fromPath = url.pathname.replace(/^\/mcp\/?/, '').split('/')[0];
    const header = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
    return [fromPath, header].some((t) => {
      const b = Buffer.from(t);
      return b.length === expected.length && timingSafeEqual(b, expected);
    });
  };

  const httpServer = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    if (url.pathname === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true, connected: car.isConnected() }));
      return;
    }
    if (!url.pathname.startsWith('/mcp') || !authorised(req)) {
      res.writeHead(404).end();
      return;
    }
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', async () => {
      try {
        // Stateless: a fresh MCP server per request; the car connection itself is shared.
        const server = makeServer(car);
        const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
        res.on('close', () => {
          void transport.close();
          void server.close();
        });
        await server.connect(transport);
        await transport.handleRequest(req, res, body ? JSON.parse(body) : undefined);
      } catch (e) {
        if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32603, message: e instanceof Error ? e.message : 'error' }, id: null }));
      }
    });
  });
  httpServer.listen(Number(httpPort), '127.0.0.1', () => {
    process.stderr.write(
      [
        `unimix-car-bridge: HTTP on 127.0.0.1:${httpPort}, car=${car.options.car}`,
        `MCP path: /mcp/${token}`,
        'Expose it with an HTTPS tunnel and add <tunnel-url>/mcp/<token> as a custom connector. Keep the token private.',
        `Session log: ${car.logPath}`,
      ].join('\n') + '\n',
    );
  });
}

void main().catch((e) => {
  process.stderr.write(`unimix-car-bridge failed: ${e instanceof Error ? e.message : String(e)}\n`);
  process.exit(1);
});
