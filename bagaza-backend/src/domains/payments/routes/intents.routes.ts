import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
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
    return sendOk(reply, await createPaymentIntent(id, body, actorOf(request)), 201);
  });

  /** Manual confirmation: bank transfer screenshot, InstaPay, cash at the office… */
  app.post('/intents/:reference/paid', async (request, reply) => {
    const { reference } = referenceSchema.parse(request.params);
    const body = markPaidSchema.parse(request.body ?? {});
    return sendOk(
      reply,
      await markIntentPaid(reference, {
        paidAt: body.paid_at ?? null,
        proofUrl: body.proof_url ?? null,
        payload: (body.payload ?? null) as never,
      }),
    );
  });

  app.post('/intents/:reference/failed', async (request, reply) => {
    const { reference } = referenceSchema.parse(request.params);
    const body = z.object({ reason: z.string().trim().max(500).optional() }).parse(request.body ?? {});
    return sendOk(reply, await markIntentFailed(reference, body.reason ?? null));
  });
}
