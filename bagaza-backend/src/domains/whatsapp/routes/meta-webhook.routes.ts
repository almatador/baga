import { PassThrough, type Readable } from 'node:stream';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { writeAudit } from '../../../core/audit/index.js';
import { logger } from '../../../core/logger/index.js';
import {
  normalizeMetaWebhookDetailed,
  verifyMetaWebhookChallenge,
  verifyMetaWebhookSignature,
} from '../providers/meta-cloud-api.js';
import { persistMetaInboxEvents } from '../services/inbox.service.js';

const rawBodies = new WeakMap<FastifyRequest, Buffer>();
const challengeSchema = z.object({
  'hub.mode': z.string().optional(),
  'hub.verify_token': z.string().optional(),
  'hub.challenge': z.string().optional(),
});

/** Canonical names win; the shorter Meta names are accepted for local .env files. */
function envValue(canonical: string, alternate: string): string | undefined {
  return process.env[canonical]?.trim() || process.env[alternate]?.trim();
}

export async function registerMetaWebhookRoutes(app: FastifyInstance) {
  app.get('/whatsapp', async (request, reply) => {
    const verifyToken = envValue('WHATSAPP_META_VERIFY_TOKEN', 'META_WEBHOOK_VERIFY_TOKEN');
    if (process.env.WHATSAPP_META_ENABLED !== 'true' || !verifyToken) {
      return reply.code(503).send({ success: false, error: 'WhatsApp webhook is not configured.' });
    }
    const query = challengeSchema.parse(request.query);
    const challenge = verifyMetaWebhookChallenge({
      mode: query['hub.mode'],
      token: query['hub.verify_token'],
      challenge: query['hub.challenge'],
      expectedToken: verifyToken,
    });
    if (challenge === null) return reply.code(403).send();
    return reply.type('text/plain').send(challenge);
  });

  app.post(
    '/whatsapp',
    {
      bodyLimit: 256 * 1024,
      config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
      preParsing: captureRawBody,
    },
    async (request, reply) => {
      if (process.env.WHATSAPP_META_ENABLED !== 'true') {
        return reply.code(503).send({ success: false, error: 'WhatsApp webhook is not configured.' });
      }
      const appSecret = envValue('WHATSAPP_META_APP_SECRET', 'META_APP_SECRET');
      if (!appSecret) {
        return reply.code(503).send({ success: false, error: 'WhatsApp webhook is not configured.' });
      }
      const signature = request.headers['x-hub-signature-256'];
      const rawBody = rawBodies.get(request) ?? Buffer.alloc(0);
      if (!verifyMetaWebhookSignature(rawBody, typeof signature === 'string' ? signature : undefined, appSecret)) {
        return reply.code(401).send({ success: false, error: 'Invalid webhook signature.' });
      }

      const wabaId = process.env.WHATSAPP_META_WABA_ID?.trim();
      const phoneNumberId = process.env.WHATSAPP_META_PHONE_NUMBER_ID?.trim();
      if (!wabaId || !phoneNumberId) {
        logger.error('WhatsApp webhook identity is not configured.');
        return reply.code(503).send({ success: false, error: 'WhatsApp webhook is not configured.' });
      }

      let normalized;
      try {
        normalized = normalizeMetaWebhookDetailed(request.body, { wabaId, phoneNumberId });
      } catch {
        return reply.code(400).send({ success: false, error: 'Invalid WhatsApp webhook payload.' });
      }
      const { events, ignored } = normalized;
      const ignoredReasons = countIgnoredReasons(ignored);
      if (ignored.length > 0) {
        logger.warn(
          { normalizedCount: events.length, ignoredCount: ignored.length, ignoredReasons },
          'WhatsApp webhook ignored payload items',
        );
      }
      const inserted = events.length > 0 ? await persistMetaInboxEvents(events) : 0;
      await writeAudit(request, {
        action: 'whatsapp.webhook.received',
        entityType: 'whatsapp_provider_event',
        details: {
          normalizedCount: events.length,
          insertedCount: inserted,
          ignoredCount: ignored.length,
          ignoredReasons,
        },
      });
      reply.header('cache-control', 'no-store');
      return reply.code(200).send({
        success: true,
        accepted: events.length,
        ignored: ignored.length,
      });
    },
  );
}

function countIgnoredReasons(ignored: Array<{ reason: string }>): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const item of ignored) {
    counts[item.reason] = (counts[item.reason] ?? 0) + 1;
  }
  return counts;
}

async function captureRawBody(
  request: FastifyRequest,
  _reply: FastifyReply,
  payload: Readable,
): Promise<Readable> {
  const chunks: Buffer[] = [];
  const tee = new PassThrough();
  payload.on('data', (chunk: Buffer | string) => {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  });
  payload.on('end', () => rawBodies.set(request, Buffer.concat(chunks)));
  payload.on('error', (error) => tee.destroy(error));
  payload.pipe(tee);
  return tee;
}
