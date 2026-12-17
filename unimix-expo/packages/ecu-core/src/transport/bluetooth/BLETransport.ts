import { DiscoveredDevice, Transport } from '@unimix/shared-types';
import { TransportError } from '../../utils/errors';
import { base64Decode, base64Encode } from '../../utils/hex';

/**
 * Structural types matching the subset of react-native-ble-plx that we use. Keeping them
 * here means ecu-core never imports the native module, so it compiles and runs on Node.
 * The mobile app passes its real `new BleManager()` instance in.
 */
export interface BleCharacteristicLike {
  value: string | null;
}

export interface BleSubscriptionLike {
  remove(): void;
}

export interface BleDeviceLike {
  id: string;
  name: string | null;
  rssi: number | null;
  discoverAllServicesAndCharacteristics(): Promise<BleDeviceLike>;
  services(): Promise<Array<{ uuid: string }>>;
  monitorCharacteristicForService(
    serviceUUID: string,
    characteristicUUID: string,
    listener: (error: Error | null, characteristic: BleCharacteristicLike | null) => void,
  ): BleSubscriptionLike;
  writeCharacteristicWithoutResponseForService(
    serviceUUID: string,
    characteristicUUID: string,
    base64Value: string,
  ): Promise<unknown>;
  cancelConnection(): Promise<unknown>;
}

export interface BleManagerLike {
  startDeviceScan(
    uuids: string[] | null,
    options: null,
    listener: (error: Error | null, device: BleDeviceLike | null) => void,
  ): void;
  stopDeviceScan(): void;
  connectToDevice(deviceId: string): Promise<BleDeviceLike>;
}

interface GattProfile {
  service: string;
  notify: string;
  write: string;
}

const full = (short: string): string => `0000${short}-0000-1000-8000-00805f9b34fb`;

/** GATT layouts used by common ELM327 BLE dongles. */
const KNOWN_PROFILES: GattProfile[] = [
  { service: full('ffe0'), notify: full('ffe1'), write: full('ffe1') },
  { service: full('fff0'), notify: full('fff1'), write: full('fff2') },
  { service: '000018f0-0000-1000-8000-00805f9b34fb', notify: '00002af0-0000-1000-8000-00805f9b34fb', write: '00002af1-0000-1000-8000-00805f9b34fb' },
];

const LIKELY_NAMES = /(obd|elm|vlink|v-link|vgate|icar|viecar|konnwei|carista|bluedriver|ios-vlink)/i;
const BLE_CHUNK = 20;

export class BLETransport implements Transport {
  readonly kind = 'ble' as const;
  private device: BleDeviceLike | null = null;
  private subscription: BleSubscriptionLike | null = null;
  private profile: GattProfile | null = null;
  private listeners = new Set<(chunk: string) => void>();

  constructor(private readonly manager: BleManagerLike) {}

  discover(timeoutMs = 6000): Promise<DiscoveredDevice[]> {
    return new Promise((resolve, reject) => {
      const found = new Map<string, DiscoveredDevice>();
      const finish = (): void => {
        this.manager.stopDeviceScan();
        const list = Array.from(found.values()).sort(
          (a, b) => Number(LIKELY_NAMES.test(b.name)) - Number(LIKELY_NAMES.test(a.name)) || (b.rssi ?? -999) - (a.rssi ?? -999),
        );
        resolve(list);
      };
      const timer = setTimeout(finish, timeoutMs);
      this.manager.startDeviceScan(null, null, (error, device) => {
        if (error) {
          clearTimeout(timer);
          this.manager.stopDeviceScan();
          reject(new TransportError(`BLE scan failed: ${error.message}`));
          return;
        }
        if (device && device.name) {
          found.set(device.id, {
            id: device.id,
            name: device.name,
            transport: 'ble',
            rssi: device.rssi ?? undefined,
          });
        }
      });
    });
  }

  async connect(deviceId: string): Promise<void> {
    const device = await this.manager.connectToDevice(deviceId);
    await device.discoverAllServicesAndCharacteristics();
    const services = (await device.services()).map((s) => s.uuid.toLowerCase());
    const profile = KNOWN_PROFILES.find((p) => services.includes(p.service));
    if (!profile) {
      await device.cancelConnection();
      throw new TransportError(
        `Device ${device.name ?? deviceId} has no known ELM327 GATT service (looked for FFE0, FFF0, 18F0).`,
      );
    }
    this.profile = profile;
    this.device = device;
    this.subscription = device.monitorCharacteristicForService(
      profile.service,
      profile.notify,
      (error, characteristic) => {
        if (error || !characteristic?.value) return;
        const text = base64Decode(characteristic.value);
        this.listeners.forEach((l) => l(text));
      },
    );
  }

  async disconnect(): Promise<void> {
    this.subscription?.remove();
    this.subscription = null;
    if (this.device) {
      await this.device.cancelConnection().catch(() => undefined);
    }
    this.device = null;
    this.profile = null;
  }

  isConnected(): boolean {
    return this.device !== null;
  }

  async write(data: string): Promise<void> {
    if (!this.device || !this.profile) throw new TransportError('BLE transport is not connected');
    for (let i = 0; i < data.length; i += BLE_CHUNK) {
      const chunk = data.slice(i, i + BLE_CHUNK);
      await this.device.writeCharacteristicWithoutResponseForService(
        this.profile.service,
        this.profile.write,
        base64Encode(chunk),
      );
    }
  }

  onData(listener: (chunk: string) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
