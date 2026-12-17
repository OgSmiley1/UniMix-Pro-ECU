import { Router } from 'express';
import { TuneParameters } from '@unimix/shared-types';
import { ECUSessionService } from '../services/ecu-session.service';
import { HttpError, optionalString, param, requireString } from '../utils/http-error';

function parameters(body: unknown): TuneParameters {
  const p = (body as { parameters?: TuneParameters } | undefined)?.parameters;
  if (!p || typeof p !== 'object' || !p.afrTargets || !p.timingDeg || typeof p.octane !== 'number') {
    throw new HttpError(400, '"parameters" must include afrTargets, timingDeg and octane');
  }
  return {
    afrTargets: p.afrTargets,
    boostTargetPsi: p.boostTargetPsi,
    timingDeg: p.timingDeg,
    octane: p.octane,
    knockFeedbackAvailable: p.knockFeedbackAvailable === true,
  };
}

export function tuneRoutes(sessions: ECUSessionService): Router {
  const r = Router();

  // Stateless check against a profile. Works with no ECU connected.
  r.post('/validate', (req, res) => {
    res.json(sessions.validate(requireString(req.body, 'profileId'), parameters(req.body)));
  });

  r.post('/:sessionId/read', async (req, res) => {
    res.json(await sessions.readTune(param(req.params.sessionId)));
  });

  r.post('/:sessionId/simulate', async (req, res) => {
    res.json(
      await sessions.simulate(param(req.params.sessionId), requireString(req.body, 'profileId'), parameters(req.body)),
    );
  });

  // Writes need validation to pass AND an explicit confirmation flag.
  r.post('/:sessionId/write', async (req, res) => {
    const result = await sessions.writeTune(
      param(req.params.sessionId),
      requireString(req.body, 'profileId'),
      parameters(req.body),
      req.body.confirmed === true,
      optionalString(req.body, 'reason'),
    );
    res.json(result);
  });

  r.get('/:sessionId/snapshots', (req, res) => {
    res.json({ snapshots: sessions.listSnapshots(param(req.params.sessionId)) });
  });

  r.post('/:sessionId/rollback', async (req, res) => {
    await sessions.rollback(param(req.params.sessionId), requireString(req.body, 'snapshotId'));
    res.json({ ok: true });
  });

  return r;
}
