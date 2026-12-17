import 'dotenv/config';
import { createServer } from 'http';
import { Server } from 'socket.io';
import { createApp } from './app';
import { logger } from './utils/logger';

const PORT = Number(process.env.PORT ?? 4000);
const { app, sessions } = createApp();

const httpServer = createServer(app);
const origins = (process.env.CORS_ORIGIN ?? '*').split(',').map((o) => o.trim());
const io = new Server(httpServer, { cors: { origin: origins.includes('*') ? true : origins } });

// Live telemetry: client emits telemetry:start { sessionId, intervalMs } and receives telemetry:sample.
io.use((socket, next) => {
  const expected = process.env.API_KEY;
  if (!expected || socket.handshake.auth?.apiKey === expected) return next();
  next(new Error('Invalid API key'));
});

io.on('connection', (socket) => {
  const stops = new Set<() => void>();

  socket.on('telemetry:start', (msg: { sessionId?: string; intervalMs?: number }) => {
    try {
      if (!msg?.sessionId) throw new Error('sessionId is required');
      const interval = Math.min(2000, Math.max(100, msg.intervalMs ?? 250));
      const stop = sessions.startTelemetryStream(
        msg.sessionId,
        interval,
        (sample) => socket.emit('telemetry:sample', { sessionId: msg.sessionId, sample }),
        (error) => socket.emit('telemetry:error', { sessionId: msg.sessionId, message: error.message }),
      );
      stops.add(stop);
      socket.once('telemetry:stop', () => {
        stop();
        stops.delete(stop);
      });
    } catch (err) {
      socket.emit('telemetry:error', { message: err instanceof Error ? err.message : String(err) });
    }
  });

  socket.on('disconnect', () => {
    stops.forEach((stop) => stop());
    stops.clear();
  });
});

httpServer.listen(PORT, () => {
  logger.info(`UniMix API listening on http://localhost:${PORT}`);
});

const shutdown = (): void => {
  logger.info('Shutting down');
  void sessions.disconnectAll().finally(() => {
    httpServer.close(() => process.exit(0));
  });
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
