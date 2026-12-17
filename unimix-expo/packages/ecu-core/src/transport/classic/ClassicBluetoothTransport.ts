import { DiscoveredDevice, Transport } from '@unimix/shared-types';
import { TransportError } from '../../utils/errors';

/**
 * Structural types for the subset of `react-native-bluetooth-classic` we use, so ecu-core
 * never imports the native module (it must keep compiling on plain Node). The mobile app
 * passes the real default export in.
 *
 * Classic Bluetooth SPP is Android-only for ELM327 dongles: iOS does not expose it to
 * third-party apps (use a BLE dongle or the backend/USB route there).
 */
export interface ClassicBtSubscriptionLike {
  remove(): void;
}

export interface ClassicBtDeviceLike {
  address: string;
  name?: string | null;
  write(data: string): Promise<unknown>;
  onDataReceived(listener: (event: { data: string }) => void): ClassicBtSubscriptionLike;
  disconnect(): Promise<unknown>;
  isConnected(): Promise<boolean>;
}

export interface ClassicBtManagerLike {
  /** Paired devices. Classic Bluetooth adapters must be paired in Android settings first. */
  getBondedDevices(): Promise<Array<{ address: string; name?: string | null }>>;
  connectToDevice(
    address: string,
    options?: { delimiter?: string; charset?: string; connectionType?: string },
  ): Promise<ClassicBtDeviceLike>;
}

const LIKELY_NAMES = /(obd|elm|vlink|v-link|vgate|icar|viecar|konnwei|carista|bluedriver|scan|diag)/i;

/**
 * ELM327 over Bluetooth SPP (RFCOMM). The library splits incoming data on a delimiter;
 * the ELM327 prompt is '>' with no newline, so we use '>' as the delimiter and put it
 * back before handing the chunk to the driver (which waits for '>').
 */
export class ClassicBluetoothTransport implements Transport {
  readonly kind = 'bt-classic' as const;
  private device: ClassicBtDeviceLike | null = null;
  private subscription: ClassicBtSubscriptionLike | null = null;
  private listeners = new Set<(chunk: string) => void>();
  private open = false;

  constructor(private readonly manager: ClassicBtManagerLike) {}

  async discover(): Promise<DiscoveredDevice[]> {
    let bonded: Array<{ address: string; name?: string | null }>;
    try {
      bonded = await this.manager.getBondedDevices();
    } catch (e) {
      throw new TransportError(`Could not list paired Bluetooth devices: ${e instanceof Error ? e.message : String(e)}`);
    }
    return bonded
      .map((d) => ({ id: d.address, name: d.name || d.address, transport: 'bt-classic' as const }))
      .sort((a, b) => Number(LIKELY_NAMES.test(b.name)) - Number(LIKELY_NAMES.test(a.name)) || a.name.localeCompare(b.name));
  }

  async connect(deviceId: string): Promise<void> {
    try {
      this.device = await this.manager.connectToDevice(deviceId, { delimiter: '>', charset: 'ascii' });
    } catch (e) {
      throw new TransportError(
        `Bluetooth connection failed: ${e instanceof Error ? e.message : String(e)}. Make sure the adapter is paired and the ignition is on.`,
      );
    }
    this.subscription = this.device.onDataReceived((event) => {
      // The delimiter is stripped by the library; restore it so the driver sees the prompt.
      const text = `${event.data}>`;
      this.listeners.forEach((l) => l(text));
    });
    this.open = true;
  }

  async disconnect(): Promise<void> {
    this.open = false;
    this.subscription?.remove();
    this.subscription = null;
    const device = this.device;
    this.device = null;
    if (device) {
      try {
        await device.disconnect();
      } catch {
        /* already gone */
      }
    }
  }

  isConnected(): boolean {
    return this.open && this.device !== null;
  }

  async write(data: string): Promise<void> {
    if (!this.device || !this.open) throw new TransportError('Bluetooth adapter is not connected');
    try {
      await this.device.write(data);
    } catch (e) {
      this.open = false;
      throw new TransportError(`Bluetooth write failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  onData(listener: (chunk: string) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
