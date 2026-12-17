import { DiscoveredDevice, Transport } from '@unimix/shared-types';
import { TransportError } from '../../utils/errors';

/**
 * Abstraction over a serial port so ecu-core has no native dependency. The backend
 * (Node, `serialport` package) or a desktop shell supplies an implementation.
 */
export interface SerialPortHandle {
  write(data: string): Promise<void>;
  close(): Promise<void>;
  onData(listener: (chunk: string) => void): () => void;
}

export interface SerialPortProvider {
  list(): Promise<Array<{ path: string; label?: string }>>;
  open(path: string, baudRate: number): Promise<SerialPortHandle>;
}

export interface SerialTransportOptions {
  /** ELM327 USB cables are usually 38400 or 115200 baud. */
  baudRate?: number;
}

export class SerialTransport implements Transport {
  readonly kind = 'usb-serial' as const;
  private handle: SerialPortHandle | null = null;
  private unsubscribe: (() => void) | null = null;
  private listeners = new Set<(chunk: string) => void>();
  private readonly baudRate: number;

  constructor(
    private readonly provider: SerialPortProvider,
    options: SerialTransportOptions = {},
  ) {
    this.baudRate = options.baudRate ?? 38400;
  }

  async discover(): Promise<DiscoveredDevice[]> {
    const ports = await this.provider.list();
    return ports.map((p) => ({ id: p.path, name: p.label ?? p.path, transport: 'usb-serial' as const }));
  }

  async connect(deviceId: string): Promise<void> {
    this.handle = await this.provider.open(deviceId, this.baudRate);
    this.unsubscribe = this.handle.onData((chunk) => this.listeners.forEach((l) => l(chunk)));
  }

  async disconnect(): Promise<void> {
    this.unsubscribe?.();
    this.unsubscribe = null;
    await this.handle?.close().catch(() => undefined);
    this.handle = null;
  }

  isConnected(): boolean {
    return this.handle !== null;
  }

  async write(data: string): Promise<void> {
    if (!this.handle) throw new TransportError('Serial transport is not connected');
    await this.handle.write(data);
  }

  onData(listener: (chunk: string) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
