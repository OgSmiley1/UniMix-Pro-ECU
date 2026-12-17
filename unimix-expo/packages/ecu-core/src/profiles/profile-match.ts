import { EngineProfile } from '@unimix/shared-types';
import { wmiOf } from '../utils/vin';

export function findProfileById(profiles: EngineProfile[], id: string): EngineProfile | undefined {
  return profiles.find((p) => p.id === id);
}

/**
 * Coarse VIN match using the WMI prefix. A WMI identifies the manufacturer, not the engine,
 * so several candidates are normally returned and the user (or a later engine-code read)
 * picks the right one.
 */
export function matchProfilesByVin(profiles: EngineProfile[], vin: string): EngineProfile[] {
  const wmi = wmiOf(vin);
  return profiles.filter((p) => (p.vinWmiPrefixes ?? []).some((prefix) => wmi.startsWith(prefix.toUpperCase())));
}
