import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { TelemetrySample, TunePlan } from '@unimix/shared-types';
import {
  POPS_GUIDE,
  TUNE_SWITCHES,
  assertReadOnly,
  evaluateTunePlan,
  formatReportText,
  knowledgeFor,
  describeDtc,
  parseNegativeResponse,
} from '@unimix/ecu-core';
import { CarSession } from './car';

type Text = { content: Array<{ type: 'text'; text: string }>; isError?: boolean };
const text = (t: string): Text => ({ content: [{ type: 'text', text: t }] });
const json = (label: string, data: unknown): Text => text(`${label}\n${JSON.stringify(data, null, 2)}`);
const fail = (e: unknown): Text => ({ content: [{ type: 'text', text: `Error: ${e instanceof Error ? e.message : String(e)}` }], isError: true });

const LIVE_KEYS = [
  'rpm', 'speedKph', 'throttlePct', 'coolantC', 'intakeAirC', 'mafGs', 'mapKpa', 'timingAdvanceDeg', 'engineLoadPct',
  'shortFuelTrimPct', 'longFuelTrimPct', 'shortFuelTrimB2Pct', 'longFuelTrimB2Pct', 'afr', 'batteryV',
  'runTimeSec', 'milDistanceKm', 'distanceSinceClearKm',
] as const;

const SAFETY =
  'Read-only: writes, flashing, resets, security access and session changes are blocked in code. ' +
  'Never ask the driver to look at the phone or laptop while driving; a passenger or a parked car only.';

function summarise(samples: TelemetrySample[]): Record<string, { min: number; max: number; avg: number }> {
  const out: Record<string, { min: number; max: number; avg: number }> = {};
  for (const key of LIVE_KEYS) {
    const vals = samples.map((s) => (s as unknown as Record<string, number | undefined>)[key]).filter((v): v is number => typeof v === 'number');
    if (vals.length === 0) continue;
    const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
    out[key] = { min: Math.min(...vals), max: Math.max(...vals), avg: Math.round(avg * 100) / 100 };
  }
  return out;
}

