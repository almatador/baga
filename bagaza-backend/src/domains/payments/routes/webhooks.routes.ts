import type { FastifyInstance, FastifyRequest } from 'fastify';
import { env } from '../../../core/config/env.js';
import { writeAudit } from '../../../core/audit/index.js';
import { badRequest } from '../../../core/http/route-utils.js';
import { z } from 'zod';
import {
  markIntentFailed,
  markIntentPaid,
  PAYMENT_PROVIDERS,
  verifyWebhookSignature,
} from '../services/payments.service.js';

/**
 * Public payment webhooks.
 *
 * This plugin is registered outside the authenticated tree and installs its own
 * raw-body JSON parser so the HMAC can be verified against the exact bytes the
 * provider signed (re-serialising parsed JSON would break the signature).
 */

const payloadSchema = z.object({
  reference: z.string().trim().min(3).max(80),
  status: z.enum(['paid', 'failed', 'pending']).default('paid'),
  provider: z.enum(PAYMENT_PROVIDERS).optional(),
  paid_at: z.coerce.date().optional().nullable(),
  reason: z.string().trim().max(500).optional().nullable(),
  amount: z.union([z.string(), z.number()]).optional().nullable(),
});

const providerSchema = z.object({ provider: z.enum(PAYMENT_PROVIDERS) });

export async function registerWebhookRoutes(app: FastifyInstance) {
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_request, body, done) => {
    done(null, body);
  });

  app.post('/payments/:provider', async (request: FastifyRequest, reply) => {
    const secret = env.PAYMENT_WEBHOOK_SECRET;
    if (!secret) {
      return reply.status(503).send({
        success: false,
        error: { code: 'WEBHOOK_NOT_CONFIGURED', message: 'PAYMENT_WEBHOOK_SECRET is not set' },
      });
    }

    const { provider } = providerSchema.parse(request.params);
    const raw = Buffer.isBuffer(request.body)
      ? request.body
      : Buffer.from(typeof request.body === 'string' ? request.body : JSON.stringify(request.body ?? {}));

    const signature =
      (request.headers['x-bagaza-signature'] as string | undefined) ??
      (request.headers['x-signature'] as string | undefined);

    if (!verifyWebhookSignature(raw, signature, secret)) {
      return reply.status(401).send({
        success: false,
        error: { code: 'INVALID_SIGNATURE', message: 'Webhook signature verification failed' },
      });
    }

    let json: unknown;
    try {
      json = JSON.parse(raw.toString('utf8'));
    } catch {
      badRequest('Webhook body must be valid JSON');
    }

    const payload = payloadSchema.parse(json);
    if (payload.provider && payload.provider !== provider) {
      badRequest(`Webhook provider mismatch: header says ${provider}, body says ${payload.provider}`);
    }

    if (payload.status === 'failed') {
      const intent = await markIntentFailed(payload.reference, payload.reason ?? null, provider);
      await writeAudit(request, {
        action: 'payment_webhook.failed',
        entityType: 'payment_intent',
        entityId: intent.id,
        details: { provider, reference: intent.reference, reason: payload.reason ?? null },
      });
      return reply.status(200).send({ success: true, data: { status: 'failed', reference: intent.reference } });
    }

    if (payload.status === 'pending') {
      return reply.status(200).send({ success: true, data: { status: 'pending', reference: payload.reference } });
    }

    const result = await markIntentPaid(payload.reference, {
      paidAt: payload.paid_at ?? null,
      payload: json as never,
      expectedProvider: provider,
      expectedAmount: payload.amount,
    });
    await writeAudit(request, {
      action: result.replayed ? 'payment_webhook.paid_replayed' : 'payment_webhook.paid',
      entityType: 'payment_intent',
      entityId: result.intent.id,
      details: { provider, reference: result.intent.reference, order_id: result.intent.order_id, amount: String(result.intent.amount) },
    });

    return reply.status(200).send({
      success: true,
      data: {
        reference: result.intent.reference,
        status: result.intent.status,
        replayed: result.replayed,
      },
    });
  });
}
