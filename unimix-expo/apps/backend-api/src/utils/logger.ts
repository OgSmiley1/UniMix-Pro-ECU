import * as fs from 'fs';
import * as path from 'path';
import { createLogger, format, transports } from 'winston';

export const LOG_DIR = path.resolve(process.env.LOG_DIR ?? './logs');
fs.mkdirSync(LOG_DIR, { recursive: true });

export const logger = createLogger({
  level: process.env.LOG_LEVEL ?? 'info',
  format: format.combine(format.timestamp(), format.errors({ stack: true }), format.json()),
  transports: [
    new transports.Console({
      format: format.combine(format.colorize(), format.simple()),
    }),
    new transports.File({ filename: path.join(LOG_DIR, 'app.log'), maxsize: 5_000_000, maxFiles: 3 }),
  ],
});