export function registerCarTools(server: McpServer, car: CarSession): void {
  server.registerTool(
    'car_status',
    {
      title: 'Car connection status',
      description: `Connect to the car (if not connected) and report VIN, protocol, matching engine profile and safety settings. ${SAFETY}`,
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => {
      try {
        await car.get();
        const profiles = car.profileMatches().map((p) => `${p.make} ${p.model} (${p.engine})`);
        return json('Car connected.', {
          address: car.resolvedCar ?? car.options.car,
          vin: car.vin ?? 'not reported',
          protocol: car.protocol ?? 'unknown',
          profileMatches: profiles,
          clearingCodes: car.options.allowClear ? 'allowed with confirmation' : 'disabled (start the bridge with --allow-clear to enable)',
          sessionLog: car.logPath,
        });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'car_scan',
    {
      title: 'Full diagnostic scan',
      description:
        'Full scan: stored/pending codes on every standard computer, freeze frame with values, emissions self-tests, both fuel-trim banks, battery, live snapshot and a plain-language diagnosis with likely causes and next steps. ' +
        'deep=true also probes every other module on the CAN bus read-only (ABS, airbag, body...) and only runs with the engine OFF and ignition ON. ' +
        SAFETY,
      inputSchema: {
        deep: z.boolean().optional().describe('Probe all modules (engine must be off, ignition on). Takes about a minute.'),
        make: z.string().optional(),
        model: z.string().optional(),
        year: z.number().int().optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ deep, make, model, year }) => {
      try {
        const report = await car.scan(deep === true, make || model || year ? { make, model, year } : undefined);
        const modules = (report.modules ?? []).map((m) => ({ address: m.address, protocol: m.protocol, dtcs: m.dtcs, raw: m.raw }));
        return {
          content: [
            { type: 'text', text: formatReportText(report) },
            {
              type: 'text',
              text: `RAW DATA (scanId ${report.scanId})\n${JSON.stringify({ supportedPids: report.supportedPids, raw: report.raw, ecus: report.ecus, modules, live: report.live, freezeFrameData: report.freezeFrameData, mil: report.mil }, null, 2)}`,
            },
          ],
        };
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'car_live',
    {
      title: 'Read live data',
      description: `Read live sensor values, optionally several samples in a row. Keys: ${LIVE_KEYS.join(', ')}. Leave keys empty for everything the car supports. ${SAFETY}`,
      inputSchema: {
        keys: z.array(z.enum(LIVE_KEYS)).optional(),
        samples: z.number().int().min(1).max(30).optional(),
        intervalMs: z.number().int().min(0).max(5000).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ keys, samples, intervalMs }) => {
      try {
        const out: TelemetrySample[] = [];
        for (let i = 0; i < (samples ?? 1); i++) {
          out.push(await car.readLive(keys as string[] | undefined));
          if (intervalMs && i < (samples ?? 1) - 1) await new Promise((r) => setTimeout(r, intervalMs));
        }
        car.log('live', out);
        return json(out.length === 1 ? 'Live values:' : `Live values (${out.length} samples) with summary:`, out.length === 1 ? out[0] : { summary: summarise(out), samples: out });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'car_log',
    {
      title: 'Record a drive log',
      description: `Record the main engine values for a number of seconds (idle test, rev test, or a passenger-run drive) and return min/max/average plus all samples. ${SAFETY}`,
      inputSchema: {
        seconds: z.number().int().min(5).max(300),
        keys: z.array(z.enum(LIVE_KEYS)).optional().describe('Default: rpm, speed, load, throttle, coolant, intake, MAF, both trim banks, voltage'),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ seconds, keys }) => {
      try {
        const wanted = (keys as string[] | undefined) ?? ['rpm', 'speedKph', 'engineLoadPct', 'throttlePct', 'coolantC', 'intakeAirC', 'mafGs', 'shortFuelTrimPct', 'longFuelTrimPct', 'shortFuelTrimB2Pct', 'longFuelTrimB2Pct', 'batteryV'];
        const end = Date.now() + seconds * 1000;
        const samples: TelemetrySample[] = [];
        while (Date.now() < end) samples.push(await car.readLive(wanted));
        car.log('drive-log', samples);
        return json(`Recorded ${samples.length} samples over ${seconds} s.`, { summary: summarise(samples), samples });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'car_raw',
    {
      title: 'Send a raw read-only request',
      description:
        'Talk to the car directly: send one hex diagnostic request (e.g. "0100", "0902", "2101", "22F190", "1902FF") to the default address or a specific module (11-bit CAN, e.g. "7E0" engine, "7E1" gearbox, or a module found by a deep scan). ' +
        'Only read services are allowed (01,02,03,06,07,09,0A,12,13,17,18,19,1A,21,22,3E). Use this to explore manufacturer data. ' +
        SAFETY,
      inputSchema: {
        request: z.string().regex(/^[0-9A-Fa-f ]+$/),
        address: z.string().regex(/^7[0-9A-Fa-f]{2}$/).optional().describe('Module request ID 700-7FF; response is read from ID+8'),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ request, address }) => {
      try {
        assertReadOnly(request);
        const adapter = await car.get();
        const driver = adapter.elm;
        let lines: string[];
        if (address) {
          const id = parseInt(address, 16);
          await driver.send(`ATSH${address.toUpperCase()}`, 1500);
          await driver.send(`ATCRA${(id + 8).toString(16).toUpperCase()}`, 1500).catch(() => undefined);
          try {
            lines = await driver.sendReadOnly(request, 4000);
          } finally {
            await driver.send('ATAR', 1500).catch(() => undefined);
            await driver.send('ATSH7DF', 1500).catch(() => undefined);
          }
        } else {
          lines = await driver.sendReadOnly(request, 4000);
        }
        const neg = parseNegativeResponse(lines);
        car.log('raw', { request, address, lines });
        return json(`Reply to ${request}${address ? ` at ${address}` : ''}:`, { lines, negativeResponse: neg ?? null });
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'car_explain_code',
    {
      title: 'Explain a trouble code',
      description: 'Plain-language meaning, severity, likely causes (most likely first) and what to check, for any trouble code.',
      inputSchema: { code: z.string().regex(/^[PCBUpcbu][0-9A-Fa-f]{4}$/) },
      annotations: { readOnlyHint: true },
    },
    async ({ code }) => {
      const c = code.toUpperCase();
      return json(`${c}: ${describeDtc(c)}`, knowledgeFor(c));
    },
  );

  server.registerTool(
    'car_tune_plan',
    {
      title: 'Check a tune plan (no writes)',
      description:
        'Evaluate tune switches (fuel, air/MAF rescale, throttle map, ignition, rev limit, pops & bangs, launch, fan, idle) against the engine profile and the tuning hardware fitted. ' +
        'Returns per switch: stock / plan-ready / needs-hardware / blocked, with reasons and risks. Nothing is written to the car. ' +
        `Switch ids: ${TUNE_SWITCHES.map((s) => s.id).join(', ')}.`,
      inputSchema: {
        values: z.record(z.string(), z.union([z.boolean(), z.number()])),
        hardware: z.enum(['none', 'standalone', 'piggyback', 'reflash']),
        catalyticConverters: z.boolean(),
        trackOnly: z.boolean(),
        fuelOctane: z.number().int().min(85).max(110),
        acknowledged: z.array(z.string()).optional(),
        profileId: z.string().optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) => {
      const profile = car.profiles.find((p) => p.id === args.profileId) ?? car.profileMatches()[0];
      const plan: TunePlan = {
        profileId: profile?.id,
        setup: { hardware: args.hardware, catalyticConverters: args.catalyticConverters, trackOnly: args.trackOnly, fuelOctane: args.fuelOctane },
        values: args.values,
        acknowledged: args.acknowledged ?? [],
      };
      const result = evaluateTunePlan(plan, profile);
      return json(result.summary, { profile: profile ? `${profile.make} ${profile.model} ${profile.engine}` : 'none', ...result, popsGuide: args.values.popsAndBangs ? POPS_GUIDE : undefined });
    },
  );

  server.registerTool(
    'car_clear_codes',
    {
      title: 'Clear trouble codes (Mode 04)',
      description:
        'Erase stored codes and freeze frame. Disabled unless the bridge was started with --allow-clear. Requires a scan from this session and the exact confirmation text "CLEAR CODES". ' +
        'Only use after the user has explicitly asked in the chat and after the fault is fixed.',
      inputSchema: { scanId: z.string(), confirmation: z.string() },
      annotations: { destructiveHint: true },
    },
    async ({ scanId, confirmation }) => {
      try {
        if (!car.options.allowClear) throw new Error('Clearing is disabled on this bridge. Restart it with --allow-clear if the user wants this.');
        if (confirmation !== 'CLEAR CODES') throw new Error('Confirmation text must be exactly "CLEAR CODES".');
        car.scans.assertClearAllowed({ confirmed: true, scanId });
        const adapter = await car.get();
        const out = await adapter.clearDtcs();
        car.scans.consume(scanId);
        car.log('clear', out);
        return json('Clear sent. Re-checked stored codes:', { response: out.response, remaining: out.remaining });
      } catch (e) {
        return fail(e);
      }
    },
  );
}
