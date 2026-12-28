import type { FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import { env } from '../config/index.js';
import { normalizeCorsOrigins } from '../config/production-policy.js';

export function corsOriginPolicy(nodeEnv: string, configuredOrigins?: string) {
  if (nodeEnv === 'development') return true;
  const productionOrigins = normalizeCorsOrigins(configuredOrigins, {
    requireHttps: nodeEnv === 'production',
  });
  return productionOrigins.length ? productionOrigins : false;
}

export async function registerCors(app: FastifyInstance) {
  await app.register(cors, {
    origin: corsOriginPolicy(env.NODE_ENV, env.CORS_ORIGINS),
  });
}

