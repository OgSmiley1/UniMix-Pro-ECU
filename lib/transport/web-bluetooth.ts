import { Emitter } from '../util/emitter';
import { Transport, TransportError, TransportInfo, TransportState } from './types';

// Most ELM327 BLE clones expose a Nordic-UART-like service with one write
// characteristic and one notify characteristic. We handle the three most
// common variants seen on consumer OBD adapters.
const SERVICES: {
  service: string;
  write: string;
  notify: string;
  label: string;
}[] = [
  // Nordic UART (used by BLE 4/5 adapters, Vgate iCar 2 BLE, BlueDriver clones)
  {
    service: '6e400001-b5a3-f393-e0a9-e50e24dcca9e',
    write: '6e400002-b5a3-f393-e0a9-e50e24dcca9e',
    notify: '6e400003-b5a3-f393-e0a9-e50e24dcca9e',
    label: 'Nordic UART',
  },
  // Common CSR / cheap ELM327 clones (FFF0)
  {
    service: '0000fff0-0000-1000-8000-00805f9b34fb',
    write: '0000fff2-0000-1000-8000-00805f9b34fb',
    notify: '0000fff1-0000-1000-8000-00805f9b34fb',
    label: 'FFF0 UART',
  },
  // Another variant (FFE0) — HM-10 style modules used by some adapters
  {
    service: '0000ffe0-0000-1000-8000-00805f9b34fb',
    write: '0000ffe1-0000-1000-8000-00805f9b34fb',
    notify: '0000ffe1-0000-1000-8000-00805f9b34fb',
    label: 'FFE0 UART',
  },
];

export class WebBluetoothTransport implements Transport {
  readonly kind = 'ble' as const;
  private device: any = null;
  private writeChar: any = null;
  private notifyChar: any = null;
  private _state: TransportState = 'idle';
  private _info: TransportInfo | null = null;
  private emitter = new Emitter<{
    data: Uint8Array;
    state: { s: TransportState; err?: Error };
  }>();

  static available(): boolean {
    return typeof navigator !== 'undefined' && !!(navigator as any).bluetooth;
  }

  info() {
    return this._info;
  }
  state() {
    return this._state;
  }

  onData(cb: (chunk: Uint8Array) => void) {
    return this.emitter.on('data', cb);
  }
  onState(cb: (s: TransportState, err?: Error) => void) {
    return this.emitter.on('state', ({ s, err }) => cb(s, err));
  }

  private setState(s: TransportState, err?: Error) {
    this._state = s;
    this.emitter.emit('state', { s, err });
  }

  async connect(): Promise<void> {
    if (!WebBluetoothTransport.available()) {
      throw new TransportError('Web Bluetooth not supported in this browser');
    }
    this.setState('scanning');
    try {
      const bt: any = (navigator as any).bluetooth;
      const device = await bt.requestDevice({
        // Accept anything that looks like an ELM327 so the user can pick the
        // adapter by name; we probe known services after connect.
        acceptAllDevices: true,
        optionalServices: SERVICES.map((s) => s.service),
      });
      this.device = device;
      device.addEventListener('gattserverdisconnected', () => {
        this.setState('disconnected');
        this.writeChar = null;
        this.notifyChar = null;
      });
      this.setState('connecting');
      const server = await device.gatt.connect();

      let matched: (typeof SERVICES)[number] | null = null;
      for (const s of SERVICES) {
        try {
          const svc = await server.getPrimaryService(s.service);
          const w = await svc.getCharacteristic(s.write);
          const n = await svc.getCharacteristic(s.notify);
          this.writeChar = w;
          this.notifyChar = n;
          matched = s;
          break;
        } catch {
          // try next
        }
      }
      if (!matched) {
        await device.gatt.disconnect();
        throw new TransportError(
          'No ELM327-compatible UART service found on this adapter',
        );
      }

      await this.notifyChar.startNotifications();
      this.notifyChar.addEventListener(
        'characteristicvaluechanged',
        (ev: any) => {
          const v: DataView = ev.target.value;
          const bytes = new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
          this.emitter.emit('data', bytes);
        },
      );
      this._info = {
        kind: 'ble',
        label: device.name || 'BLE OBD adapter',
        deviceId: device.id,
        vendor: matched.label,
      };
      this.setState('connected');
    } catch (err: any) {
      this.setState('error', err);
      throw err instanceof TransportError
        ? err
        : new TransportError(err?.message || 'BLE connect failed', err);
    }
  }

  async disconnect(): Promise<void> {
    this.setState('disconnecting');
    try {
      if (this.device?.gatt?.connected) await this.device.gatt.disconnect();
    } catch {}
    this.writeChar = null;
    this.notifyChar = null;
    this._info = null;
    this.setState('disconnected');
  }

  async write(bytes: Uint8Array): Promise<void> {
    if (!this.writeChar) throw new TransportError('Not connected');
    // Chunk to 20-byte BLE MTU payloads when needed.
    const CHUNK = 20;
    for (let i = 0; i < bytes.length; i += CHUNK) {
      const slice = bytes.subarray(i, Math.min(bytes.length, i + CHUNK));
      if (this.writeChar.writeValueWithoutResponse) {
        await this.writeChar.writeValueWithoutResponse(slice);
      } else {
        await this.writeChar.writeValue(slice);
      }
    }
  }
}
