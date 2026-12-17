import { Emitter } from '../util/emitter';
import { Transport, TransportError, TransportInfo, TransportState } from './types';

/**
 * Transport that talks to the Android native Bluetooth Classic SPP bridge
 * exposed by MainActivity as `window.AndroidBluetoothNative`. The native
 * layer serializes bytes over an RFCOMM socket; we present the same
 * Transport surface the BLE and USB transports do, so the existing ELM
 * session code works unchanged.
 *
 * Why we need it: the cheap ELM327 clones most Lexus owners buy only speak
 * SPP (service 0x1101), not BLE. Web Bluetooth can't reach them at all.
 * When the app is loaded inside the AutiQ Garage APK, this transport
 * lights up and covers that gap; in a plain browser tab it stays dormant.
 */

type Payload = { address?: string; hex?: string; message?: string; wrote?: number };

export interface NativeBridge {
  isAvailable(): boolean;
  isEnabled(): boolean;
  requestPermissions(): void;
  listPairedDevicesJson(): string;
  connect(address: string): string;
  disconnect(): void;
  writeHex(hex: string): string;
  /** Save a text file to Downloads (Android 10+) or the app's files folder. Returns JSON. */
  saveFile?(name: string, mime: string, text: string): string;
  /** Open the Android share sheet for a text file. Returns JSON. */
  shareFile?(name: string, mime: string, text: string): string;
}

interface AndroidBluetoothFacade {
  __emit(type: 'connected' | 'disconnected' | 'data' | 'error', payload: Payload): void;
  __onPermissionGranted(): void;
  __onPermissionDenied(missing: string[]): void;
  _subscribers: Set<(evt: { type: string; payload: Payload }) => void>;
}

declare global {
  interface Window {
    AndroidBluetoothNative?: NativeBridge;
    AndroidBluetooth?: AndroidBluetoothFacade;
  }
}

function installFacade(): AndroidBluetoothFacade {
  if (typeof window === 'undefined') {
    throw new TransportError('Android bridge requires a window');
  }
  if (window.AndroidBluetooth) return window.AndroidBluetooth;
  const subs = new Set<(evt: { type: string; payload: Payload }) => void>();
  const facade: AndroidBluetoothFacade = {
    _subscribers: subs,
    __emit(type, payload) {
      for (const s of subs) s({ type, payload });
    },
    __onPermissionGranted() {
      for (const s of subs) s({ type: 'permission', payload: { message: 'granted' } as Payload });
    },
    __onPermissionDenied(missing) {
      for (const s of subs) s({ type: 'permission-denied', payload: { message: missing.join(',') } as Payload });
    },
  };
  window.AndroidBluetooth = facade;
  return facade;
}

export interface PairedDevice {
  name: string;
  address: string;
  bondState: number;
  deviceClass: number;
}

export class AndroidBluetoothTransport implements Transport {
  readonly kind = 'ble' as const;
  private _state: TransportState = 'idle';
  private _info: TransportInfo | null = null;
  private emitter = new Emitter<{
    data: Uint8Array;
    state: { s: TransportState; err?: Error };
  }>();
  private offBridge: (() => void) | null = null;

  constructor(private readonly target: PairedDevice) {
    installFacade();
  }

  static available(): boolean {
    return typeof window !== 'undefined' && !!window.AndroidBluetoothNative;
  }

  static requestPermissions(): Promise<boolean> {
    const native = window.AndroidBluetoothNative;
    if (!native) return Promise.resolve(false);
    const facade = installFacade();
    return new Promise((resolve) => {
      const once = (evt: { type: string }) => {
        if (evt.type !== 'permission' && evt.type !== 'permission-denied') return;
        facade._subscribers.delete(once);
        resolve(evt.type === 'permission');
      };
      facade._subscribers.add(once);
      native.requestPermissions();
    });
  }

  static listPairedDevices(): PairedDevice[] {
    const native = window.AndroidBluetoothNative;
    if (!native) return [];
    try {
      return JSON.parse(native.listPairedDevicesJson()) as PairedDevice[];
    } catch {
      return [];
    }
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
    const native = window.AndroidBluetoothNative;
    if (!native) throw new TransportError('Not running inside the AutiQ Android app');
    this.setState('connecting');
    const facade = installFacade();
    this.offBridge = () => {
      facade._subscribers.forEach((fn) => facade._subscribers.delete(fn));
    };
    facade._subscribers.add((evt) => {
      if (evt.type === 'data' && evt.payload.hex) {
        const bytes = hexToBytes(evt.payload.hex);
        this.emitter.emit('data', bytes);
      } else if (evt.type === 'disconnected') {
        this.setState('disconnected');
      } else if (evt.type === 'error') {
        this.setState('error', new TransportError(evt.payload.message || 'bridge error'));
      } else if (evt.type === 'connected') {
        // handled by connect()'s awaited response below.
      }
    });
    const result = JSON.parse(native.connect(this.target.address));
    if (!result.ok) {
      this.setState('error', new TransportError(result.error || 'connect failed'));
      throw new TransportError(result.error || 'connect failed');
    }
    this._info = {
      kind: 'ble',
      label: this.target.name || 'Bluetooth Classic ELM327',
      deviceId: this.target.address,
      vendor: 'SPP (Android native)',
    };
    this.setState('connected');
  }

  async disconnect(): Promise<void> {
    const native = window.AndroidBluetoothNative;
    try {
      native?.disconnect();
    } catch {}
    this.offBridge?.();
    this.offBridge = null;
    this._info = null;
    this.setState('disconnected');
  }

  async write(bytes: Uint8Array): Promise<void> {
    const native = window.AndroidBluetoothNative;
    if (!native) throw new TransportError('Not connected');
    const hex = Array.from(bytes)
      .map((b) => (b & 0xff).toString(16).padStart(2, '0'))
      .join('');
    const result = JSON.parse(native.writeHex(hex));
    if (!result.ok) throw new TransportError(result.error || 'write failed');
  }
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.replace(/[^0-9A-Fa-f]/g, '');
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}
