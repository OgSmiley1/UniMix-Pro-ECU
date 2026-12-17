import * as fs from 'fs';
import * as path from 'path';
import { EngineProfile, ScanReport, TelemetrySample, Transport } from '@unimix/shared-types';
import { OBD2Adapter, OBD2_PIDS, ScanStore, matchProfilesByVin } from '@unimix/ecu-core';
import { loadProfiles } from '@unimix/ecu-core/dist/node';
import { findElmOnNetwork, transportFromSpec } from './transports';

export interface CarOptions {
  /** sim | tcp://host:port | serial:PORT */
  car: string;
  /** Allow Mode 04 (clear codes). Off by default. */
  allowClear: boolean;
  /** Folder for session logs (every request and raw reply). */
  logDir: string;
}

/**
 * One live connection to the car, shared by every MCP request. The ELM327 driver queues
 * commands, so concurrent tool calls never interleave on the adapter.
 */
export class CarSession {
  private adapter: OBD2Adapter | null = null;
  private transport: Transport | null = null;
  private connecting: Promise<OBD2Adapter> | null = null;
  readonly scans = new ScanStore();
  readonly profiles: EngineProfile[];
  private logFile: string;
  vin?: string;
  /** The address actually used (after --car auto). */
  resolvedCar?: string;
  protocol?: string;

  constructor(readonly options: CarOptions) {
    this.profiles = (() => {
      // Monorepo layout first, then a "profiles" folder next to the bundled single file.
      for (const dir of [undefined, path.join(__dirname, 'profiles')]) {
        try {
          const list = loadProfiles(dir);
          if (list.length > 0) return list;
        } catch {
          /* try the next location */
        }
      }
      return [];
    })();
    fs.mkdirSync(options.logDir, { recursive: true });
    this.logFile = path.join(options.logDir, `car-session-${new Date().toISOString().replace(/[:.]/g, '-')}.jsonl`);
  }

  get logPath(): string {
    return this.logFile;
  }

  log(kind: string, data: unknown): void {
    try {
      fs.appendFileSync(this.logFile, `${JSON.stringify({ t: new Date().toISOString(), kind, data })}\n`);
    } catch {
      /* logging must never break the car link */
    }
  }

  isConnected(): boolean {
    return this.adapter !== null && (this.transport?.isConnected() ?? false);
  }

  async get(): Promise<OBD2Adapter> {
    if (this.adapter && this.transport?.isConnected()) return this.adapter;
    if (this.connecting) return this.connecting;
    this.connecting = (async () => {
      const spec = this.options.car === 'auto' ? await findElmOnNetwork((m) => this.log('discover', m)) : this.options.car;
      this.resolvedCar = spec;
      const { transport, deviceId } = transportFromSpec(spec);
      // Record raw adapter traffic for later study.
      const origWrite = transport.write.bind(transport);
      transport.write = async (data: string) => {
        this.log('tx', data.trim());
        return origWrite(data);
      };
      transport.onData((chunk) => this.log('rx', chunk.replace(/\r/g, '\\r')));
      const adapter = new OBD2Adapter(transport, deviceId);
      await adapter.connect();
      const meta = await adapter.readMetadata().catch(() => undefined);
      this.vin = meta?.identity.vin;
      this.protocol = meta?.identity.protocol;
      this.transport = transport;
      this.adapter = adapter;
      this.log('connected', { car: this.options.car, vin: this.vin, protocol: this.protocol });
      return adapter;
    })();
    try {
      return await this.connecting;
    } finally {
      this.connecting = null;
    }
  }

  profileMatches(): EngineProfile[] {
    return this.vin ? matchProfilesByVin(this.profiles, this.vin) : [];
  }

  async scan(deep: boolean, vehicle?: ScanReport['vehicle']): Promise<ScanReport> {
    const adapter = await this.get();
    const report = await adapter.runScan({ scanId: `mcp-${Date.now().toString(36)}`, deep, vehicle });
    this.scans.add(report);
    // A scan returned to Claude in the chat is visible to the user: it counts as exported.
    this.scans.markExported(report.scanId, 'download');
    this.log('scan', report);
    return report;
  }

  /** Read selected live values once. */
  async readLive(keys?: string[]): Promise<TelemetrySample> {
    const adapter = await this.get();
    const driver = adapter.elm;
    const sample: TelemetrySample = { timestamp: Date.now() };
    const defs = OBD2_PIDS.filter((d) => !keys || keys.length === 0 || keys.includes(d.key));
    for (const def of defs) {
      try {
        const data = await driver.queryPid(0x01, def.pid, 1500);
        if (data.length >= def.bytes) (sample as unknown as Record<string, number>)[def.key] = Math.round(def.decode(data) * 100) / 100;
      } catch {
        /* not supported by this car */
      }
    }
    return sample;
  }

  async close(): Promise<void> {
    await this.adapter?.disconnect().catch(() => undefined);
    this.adapter = null;
    this.transport = null;
  }
}
