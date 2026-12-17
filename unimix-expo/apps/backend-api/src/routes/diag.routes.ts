import { Router } from 'express';
import { VehicleInfo } from '@unimix/shared-types';
import { ECUSessionService } from '../services/ecu-session.service';
import { HttpError, optionalString, param, requireString } from '../utils/http-error';

function vehicle(body: unknown): VehicleInfo | undefined {
  const v = (body as { vehicle?: Record<string, unknown> } | undefined)?.vehicle;
  if (!v || typeof v !== 'object') return undefined;
  const text = (x: unknown): string | undefined => (typeof x === 'string' && x.trim() ? x.trim().slice(0, 60) : undefined);
  const year = typeof v.year === 'number' && v.year > 1950 && v.year < 2100 ? v.year : undefined;
  return { make: text(v.make), model: text(v.model), year, notes: text(v.notes) };
}

export function diagRoutes(sessions: ECUSessionService): Router {
  const r = Router();

  // Full scan: stored + pending codes, freeze frame, MIL, battery, live snapshot.
  r.post('/:sessionId/scan', async (req, res) => {
    res.json(await sessions.runScan(param(req.params.sessionId), vehicle(req.body), req.body?.deep === true));
  });

  // Downloading a scan counts as exporting it (this is what unlocks "clear codes").
  r.get('/:sessionId/scans/:scanId', (req, res) => {
    const report = sessions.exportScan(param(req.params.sessionId), param(req.params.scanId));
    res.setHeader('Content-Disposition', `attachment; filename="scan-${report.scanId}.json"`);
    res.json(report);
  });

  // Clearing erases evidence: needs confirmed:true and a scan that was exported/relayed.
  r.post('/:sessionId/clear', async (req, res) => {
    res.json(
      await sessions.clearDtcs(param(req.params.sessionId), req.body?.confirmed === true, requireString(req.body, 'scanId')),
    );
  });

  // The token is read from the body for this one call and is never stored or logged.
  r.post('/:sessionId/relay', async (req, res) => {
    const endpoint = requireString(req.body, 'endpoint');
    const token = optionalString(req.body, 'token') ?? '';
    res.json(await sessions.relayScan(param(req.params.sessionId), requireString(req.body, 'scanId'), endpoint, token));
  });

  r.get('/:sessionId/scans/:scanId/relay-preview', (req, res) => {
    res.json(sessions.previewRelayJson(param(req.params.sessionId), param(req.params.scanId)));
  });

  // WiFi bridge (raw ELM327 over TCP, unauthenticated: use on a private hotspot only).
  r.post('/:sessionId/bridge/start', async (req, res) => {
    const port = req.body?.port;
    if (port !== undefined && (!Number.isInteger(port) || port < 1 || port > 65535)) {
      throw new HttpError(400, 'port must be an integer 1-65535');
    }
    res.json({
      ...(await sessions.startBridge(param(req.params.sessionId), port)),
      warning: 'The bridge has no authentication or encryption. Use only on a private hotspot you control and stop it when done.',
    });
  });

  r.post('/:sessionId/bridge/stop', async (req, res) => {
    res.json(await sessions.stopBridge(param(req.params.sessionId)));
  });

  r.get('/:sessionId/bridge', (req, res) => {
    res.json(sessions.bridgeStatus(param(req.params.sessionId)));
  });

  return r;
}
