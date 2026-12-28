import 'dotenv/config';
import { z } from 'zod';
import { productionPolicyIssues } from './production-policy.js';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),

  HOST: z.string().default('0.0.0.0'),

  PORT: z.coerce.number().default(3000),

  /** Trust X-Forwarded-* only when a known reverse proxy is in front of the API. */
  TRUST_PROXY: z.enum(['true', 'false']).default('false').transform((value) => value === 'true'),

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

  /** How long a public supplier-confirmation link stays valid. Defaults to 7 days. */
  SUPPLIER_CONFIRMATION_TTL_HOURS: z.coerce.number().int().min(1).max(720).default(168),

  /** Shared secret for payment provider webhooks (HMAC-SHA256 of the raw body). */
  PAYMENT_WEBHOOK_SECRET: z.string().min(16).optional(),

  /** When set, /metrics requires `Authorization: Bearer <token>`. */
  METRICS_TOKEN: z.string().min(8).optional(),

  /** Comma-separated browser origins allowed in production. Empty means same-origin only. */
  CORS_ORIGINS: z.string().optional(),

  WHATSAPP_PROVIDER: z.enum(['disabled', 'mock', 'meta-cloud-api']).default('disabled'),
  WHATSAPP_META_ENABLED: z.enum(['true', 'false']).default('false').transform((value) => value === 'true'),
  WHATSAPP_LIVE_SEND_ENABLED: z.enum(['true', 'false']).default('false').transform((value) => value === 'true'),

  /**
   * Embedded Signup is opt-in and stays disabled until an owner explicitly
   * enables it. The App ID and Configuration ID are public browser values;
   * the App Secret is read server-side only.
   */
  WHATSAPP_EMBEDDED_SIGNUP_ENABLED: z.enum(['true', 'false']).default('false').transform((value) => value === 'true'),
  WHATSAPP_EMBEDDED_SIGNUP_SUBSCRIBE: z.enum(['true', 'false']).default('false').transform((value) => value === 'true'),
  WHATSAPP_META_APP_ID: z.string().regex(/^\d{5,32}$/).optional(),
  WHATSAPP_META_CONFIG_ID: z.string().regex(/^\d{5,32}$/).optional(),
  WHATSAPP_META_WABA_ID: z.string().regex(/^\d{5,32}$/).optional(),

  WHATSAPP_META_GRAPH_VERSION: z.string().regex(/^v\d+\.\d+$/).optional(),
  WHATSAPP_META_PHONE_NUMBER_ID: z.string().regex(/^\d+$/).optional(),
  WHATSAPP_META_ACCESS_TOKEN: z.string().min(1).optional(),
  WHATSAPP_META_APP_SECRET: z.string().min(1).optional(),
  WHATSAPP_META_VERIFY_TOKEN: z.string().min(1).optional(),
  WHATSAPP_APPROVED_TEMPLATES: z.string().default(''),
  WHATSAPP_MESSAGE_CONTENT_RETENTION_DAYS: optionalRetentionDays(),
  WHATSAPP_DELIVERY_METADATA_RETENTION_DAYS: optionalRetentionDays(),
  WHATSAPP_WEBHOOK_METADATA_RETENTION_DAYS: optionalRetentionDays(),
});

function optionalRetentionDays() {
  return z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.coerce.number().int().min(1).max(36500).optional(),
  );
}

/**
 * The existing local .env uses shorter Meta names. Accept both spellings
 * without duplicating secrets or forcing an environment rewrite.
 */
function withMetaAliases(source: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const normalized = { ...source };
  const alias = (canonical: string, alternate: string) => {
    const fallback = normalized[alternate]?.trim();
    if (!normalized[canonical]?.trim() && fallback) {
      normalized[canonical] = fallback;
    }
  };

  alias('WHATSAPP_META_APP_ID', 'META_APP_ID');
  alias('WHATSAPP_META_CONFIG_ID', 'META_EMBEDDED_SIGNUP_CONFIG_ID');
  alias('WHATSAPP_META_APP_SECRET', 'META_APP_SECRET');
  alias('WHATSAPP_META_VERIFY_TOKEN', 'META_WEBHOOK_VERIFY_TOKEN');
  alias('WHATSAPP_META_GRAPH_VERSION', 'META_GRAPH_VERSION');
  return normalized;
}

const parsed = envSchema.safeParse(withMetaAliases(process.env));

if (!parsed.success) {
  console.error('❌ Invalid environment variables');
  console.error(parsed.error.format());
  process.exit(1);
}

const policyIssues = productionPolicyIssues({
  nodeEnv: parsed.data.NODE_ENV,
  jwtSecret: parsed.data.JWT_SECRET,
  corsOrigins: process.env.CORS_ORIGINS,
  liveSendEnabled: parsed.data.WHATSAPP_LIVE_SEND_ENABLED,
  whatsappProvider: parsed.data.WHATSAPP_PROVIDER,
  whatsappMetaEnabled: parsed.data.WHATSAPP_META_ENABLED,
  whatsappMetaAccessToken: parsed.data.WHATSAPP_META_ACCESS_TOKEN,
  whatsappMetaPhoneNumberId: parsed.data.WHATSAPP_META_PHONE_NUMBER_ID,
});

if (policyIssues.length) {
  console.error('❌ Invalid production configuration');
  for (const issue of policyIssues) console.error(`- ${issue}`);
  process.exit(1);
}

export const env = Object.freeze(parsed.data);
