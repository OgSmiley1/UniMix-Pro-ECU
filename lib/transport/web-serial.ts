import { Emitter } from '../util/emitter';
import { Transport, TransportError, TransportInfo, TransportState } from './types';

export class WebSerialTransport implements Transport {
  readonly kind = 'serial' as const;
  private port: any = null;
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private writer: WritableStreamDefaultWriter<Uint8Array> | null = null;
  private _state: TransportState = 'idle';
  private _info: TransportInfo | null = null;
  private emitter = new Emitter<{
    data: Uint8Array;
    state: { s: TransportState; err?: Error };
  }>();
  private readLoop: Promise<void> | null = null;
  private stopping = false;

  static available(): boolean {
    return typeof navigator !== 'undefined' && !!(navigator as any).serial;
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
    if (!WebSerialTransport.available()) {
      throw new TransportError('Web Serial not supported in this browser');
    }
    this.setState('scanning');
    try {
      const serial: any = (navigator as any).serial;
      this.port = await serial.requestPort({});
      this.setState('connecting');
      // ELM327 USB clones typically speak 38400 or 115200 8N1.
      await this.port.open({ baudRate: 38400 });
      this.writer = this.port.writable.getWriter();
      this.reader = this.port.readable.getReader();
      this.stopping = false;
      this.readLoop = this.loop();
      const vendor = this.port.getInfo?.() || {};
      this._info = {
        kind: 'serial',
        label: 'USB OBD adapter',
        vendor: vendor.usbVendorId
          ? `USB ${vendor.usbVendorId.toString(16)}`
          : undefined,
      };
      this.setState('connected');
    } catch (err: any) {
      this.setState('error', err);
      throw new TransportError(err?.message || 'Serial connect failed', err);
    }
  }

  private async loop() {
    try {
      while (!this.stopping && this.reader) {
        const { value, done } = await this.reader.read();
        if (done) break;
        if (value && value.byteLength) this.emitter.emit('data', value);
      }
    } catch (err: any) {
      if (!this.stopping) this.setState('error', err);
    }
  }

  async disconnect(): Promise<void> {
    this.stopping = true;
    this.setState('disconnecting');
    try {
      await this.reader?.cancel();
    } catch {}
    try {
      this.reader?.releaseLock();
    } catch {}
    try {
      this.writer?.releaseLock();
    } catch {}
    try {
      await this.port?.close();
    } catch {}
    this.reader = null;
    this.writer = null;
    this.port = null;
    this._info = null;
    this.setState('disconnected');
  }

  async write(bytes: Uint8Array): Promise<void> {
    if (!this.writer) throw new TransportError('Not connected');
    await this.writer.write(bytes);
  }
}
