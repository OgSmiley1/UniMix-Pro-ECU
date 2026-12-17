import { ScanReport } from '@unimix/shared-types';

/** Snake_case export compatible with the standalone OBD Bridge app's JSON. */
export function toRelayJson(report: ScanReport): Record<string, unknown> {
  const dtc = (list: ScanReport['storedDtcs']): Array<{ code: string; description: string }> =>
    list.map((d) => ({ code: d.code, description: d.description }));
  return {
    app: report.app,
    version: report.version,
    scan_id: report.scanId,
    timestamp: report.timestamp,
    vehicle: report.vehicle,
    adapter: report.adapter,
    protocol: report.protocol,
    vin: report.vin,
    battery_voltage: report.batteryVoltage,
    mil: report.mil ? { on: report.mil.on, dtc_count: report.mil.dtcCount } : undefined,
    dtcs: dtc(report.storedDtcs),
    pending_dtcs: dtc(report.pendingDtcs),
    freeze_frame_dtc: report.freezeFrameDtc,
    live: report.live,
    raw: {
      mode_03: report.raw.mode03,
      mode_07: report.raw.mode07,
      freeze_frame: report.raw.freezeFrame,
    },
    notes: report.notes,
  };
}

export interface RelayResult {
  ok: boolean;
  status: number;
  /** Short, truncated server reply for the UI. */
  body: string;
}

export type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string },
) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

/**
 * POST a scan to a relay endpoint as `{"channel":"obd-bridge","payload":<scan>}`.
 * The token is used for this one request only: it is never stored, logged or audited by
 * this function, and callers must not persist it either.
 */
export async function postToRelay(
  endpoint: string,
  token: string,
  report: ScanReport,
  fetchImpl: FetchLike = fetch as unknown as FetchLike,
): Promise<RelayResult> {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new Error('Relay endpoint is not a valid URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('Relay endpoint must start with http:// or https://');
  }
  const response = await fetchImpl(url.toString(), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...(token.trim() ? { Authorization: `Bearer ${token.trim()}` } : {}),
    },
    body: JSON.stringify({ channel: 'obd-bridge', payload: toRelayJson(report) }),
  });
  const text = await response.text().catch(() => '');
  return { ok: response.ok, status: response.status, body: text.slice(0, 500) };
}
