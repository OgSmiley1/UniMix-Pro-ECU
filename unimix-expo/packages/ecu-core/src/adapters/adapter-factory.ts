import { ECUFamily, Transport } from '@unimix/shared-types';
import { ECUAdapter } from './base/ECUAdapter.interface';
import { OBD2Adapter } from './obd2/OBD2Adapter';
import { ApexiAdapter, HaltechAdapter, MotecAdapter, UnichipAdapter } from './planned/families';

export interface SupportedFamily {
  family: ECUFamily;
  name: string;
  status: 'available' | 'planned';
}

export const SUPPORTED_FAMILIES: SupportedFamily[] = [
  { family: 'obd2', name: 'Generic OBD-II (ELM327)', status: 'available' },
  { family: 'haltech', name: 'Haltech', status: 'planned' },
  { family: 'motec', name: 'MoTeC', status: 'planned' },
  { family: 'unichip', name: 'Unichip', status: 'planned' },
  { family: 'apexi', name: "A'PEXi", status: 'planned' },
];

export function createAdapter(family: ECUFamily, transport: Transport, deviceId?: string): ECUAdapter {
  switch (family) {
    case 'obd2':
      return new OBD2Adapter(transport, deviceId);
    case 'haltech':
      return new HaltechAdapter(transport);
    case 'motec':
      return new MotecAdapter(transport);
    case 'unichip':
      return new UnichipAdapter(transport);
    case 'apexi':
      return new ApexiAdapter(transport);
    default:
      throw new Error(`Unsupported ECU family: ${family}`);
  }
}
