import type { ClearReport, ModuleReport } from '../obd/modules';

/** What is remembered about one code in one module. Kept on this phone only. */
export interface Known {
  first: number;
  last: number;
  /** When a clear last removed it. */
  cleared?: number;
}
export type CodeHistory = Record<string, Known>;
export type CodeNote = { kind: 'new' } | { kind: 'back'; since: number } | { kind: 'seen'; since: number };

const KEY = 'autiq.codes.v1';
const id = (module: string, code: string) => `${module}/${code}`;

export function loadHistory(): CodeHistory {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as CodeHistory;
  } catch {
    return {};
  }
}
export function saveHistory(h: CodeHistory): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(h));
  } catch {
    /* storage blocked: history lasts until the app closes */
  }
}

/** Add a scan to the history and say what is known about each code found. */
export function recordScan(h: CodeHistory, reports: ModuleReport[], now = Date.now()): { history: CodeHistory; notes: Record<string, CodeNote> } {
  const history = { ...h };
  const notes: Record<string, CodeNote> = {};
  for (const r of reports) {
    for (const d of r.codes) {
      const k = id(r.module.id, d.code);
      const old = history[k];
      notes[k] = !old ? { kind: 'new' } : old.cleared && old.cleared >= old.last ? { kind: 'back', since: old.cleared } : { kind: 'seen', since: old.first };
      history[k] = { first: old?.first ?? now, last: now, cleared: old?.cleared };
    }
  }
  return { history, notes };
}

/** Mark codes as cleared only when the second read proved them gone. */
export function recordClears(h: CodeHistory, before: ModuleReport[], clears: ClearReport[], now = Date.now()): CodeHistory {
  const history = { ...h };
  for (const c of clears) {
    if (!c.after || c.after.status !== 'read') continue;
    const left = new Set(c.after.codes.map((d) => d.code));
    for (const d of before.find((r) => r.module.id === c.module.id)?.codes ?? []) {
      const k = id(c.module.id, d.code);
      if (!left.has(d.code)) history[k] = { first: history[k]?.first ?? now, last: history[k]?.last ?? now, cleared: now };
    }
  }
  return history;
}
export const noteKey = id;
