import * as fs from 'fs';
import * as path from 'path';
import { LOG_DIR } from '../utils/logger';

export interface AuditEvent {
  action: string;
  sessionId?: string;
  detail?: Record<string, unknown>;
}

/** Append-only JSON Lines audit trail for anything that can change an ECU. */
export class AuditLogService {
  private readonly file = path.join(LOG_DIR, 'audit.jsonl');

  record(event: AuditEvent): void {
    const line = JSON.stringify({ at: new Date().toISOString(), ...event });
    fs.appendFileSync(this.file, `${line}\n`, 'utf8');
  }

  tail(limit = 50): unknown[] {
    if (!fs.existsSync(this.file)) return [];
    const lines = fs.readFileSync(this.file, 'utf8').trim().split('\n').filter(Boolean);
    return lines.slice(-limit).map((l) => JSON.parse(l) as unknown);
  }
}
