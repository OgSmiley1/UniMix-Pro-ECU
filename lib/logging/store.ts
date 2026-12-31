import { DriveLog, DriveLogSummary, summarize } from './recorder';

/**
 * Saved drive logs. IndexedDB in the browser and in the Android WebView
 * (it holds far more than localStorage); an in-memory map when IndexedDB is
 * unavailable, e.g. in tests or a private window.
 */
export interface LogStore {
  save(log: DriveLog): Promise<void>;
  list(): Promise<DriveLogSummary[]>;
  get(id: string): Promise<DriveLog | null>;
  remove(id: string): Promise<void>;
}

export class MemoryLogStore implements LogStore {
  private logs = new Map<string, DriveLog>();
  async save(log: DriveLog) {
    this.logs.set(log.id, log);
  }
  async list() {
    return Array.from(this.logs.values())
      .map(summarize)
      .sort((a, b) => b.startedAt - a.startedAt);
  }
  async get(id: string) {
    return this.logs.get(id) ?? null;
  }
  async remove(id: string) {
    this.logs.delete(id);
  }
}

const DB = 'autiq-garage';
const STORE = 'drive-logs';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(STORE, mode);
        const r = fn(t.objectStore(STORE));
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      }),
  );
}

export class IdbLogStore implements LogStore {
  async save(log: DriveLog) {
    await tx('readwrite', (s) => s.put(log));
  }
  async list() {
    const all = (await tx('readonly', (s) => s.getAll())) as DriveLog[];
    return all.map(summarize).sort((a, b) => b.startedAt - a.startedAt);
  }
  async get(id: string) {
    return ((await tx('readonly', (s) => s.get(id))) as DriveLog | undefined) ?? null;
  }
  async remove(id: string) {
    await tx('readwrite', (s) => s.delete(id));
  }
}

export function createLogStore(): LogStore {
  try {
    if (typeof indexedDB !== 'undefined') return new IdbLogStore();
  } catch {
    /* fall through */
  }
  return new MemoryLogStore();
}

/**
 * Hand a CSV to the user. Inside the AutiQ Android app the native bridge
 * saves it to Downloads or opens the share sheet; in a browser it downloads.
 */
export function exportCsv(fileName: string, csv: string, how: 'save' | 'share' = 'save', mime = 'text/csv'): { ok: boolean; where: string } {
  const native = typeof window !== 'undefined' ? window.AndroidBluetoothNative : undefined;
  if (native && (how === 'save' ? native.saveFile : native.shareFile)) {
    try {
      // Android only accepts these called on the bridge object itself.
      const res = JSON.parse(how === 'save' ? native.saveFile!(fileName, mime, csv) : native.shareFile!(fileName, mime, csv));
      return res.ok ? { ok: true, where: res.value?.where ?? (how === 'save' ? 'Downloads' : 'share sheet') } : { ok: false, where: res.error ?? 'failed' };
    } catch (e) {
      return { ok: false, where: (e as Error).message };
    }
  }
  if (typeof document === 'undefined') return { ok: false, where: 'no document' };
  const url = URL.createObjectURL(new Blob([csv], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return { ok: true, where: 'browser download' };
}
