import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),

  HOST: z.string().default('0.0.0.0'),

  PORT: z.coerce.number().default(3000),

  DATABASE_URL: z.string().min(1),

  JWT_SECRET: z.string().min(32),

  LOG_LEVEL: z.enum([
    'fatal',
    'error',
    'warn',
    'info',
    'debug',
    'trace',
    'silent',
  ]).default('info'),

  /** Public origin used to build absolute image URLs (e.g. https://api.example.com). */
  PUBLIC_BASE_URL: z.string().url().optional(),

  /** Directory for uploaded product images. Defaults to ./uploads. */
  UPLOAD_DIR: z.string().optional(),

  /** Largest accepted product image, in megabytes. */
  MAX_UPLOAD_MB: z.coerce.number().positive().max(50).default(8),

  /** Shared secret for payment provider webhooks (HMAC-SHA256 of the raw body). */
  PAYMENT_WEBHOOK_SECRET: z.string().min(16).optional(),

  /** When set, /metrics requires `Authorization: Bearer <token>`. */
  METRICS_TOKEN: z.string().min(8).optional(),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('❌ Invalid environment variables');
  console.error(parsed.error.format());
  process.exit(1);
}

export const env = Object.freeze(parsed.data);