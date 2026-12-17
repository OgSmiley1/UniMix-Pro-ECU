import { NextFunction, Request, Response } from 'express';
import { NotImplementedError, TimeoutError, TransportError, UnsupportedOperationError } from '@unimix/ecu-core';
import { HttpError } from '../utils/http-error';
import { logger } from '../utils/logger';

export function apiKeyGuard(req: Request, res: Response, next: NextFunction): void {
  const expected = process.env.API_KEY;
  if (!expected) return next();
  if (req.header('x-api-key') === expected) return next();
  res.status(401).json({ error: 'Invalid or missing x-api-key' });
}

export function notFoundHandler(_req: Request, res: Response): void {
  res.status(404).json({ error: 'Not found' });
}

// Express identifies error handlers by their 4-argument signature.
export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message, details: err.details });
    return;
  }
  if (err instanceof UnsupportedOperationError || err instanceof NotImplementedError) {
    res.status(501).json({ error: err.message });
    return;
  }
  if (err instanceof TimeoutError) {
    res.status(504).json({ error: err.message });
    return;
  }
  if (err instanceof TransportError) {
    res.status(502).json({ error: err.message });
    return;
  }
  logger.error('Unhandled error', { err });
  res.status(500).json({ error: err instanceof Error ? err.message : 'Internal server error' });
}
