import { Emitter } from '../util/emitter';
import { asciiEncode } from '../util/hex';
import { Transport, TransportInfo, TransportState } from './types';

// Deterministic simulated ELM327 for development ONLY. The UI must label
// sessions on this transport as DEMO and never present its values as real
// vehicle data. Used in Storybook and tests, never auto-selected on launch.
export class DemoTransport implements Transport {
  readonly kind = 'demo' as const;
  private _state: TransportState = 'idle';
  private _info: TransportInfo | null = null;
  private emitter = new Emitter<{
    data: Uint8Array;
    state: { s: TransportState; err?: Error };
  }>();
  private idx = 0;
  // Representative Lexus IS-350 idle → part-throttle sweep.
  private rpmSteps = [825, 850, 1850, 2400, 3100, 2650, 1500, 950];
  private speedSteps = [0, 0, 18, 42, 55, 48, 28, 10];
  private throttleSteps = [12, 14, 32, 48, 61, 42, 22, 12];
  private loadSteps = [18, 20, 38, 55, 66, 48, 28, 20];
  private stftSteps = [-2, -1, 3, 5, 6, 3, 0, -2];
  private ltftSteps = [4, 4, 4, 5, 5, 4, 4, 4];
  private mafSteps = [3.2, 3.5, 11.8, 24, 42, 31, 14, 5];
  private advSteps = [12, 12, 18, 22, 24, 20, 15, 10];

  info() { return this._info; }
  state() { return this._state; }
  onData(cb: (chunk: Uint8Array) => void) { return this.emitter.on('data', cb); }
  onState(cb: (s: TransportState, err?: Error) => void) { return this.emitter.on('state', ({ s, err }) => cb(s, err)); }
  private setState(s: TransportState) { this._state = s; this.emitter.emit('state', { s }); }

  async connect() {
    this.setState('connecting');
    this._info = { kind: 'demo', label: 'Simulated ELM327 v1.5 (demo)' };
    this.setState('connected');
  }
  async disconnect() {
    this.setState('disconnected');
    this._info = null;
  }

  private respond(line: string) {
    const out = asciiEncode(line + '\r\r>');
    queueMicrotask(() => this.emitter.emit('data', out));
  }

  private frame(headerBytes: string, payload: string): string {
    // ELM327 with ATH1 ATS0: headerless-space line like "7E8 04 41 0C 1A F8"
    // but with spaces collapsed. We keep spaces so the fixture is easy to
    // read and the parser's whitespace strip handles it.
    const len = payload.replace(/\s/g, '').length / 2;
    const lenHex = len.toString(16).padStart(2, '0').toUpperCase();
    return `${headerBytes} ${lenHex} ${payload}`;
  }

  private h2(n: number): string {
    return (n & 0xff).toString(16).padStart(2, '0').toUpperCase();
  }

