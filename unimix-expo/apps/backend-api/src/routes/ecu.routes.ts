import { Router } from 'express';
import { ECUFamily, TransportKind } from '@unimix/shared-types';
import { ECUSessionService } from '../services/ecu-session.service';
import { HttpError, param, requireString } from '../utils/http-error';

const TRANSPORTS: TransportKind[] = ['bt-classic', 'ble', 'usb-serial', 'can', 'simulator'];
const FAMILIES: ECUFamily[] = ['obd2', 'unichip', 'haltech', 'motec', 'apexi'];

export function ecuRoutes(sessions: ECUSessionService): Router {
  const r = Router();

  r.get('/families', (_req, res) => {
    res.json({ families: sessions.listFamilies(), transports: sessions.availableTransports() });
  });

  r.post('/discover', async (req, res) => {
    const transport = requireString(req.body, 'transport') as TransportKind;
    if (!TRANSPORTS.includes(transport)) throw new HttpError(400, `transport must be one of ${TRANSPORTS.join(', ')}`);
    res.json({ devices: await sessions.discover(transport) });
  });

  r.post('/connect', async (req, res) => {
    const transport = requireString(req.body, 'transport') as TransportKind;
    if (!TRANSPORTS.includes(transport)) throw new HttpError(400, `transport must be one of ${TRANSPORTS.join(', ')}`);
    const family = (req.body.family ?? 'obd2') as ECUFamily;
    if (!FAMILIES.includes(family)) throw new HttpError(400, `family must be one of ${FAMILIES.join(', ')}`);
    const result = await sessions.connect({
      transport,
      family,
      deviceId: typeof req.body.deviceId === 'string' ? req.body.deviceId : undefined,
      baudRate: typeof req.body.baudRate === 'number' ? req.body.baudRate : undefined,
      simulator: req.body.simulator,
    });
    res.status(201).json(result);
  });

  r.get('/:sessionId/capabilities', (req, res) => {
    res.json(sessions.getCapabilities(param(req.params.sessionId)));
  });

  r.get('/:sessionId/metadata', async (req, res) => {
    res.json(await sessions.readMetadata(param(req.params.sessionId)));
  });

  r.get('/:sessionId/telemetry', async (req, res) => {
    res.json(await sessions.readTelemetry(param(req.params.sessionId)));
  });

  r.get('/:sessionId/dtc', async (req, res) => {
    res.json({ codes: await sessions.readDtcs(param(req.params.sessionId)) });
  });

  r.delete('/:sessionId', async (req, res) => {
    await sessions.disconnect(param(req.params.sessionId));
    res.status(204).end();
  });

  return r;
}
