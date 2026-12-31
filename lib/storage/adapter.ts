/** The adapter that last worked, so the app can go straight back to it. */
export interface LastAdapter {
  name: string;
  address: string;
  /** Protocol the car answered on, so the next connection can skip the search. */
  protocol?: string;
}
const KEY = 'autiq.adapter.v1';

export function loadLastAdapter(): LastAdapter | null {
  try {
    const d = JSON.parse(localStorage.getItem(KEY) ?? 'null') as LastAdapter | null;
    return d?.address ? d : null;
  } catch {
    return null;
  }
}
export function saveLastAdapter(d: LastAdapter): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ name: d.name, address: d.address, protocol: d.protocol }));
  } catch {
    /* storage blocked: the user picks the adapter again next time */
  }
}
