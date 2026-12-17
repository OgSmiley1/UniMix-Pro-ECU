import { BridgeStatus, Transport } from '@unimix/shared-types';
import { TransportError } from '../utils/errors';

/** Subset of a TCP socket (Node `net.Socket` and `react-native-tcp-socket` both fit). */
export interface TcpSocketLike {
  remoteAddress?: string;
  write(data: string): unknown;
  destroy(): void;
  on(event: 'data', listener: (data: unknown) => void): unknown;
  on(event: 'close', listener: () => void): unknown;
  on(event: 'error', listener: (err: Error) => void): unknown;
}

export interface TcpServerLike {
  listen(options: { port: number; host?: string }, callback?: () => void): unknown;
  close(callback?: () => void): unknown;
  on(event: 'connection', listener: (socket: TcpSocketLike) => void): unknown;
  on(event: 'error', listener: (err: Error) => void): unknown;
}

export type TcpServerFactory = () => TcpServerLike;

export interface ElmBridgeOptions {
  /** 35000 is what most ELM327 WiFi adapters use; some apps expect 23. */
  port?: number;
  /** Allow more than one client. Default false: two apps talking to one ELM327 corrupt each other. */
  allowMultipleClients?: boolean;
  /** Called for each client connect/disconnect (e.g. for UI). */
  onClients?: (clients: string[]) => void;
  onError?: (error: Error) => void;
}

// No Node `Buffer` here: this file also runs inside React Native.
const asText = (d: unknown): string => {
  if (typeof d === 'string') return d;
  if (d instanceof Uint8Array) {
    let out = '';
    for (let i = 0; i < d.length; i++) out += String.fromCharCode(d[i]);
    return out;
  }
  return String(d);
};

/**
 * Raw TCP -> ELM327 relay. Whatever another app sends on the TCP port is written to the
 * adapter unchanged, and the adapter's replies are copied back to the client(s).
 *
 * SECURITY: there is no authentication and no encryption. Anyone who can reach the port can
 * talk to the car's diagnostic bus. Only run it on a private hotspot you control, with
 * the ignition state you intend, and stop it when done.
 */
export class ElmBridge {
  private server: TcpServerLike | null = null;
  private sockets = new Map<TcpSocketLike, string>();
  private unsubscribe: (() => void) | null = null;
  private bytesIn = 0;
  private bytesOut = 0;
  private port: number | undefined;
  private writeChain: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly adapterTransport: Transport,
    private readonly createServer: TcpServerFactory,
    private readonly options: ElmBridgeOptions = {},
  ) {}

  get running(): boolean {
    return this.server !== null;
  }

  status(): BridgeStatus {
    return {
      running: this.running,
      port: this.port,
      clients: Array.from(this.sockets.values()),
      bytesIn: this.bytesIn,
      bytesOut: this.bytesOut,
    };
  }

  start(): Promise<BridgeStatus> {
    if (this.server) return Promise.resolve(this.status());
    if (!this.adapterTransport.isConnected()) {
      return Promise.reject(new TransportError('Connect to the ELM327 adapter before starting the bridge'));
    }
    const port = this.options.port ?? 35000;
    const server = this.createServer();
    this.bytesIn = 0;
    this.bytesOut = 0;

    // Adapter -> every client. Chunks are forwarded as-is so the '>' prompt reaches the client.
    this.unsubscribe = this.adapterTransport.onData((chunk) => {
      this.bytesOut += chunk.length;
      for (const socket of this.sockets.keys()) {
        try {
          socket.write(chunk);
        } catch (e) {
          this.options.onError?.(e instanceof Error ? e : new Error(String(e)));
        }
      }
    });

    server.on('connection', (socket) => this.onConnection(socket));

    return new Promise<BridgeStatus>((resolve, reject) => {
      let settled = false;
      server.on('error', (err) => {
        if (!settled) {
          settled = true;
          this.cleanup();
          reject(new TransportError(`Bridge could not listen on port ${port}: ${err.message}`));
        } else {
          this.options.onError?.(err);
        }
      });
      this.server = server;
      this.port = port;
      server.listen({ port, host: '0.0.0.0' }, () => {
        if (settled) return;
        settled = true;
        resolve(this.status());
      });
    });
  }

  private onConnection(socket: TcpSocketLike): void {
    if (!this.options.allowMultipleClients && this.sockets.size > 0) {
      try {
        socket.write('BUSY: another client is already using this bridge\r\r>');
      } catch {
        /* ignore */
      }
      socket.destroy();
      return;
    }
    const label = socket.remoteAddress ?? 'client';
    this.sockets.set(socket, label);
    this.options.onClients?.(Array.from(this.sockets.values()));

    socket.on('data', (data) => {
      const text = asText(data);
      this.bytesIn += text.length;
      // Serialise writes so interleaved client packets reach the adapter in order.
      this.writeChain = this.writeChain
        .then(() => this.adapterTransport.write(text))
        .catch((e: unknown) => this.options.onError?.(e instanceof Error ? e : new Error(String(e))));
    });
    const drop = (): void => {
      if (this.sockets.delete(socket)) this.options.onClients?.(Array.from(this.sockets.values()));
    };
    socket.on('close', drop);
    socket.on('error', (e) => {
      this.options.onError?.(e);
      drop();
    });
  }

  private cleanup(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    for (const socket of this.sockets.keys()) {
      try {
        socket.destroy();
      } catch {
        /* ignore */
      }
    }
    this.sockets.clear();
    this.server = null;
    this.port = undefined;
  }

  async stop(): Promise<BridgeStatus> {
    const server = this.server;
    const snapshot = this.status();
    this.cleanup();
    if (server) {
      await new Promise<void>((resolve) => {
        try {
          server.close(() => resolve());
        } catch {
          resolve();
        }
      });
    }
    return { ...snapshot, running: false, port: undefined, clients: [] };
  }
}
