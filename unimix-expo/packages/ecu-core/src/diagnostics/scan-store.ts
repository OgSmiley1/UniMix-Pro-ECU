import { ClearDtcRequest, ScanReport } from '@unimix/shared-types';

export type ExportChannel = 'download' | 'relay';

export interface StoredScan {
  report: ScanReport;
  exportedVia: ExportChannel[];
}

/** Thrown when Mode 04 is refused. `kind` lets callers map it to a status code / message. */
export class ClearGateError extends Error {
  constructor(
    readonly kind: 'not-confirmed' | 'unknown-scan' | 'not-exported',
    message: string,
  ) {
    super(message);
    this.name = 'ClearGateError';
  }
}

/**
 * Keeps scans of the current session and enforces the "clear codes" rules in ONE place,
 * so the backend and the phone app cannot drift apart:
 *   1. the user explicitly confirmed, and
 *   2. the scan being cleared was exported (saved/shared) or relayed first,
 * because clearing erases the freeze frame and stored codes that explain the fault.
 */
export class ScanStore {
  private readonly scans = new Map<string, StoredScan>();

  add(report: ScanReport): void {
    this.scans.set(report.scanId, { report, exportedVia: [] });
  }

  get(scanId: string): StoredScan | undefined {
    return this.scans.get(scanId);
  }

  latest(): StoredScan | undefined {
    return Array.from(this.scans.values()).pop();
  }

  markExported(scanId: string, via: ExportChannel): void {
    const s = this.scans.get(scanId);
    if (!s) throw new ClearGateError('unknown-scan', `Unknown scan "${scanId}"`);
    if (!s.exportedVia.includes(via)) s.exportedVia.push(via);
  }

  /** Throws ClearGateError unless clearing is allowed. */
  assertClearAllowed(req: ClearDtcRequest): StoredScan {
    if (req.confirmed !== true) {
      throw new ClearGateError('not-confirmed', 'Clearing codes requires "confirmed": true');
    }
    const scan = this.scans.get(req.scanId);
    if (!scan) {
      throw new ClearGateError('unknown-scan', 'Run a scan first, then export it, before clearing codes.');
    }
    if (scan.exportedVia.length === 0) {
      throw new ClearGateError(
        'not-exported',
        'Export or relay this scan first. Clearing erases the stored codes and freeze frame.',
      );
    }
    return scan;
  }

  /** After a successful clear the old scan no longer reflects the car: require a new export. */
  consume(scanId: string): void {
    this.scans.delete(scanId);
  }

  clear(): void {
    this.scans.clear();
  }
}
