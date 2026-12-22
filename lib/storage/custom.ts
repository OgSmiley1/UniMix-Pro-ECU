import { CUSTOM_BASE, ExtraReading, validateReading } from '../obd/extras';
import type { ReadingEdit } from '../obd/session';

/** Things the user added or changed. Kept on this phone only. */
export interface SavedCommand {
  id: string;
  name: string;
  target: string;
  command: string;
}
export interface UserSetup {
  readings: ExtraReading[];
  edits: Record<number, ReadingEdit>;
  pins: number[];
  commands: SavedCommand[];
}

const KEY = 'autiq.setup.v1';
export const EMPTY_SETUP: UserSetup = { readings: [], edits: {}, pins: [], commands: [] };

export function loadSetup(): UserSetup {
  try {
    const s = { ...EMPTY_SETUP, ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<UserSetup>) };
    // A damaged entry must never stop the app from connecting.
    s.readings = s.readings.filter((r) => validateReading(r) === null);
    return s;
  } catch {
    return EMPTY_SETUP;
  }
}

export function saveSetup(s: UserSetup): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* storage full or blocked: the change still applies until the app closes */
  }
}

export const nextCustomKey = (readings: ExtraReading[]) => readings.reduce((m, r) => Math.max(m, r.key), CUSTOM_BASE - 1) + 1;
