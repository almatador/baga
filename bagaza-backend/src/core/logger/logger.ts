import pino, { type LoggerOptions } from 'pino';
import { env } from '../config/index.js';

/** Never serialize credentials or session tokens into logs. */
export const LOG_REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  'headers.authorization',
  'headers.cookie',
  'authorization',
  'cookie',
  'password',
  'password_hash',
  'currentPassword',
  'newPassword',
  'refreshToken',
  'refresh_token',
  'accessToken',
  'access_token',
  'token',
  'secret',
  'DATABASE_URL',
  '*.password',
  '*.password_hash',
  '*.currentPassword',
  '*.newPassword',
  '*.refreshToken',
  '*.refresh_token',
  '*.accessToken',
  '*.access_token',
  '*.token',
  '*.secret',
  '*.authorization',
  '*.cookie',
  '*.DATABASE_URL',
  '*.headers.authorization',
  '*.headers.cookie',
  'err.config.headers.authorization',
];

export function buildLoggerOptions(): LoggerOptions {
  return {
    level: env.LOG_LEVEL,
    redact: {
      paths: LOG_REDACT_PATHS,
      censor: '[REDACTED]',
      remove: false,
    },
    ...(env.NODE_ENV === 'development'
      ? {
          transport: {
            target: 'pino-pretty',
            options: {
              colorize: true,
              translateTime: 'SYS:standard',
              ignore: 'pid,hostname',
            },
          },
        }
      : {}),
  };
}

export const logger = pino(buildLoggerOptions());
