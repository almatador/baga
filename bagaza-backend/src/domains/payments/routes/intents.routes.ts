import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { writeAudit } from '../../../core/audit/index.js';
import { idParamSchema, sendOk } from '../../../core/http/route-utils.js';
import type { Actor } from '../../orders/services/orders.service.js';
import {
  createPaymentIntent,
  listPaymentIntents,
  markIntentFailed,
  markIntentPaid,
  PAYMENT_PROVIDERS,
} from '../services/payments.service.js';

const actorOf = (request: FastifyRequest): Actor => ({
  type: 'admin',
  id: request.auth?.userId ?? null,
});

const createSchema = z.object({
  provider: z.enum(PAYMENT_PROVIDERS),
  amount: z.union([z.string(), z.number()]).optional().nullable(),
  reference: z.string().trim().min(3).max(80).optional().nullable(),
});

const markPaidSchema = z.object({
  paid_at: z.coerce.date().optional().nullable(),
  proof_url: z.string().trim().max(500).optional().nullable(),
  payload: z.record(z.string(), z.unknown()).optional().nullable(),
});

const referenceSchema = z.object({ reference: z.string().trim().min(3).max(80) });

export async function registerPaymentIntentsRoutes(app: FastifyInstance) {
  app.get('/orders/:id/intents', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    return sendOk(reply, await listPaymentIntents(id));
  });

  app.post('/orders/:id/intents', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const body = createSchema.parse(request.body);
    const intent = await createPaymentIntent(id, body, actorOf(request));
    await writeAudit(request, {
      action: 'payment_intent.create',
      entityType: 'payment_intent',
      entityId: intent.id,
      details: { order_id: id, provider: body.provider, amount: String(intent.amount) },
    });
    return sendOk(reply, intent, 201);
  });

  /** Manual confirmation: bank transfer screenshot, InstaPay, cash at the office… */
  app.post('/intents/:reference/paid', async (request, reply) => {
    const { reference } = referenceSchema.parse(request.params);
    const body = markPaidSchema.parse(request.body ?? {});
    const result = await markIntentPaid(reference, {
      paidAt: body.paid_at ?? null,
      proofUrl: body.proof_url ?? null,
      payload: (body.payload ?? null) as never,
    });
    await writeAudit(request, {
      action: result.replayed ? 'payment_intent.paid_replayed' : 'payment_intent.paid',
      entityType: 'payment_intent',
      entityId: result.intent.id,
      details: {
        reference,
        order_id: result.intent.order_id,
        amount: String(result.intent.amount),
        proof_url: body.proof_url ?? null,
      },
    });
    return sendOk(reply, result);
  });

  app.post('/intents/:reference/failed', async (request, reply) => {
    const { reference } = referenceSchema.parse(request.params);
    const body = z.object({ reason: z.string().trim().max(500).optional() }).parse(request.body ?? {});
    const intent = await markIntentFailed(reference, body.reason ?? null);
    await writeAudit(request, {
      action: 'payment_intent.failed',
      entityType: 'payment_intent',
      entityId: intent.id,
      details: { reference, reason: body.reason ?? null },
    });
    return sendOk(reply, intent);
  });
}
