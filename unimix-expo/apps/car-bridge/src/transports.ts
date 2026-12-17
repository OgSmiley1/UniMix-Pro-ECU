import * as net from 'net';
import { DiscoveredDevice, Transport } from '@unimix/shared-types';
import { SerialPortHandle, SerialTransport, SimulatedELM327Transport, TransportError } from '@unimix/ecu-core';

/**
 * ELM327 over TCP: a WiFi ELM327 adapter (often 192.168.0.10:35000) or the UniMix phone app's
 * WiFi bridge, which exposes a Bluetooth adapter the same way.
 */
export class TcpElmTransport implements Transport {
  readonly kind = 'wifi' as const;
  private socket: net.Socket | null = null;
  private listeners = new Set<(chunk: string) => void>();

  constructor(
    private readonly host: string,
    private readonly port: number,
  ) {}

  async discover(): Promise<DiscoveredDevice[]> {
    return [{ id: `${this.host}:${this.port}`, name: `ELM327 at ${this.host}:${this.port}`, transport: 'wifi' }];
  }

  connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      const socket = net.connect({ host: this.host, port: this.port });
      const timer = setTimeout(() => {
        socket.destroy();
        reject(new TransportError(`No answer from ${this.host}:${this.port} within 8 s. Is the WiFi adapter or phone bridge on, and is this computer on the same network?`));
      }, 8000);
      socket.once('connect', () => {
        clearTimeout(timer);
        socket.setNoDelay(true);
        this.socket = socket;
        resolve();
      });
      socket.once('error', (e) => {
        clearTimeout(timer);
        reject(new TransportError(`Could not reach ${this.host}:${this.port}: ${e.message}`));
      });
      socket.on('data', (d) => {
        const text = d.toString('latin1');
        this.listeners.forEach((l) => l(text));
      });
      socket.on('close', () => {
        this.socket = null;
      });
    });
  }

  async disconnect(): Promise<void> {
    this.socket?.destroy();
    this.socket = null;
  }

  isConnected(): boolean {
    return this.socket !== null && !this.socket.destroyed;
  }

  async write(data: string): Promise<void> {
    if (!this.socket) throw new TransportError('Not connected to the adapter');
    this.socket.write(data, 'latin1');
  }

  onData(listener: (chunk: string) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

/* eslint-disable @typescript-eslint/no-explicit-any */
function loadSerial(): any | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('serialport');
  } catch {
    return null;
  }
}

/**
 * Pick a transport from a simple string:
 *   sim                       built-in simulated car
 *   tcp://192.168.0.10:35000  WiFi adapter or phone bridge
 *   serial:COM5 / serial:/dev/rfcomm0[@38400]  USB or Bluetooth-serial adapter on a computer
 */
export function transportFromSpec(spec: string): { transport: Transport; deviceId: string } {
  if (spec === 'sim' || spec.startsWith('sim:')) {
    let opts = {};
    if (spec.startsWith('sim:')) opts = JSON.parse(spec.slice(4));
    return { transport: new SimulatedELM327Transport(opts), deviceId: 'sim-elm327' };
  }
  const tcp = /^tcp:\/\/([^:/]+):(\d+)\/?$/.exec(spec);
  if (tcp) return { transport: new TcpElmTransport(tcp[1], Number(tcp[2])), deviceId: `${tcp[1]}:${tcp[2]}` };
  const serial = /^serial:([^@]+)(?:@(\d+))?$/.exec(spec);
  if (serial) {
    const mod = loadSerial();
    if (!mod) throw new Error('Serial adapters need the optional "serialport" package (npm install serialport).');
    const baud = Number(serial[2] ?? 38400);
    const provider = {
      async list() {
        const ports = (await mod.SerialPort.list()) as Array<{ path: string }>;
        return ports.map((p) => ({ path: p.path, label: p.path }));
      },
      open(path: string, baudRate: number): Promise<SerialPortHandle> {
        return new Promise((resolve, reject) => {
          const port = new mod.SerialPort({ path, baudRate, autoOpen: false });
          port.open((err: Error | null) => {
            if (err) return reject(err);
            resolve({
              write: (data: string) => new Promise<void>((res, rej) => port.write(data, (e: Error | null | undefined) => (e ? rej(e) : res()))),
              close: () => new Promise<void>((res) => port.close(() => res())),
              onData(listener: (chunk: string) => void) {
                const h = (buf: Buffer): void => listener(buf.toString('latin1'));
                port.on('data', h);
                return () => port.off('data', h);
              },
            });
          });
        });
      },
    };
    return { transport: new SerialTransport(provider, { baudRate: baud }), deviceId: serial[1] };
  }
  throw new Error(`Unknown car address "${spec}". Use sim, tcp://host:port or serial:PORT.`);
}

/** Ask one host:port whether an ELM327 (or the UniMix phone bridge) answers. */
function probeElm(host: string, port: number, timeoutMs = 1500): Promise<string | null> {
  return new Promise((resolve) => {
    let got = '';
    const sock = net.connect({ host, port });
    const done = (v: string | null): void => {
      clearTimeout(timer);
      sock.destroy();
      resolve(v);
    };
    const timer = setTimeout(() => done(null), timeoutMs);
    sock.once('connect', () => sock.write('ATI\r'));
    sock.on('data', (d) => {
      got += d.toString('latin1');
      if (got.includes('>')) done(got.replace(/[\r\n>]+/g, ' ').trim() || 'adapter');
    });
    sock.once('error', () => done(null));
  });
}

/**
 * Find an adapter without typing addresses: the phone bridge on this machine (Termux),
 * the gateway of every network this computer is on (a phone hotspot), and the usual
 * WiFi-adapter address.
 */
export async function findElmOnNetwork(log: (m: string) => void = () => undefined): Promise<string> {
  const os = await import('os');
  const hosts = new Set<string>(['127.0.0.1', '192.168.0.10']);
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family !== 'IPv4' || a.internal) continue;
      const parts = a.address.split('.');
      hosts.add(`${parts[0]}.${parts[1]}.${parts[2]}.1`);
    }
  }
  const candidates = Array.from(hosts).flatMap((h) => [35000, 23].map((p) => ({ h, p })));
  log(`Searching ${candidates.length} places for an adapter: ${candidates.map((c) => `${c.h}:${c.p}`).join(', ')}`);
  const results = await Promise.all(candidates.map(async (c) => ({ ...c, reply: await probeElm(c.h, c.p) })));
  const hit = results.find((r) => r.reply);
  if (!hit) {
    throw new Error(
      'No adapter found. Check: the UniMix Bridge tab says "Running", this computer is on the phone hotspot (or the WiFi adapter network), then try again or pass --car tcp://IP:PORT.',
    );
  }
  log(`Found ${hit.reply} at ${hit.h}:${hit.p}`);
  return `tcp://${hit.h}:${hit.p}`;
}
