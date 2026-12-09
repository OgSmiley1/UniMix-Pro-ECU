export type TransportKind = 'ble' | 'serial' | 'tcp' | 'demo';

export type TransportState =
  | 'idle'
  | 'scanning'
  | 'connecting'
  | 'connected'
  | 'disconnecting'
  | 'disconnected'
  | 'error';

export interface TransportInfo {
  kind: TransportKind;
  label: string;
  deviceId?: string;
  vendor?: string;
}

export interface Transport {
  readonly kind: TransportKind;
  info(): TransportInfo | null;
  state(): TransportState;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  write(bytes: Uint8Array): Promise<void>;
  onData(cb: (chunk: Uint8Array) => void): () => void;
  onState(cb: (s: TransportState, err?: Error) => void): () => void;
}

export class TransportError extends Error {
  constructor(message: string, readonly cause?: unknown) {
    super(message);
    this.name = 'TransportError';
  }
}
