import { Router } from 'express';
import { ProfileResolutionService } from '../services/profile-resolution.service';
import { param } from '../utils/http-error';

export function profileRoutes(profiles: ProfileResolutionService): Router {
  const r = Router();

  r.get('/', (_req, res) => {
    res.json({ profiles: profiles.list() });
  });

  r.get('/match/vin/:vin', (req, res) => {
    res.json({ candidates: profiles.matchVin(param(req.params.vin)) });
  });

  r.get('/:id', (req, res) => {
    res.json(profiles.get(param(req.params.id)));
  });

  return r;
}