  async write(bytes: Uint8Array): Promise<void> {
    const cmd = new TextDecoder()
      .decode(bytes)
      .replace(/[\r\n>]/g, '')
      .trim()
      .toUpperCase();
    // AT commands
    if (cmd.startsWith('AT')) {
      if (cmd === 'ATZ') return this.respond('ELM327 v1.5');
      if (cmd === 'ATI') return this.respond('ELM327 v1.5');
      if (cmd === 'ATRV') return this.respond('13.8V');
      if (cmd === 'ATDPN') return this.respond('6'); // ISO 15765-4 CAN 11/500
      return this.respond('OK');
    }
    // Rotate the demo idx on every Mode 01 call so traces move.
    const bump = cmd.startsWith('01');
    const i = this.idx % this.rpmSteps.length;
    if (bump && cmd === '010C') this.idx++;

    if (cmd === '0100')
      return this.respond(this.frame('7E8', '41 00 BE 3F A8 13'));
    if (cmd === '0101')
      return this.respond(this.frame('7E8', '41 01 00 07 65 04'));
    if (cmd === '010C') {
      const rpm = this.rpmSteps[i];
      const raw = Math.round(rpm * 4);
      return this.respond(
        this.frame('7E8', `41 0C ${this.h2(raw >> 8)} ${this.h2(raw)}`),
      );
    }
    if (cmd === '010D')
      return this.respond(this.frame('7E8', `41 0D ${this.h2(this.speedSteps[i])}`));
    if (cmd === '0105')
      return this.respond(this.frame('7E8', `41 05 ${this.h2(88 + 40)}`)); // 88 °C
    if (cmd === '010F')
      return this.respond(this.frame('7E8', `41 0F ${this.h2(28 + 40)}`)); // IAT 28 °C
    if (cmd === '0111') {
      const tp = Math.round((this.throttleSteps[i] * 255) / 100);
      return this.respond(this.frame('7E8', `41 11 ${this.h2(tp)}`));
    }
    if (cmd === '0104') {
      const ld = Math.round((this.loadSteps[i] * 255) / 100);
      return this.respond(this.frame('7E8', `41 04 ${this.h2(ld)}`));
    }
    if (cmd === '0106') {
      const raw = Math.round(this.stftSteps[i] * (128 / 100) + 128);
      return this.respond(this.frame('7E8', `41 06 ${this.h2(raw)}`));
    }
    if (cmd === '0107') {
      const raw = Math.round(this.ltftSteps[i] * (128 / 100) + 128);
      return this.respond(this.frame('7E8', `41 07 ${this.h2(raw)}`));
    }
    if (cmd === '010E') {
      const raw = Math.round((this.advSteps[i] + 64) * 2);
      return this.respond(this.frame('7E8', `41 0E ${this.h2(raw)}`));
    }
    if (cmd === '0110') {
      const raw = Math.round(this.mafSteps[i] * 100);
      return this.respond(
        this.frame('7E8', `41 10 ${this.h2(raw >> 8)} ${this.h2(raw)}`),
      );
    }
    if (cmd === '012F') return this.respond(this.frame('7E8', '41 2F B4'));
    if (cmd === '0142') {
      const v = 13.9;
      const raw = Math.round(v * 1000);
      return this.respond(
        this.frame('7E8', `41 42 ${this.h2(raw >> 8)} ${this.h2(raw)}`),
      );
    }
    // Enhanced probes (multi-ECU scan)
    if (cmd === '03') {
      // Count 2: P0301 and P0133
      return this.respond(this.frame('7E8', '43 02 03 01 01 33'));
    }
    if (cmd === '07') return this.respond(this.frame('7E8', '47 00'));
    if (cmd === '0A') return this.respond(this.frame('7E8', '4A 00'));
    if (cmd === '04') return this.respond(this.frame('7E8', '44 00'));
    if (cmd === '0902') {
      // Return a VIN as a multi-frame response: pretend as one for demo.
      // In real ELM327 this is a 5-frame sequence. We short-circuit by
      // sending a first+consecutive pair that reassembles.
      const vin = 'JTHBK262625001234'; // Lexus IS 250 GSE20 pattern
      const bytes = Array.from(vin).map((c) => c.charCodeAt(0));
      // Build ISO-TP first frame 0x10 LL + service 49 02 01 + first 4 bytes of VIN
      const total = 1 + 1 + 1 + bytes.length; // 49 02 01 + VIN chars
      const ff = `10 ${this.h2(total)} 49 02 01 ${this.h2(bytes[0])} ${this.h2(bytes[1])} ${this.h2(bytes[2])}`;
      // Consecutive frames
      const cf1 = `21 ${bytes.slice(3, 10).map(this.h2).join(' ')}`;
      const cf2 = `22 ${bytes.slice(10, 17).map(this.h2).join(' ')}`;
      return this.respond(`7E8 ${ff}\r7E8 ${cf1}\r7E8 ${cf2}`);
    }
    if (cmd === '0904') {
      // CAL-ID "32F08000" ASCII
      const cal = '32F08000';
      const bytes = Array.from(cal).map((c) => c.charCodeAt(0));
      return this.respond(
        this.frame('7E8', `49 04 01 ${bytes.map(this.h2).join(' ')}`),
      );
    }
    return this.respond('NO DATA');
  }
}
