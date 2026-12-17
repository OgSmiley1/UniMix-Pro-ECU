import { TransportKind } from './ecu.types';

export interface DiscoveredDevice {
  id: string;
  name: string;
  transport: TransportKind;
  /** Signal strength for BLE, when known. */
  rssi?: number;
}

/**
 * Byte/text pipe to an adapter or ECU. Implementations: BLE (ELM327 over GATT),
 * USB serial, CAN, and a simulator for development and CI.
 */
export interface Transport {
  readonly kind: TransportKind;
  discover(timeoutMs?: number): Promise<DiscoveredDevice[]>;
  connect(deviceId: string): Promise<void>;
  disconnect(): Promise<void>;
  isConnected(): boolean;
  /** Send raw text (ELM327 commands are ASCII terminated with \r). */
  write(data: string): Promise<void>;
  /** Subscribe to incoming text. Returns an unsubscribe function. */
  onData(listener: (chunk: string) => void): () => void;
}
