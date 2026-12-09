import { LexusIsVariant } from '../vehicles/lexus-is';

export interface SavedVehicle {
  id: string;
  nickname: string;
  vin: string | null;
  variantId: string | null;
  firstSeen: number;
  lastSeen: number;
  notes?: string;
}

export interface InspectionRecord {
  id: string;
  vehicleId: string;
  startedAt: number;
  endedAt?: number;
  protocol?: string;
  adapter?: string;
  dtcs: { code: string; description?: string; kind: string; ecu?: string }[];
  readings?: Record<string, number | null>;
}

const KEY_VEHICLES = 'autiq.garage.vehicles.v1';
const KEY_INSPECTIONS = 'autiq.garage.inspections.v1';

const safe = <T,>(get: () => T, fallback: T): T => {
  try {
    return get();
  } catch {
    return fallback;
  }
};

export function listVehicles(): SavedVehicle[] {
  if (typeof localStorage === 'undefined') return [];
  return safe(() => {
    const raw = localStorage.getItem(KEY_VEHICLES);
    return raw ? (JSON.parse(raw) as SavedVehicle[]) : [];
  }, []);
}

export function saveVehicle(v: SavedVehicle): void {
  if (typeof localStorage === 'undefined') return;
  const all = listVehicles().filter((x) => x.id !== v.id);
  all.push(v);
  localStorage.setItem(KEY_VEHICLES, JSON.stringify(all));
}

export function removeVehicle(id: string): void {
  if (typeof localStorage === 'undefined') return;
  const all = listVehicles().filter((v) => v.id !== id);
  localStorage.setItem(KEY_VEHICLES, JSON.stringify(all));
}

export function upsertFromDetection(
  vin: string | null,
  variant: LexusIsVariant | null,
): SavedVehicle {
  const all = listVehicles();
  const existing = vin ? all.find((v) => v.vin === vin) : undefined;
  const now = Date.now();
  const rec: SavedVehicle = existing
    ? { ...existing, lastSeen: now, variantId: variant?.id ?? existing.variantId, vin }
    : {
        id: `veh_${now}_${Math.floor(Math.random() * 1e6)}`,
        nickname: variant ? variant.engine : vin ? `Vehicle ${vin.slice(-6)}` : 'Unidentified',
        vin,
        variantId: variant?.id ?? null,
        firstSeen: now,
        lastSeen: now,
      };
  saveVehicle(rec);
  return rec;
}

export function listInspections(): InspectionRecord[] {
  if (typeof localStorage === 'undefined') return [];
  return safe(() => {
    const raw = localStorage.getItem(KEY_INSPECTIONS);
    return raw ? (JSON.parse(raw) as InspectionRecord[]) : [];
  }, []);
}

export function saveInspection(rec: InspectionRecord): void {
  if (typeof localStorage === 'undefined') return;
  const all = listInspections().filter((r) => r.id !== rec.id);
  all.push(rec);
  localStorage.setItem(KEY_INSPECTIONS, JSON.stringify(all.slice(-200)));
}
