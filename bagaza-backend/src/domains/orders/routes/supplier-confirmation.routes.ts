import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { writeAudit } from '../../../core/audit/index.js';
import { sendOk } from '../../../core/http/route-utils.js';
import {
  getSupplierConfirmationByToken,
  respondToSupplierConfirmationByToken,
  type SupplierResponseInput,
} from '../services/orders.service.js';

/**
 * Tokenized supplier confirmation.
 *
 * The link fragment never reaches the server (no access-log leakage), lookup
 * and response both arrive as JSON POST bodies, and the response is limited to
 * order reference + item variants. No admin session is required.
 */

const tokenSchema = z.string().trim().regex(/^[a-f0-9]{32}$/, 'Invalid confirmation token');

const lookupSchema = z.object({ token: tokenSchema });

const respondSchema = z.object({
  token: tokenSchema,
  response: z.enum(['available', 'available_low_qty', 'unavailable', 'price_changed', 'timeout']),
  confirmed_price: z.union([z.string().trim().max(24), z.number()]).optional().nullable(),
  confirmed_qty: z.number().int().positive().optional().nullable(),
  raw_reply: z.string().trim().max(2000).optional().nullable(),
});

function privateHeaders(reply: FastifyReply) {
  return reply
    .header('cache-control', 'no-store')
    .header('referrer-policy', 'no-referrer')
    .header('x-robots-tag', 'noindex, nofollow');
}

export async function registerSupplierConfirmationRoutes(app: FastifyInstance) {
  app.post(
    '/api/lookup',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (request, reply) => {
      privateHeaders(reply);
      const { token } = lookupSchema.parse(request.body);
      return sendOk(reply, await getSupplierConfirmationByToken(token));
    },
  );

  app.post(
    '/api/respond',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (request, reply) => {
      privateHeaders(reply);
      const body = respondSchema.parse(request.body);
      const input: SupplierResponseInput = {
        response: body.response,
        confirmed_price: body.confirmed_price ?? null,
        confirmed_qty: body.confirmed_qty ?? null,
        raw_reply: body.raw_reply ?? null,
      };

      const result = await respondToSupplierConfirmationByToken(
        body.token,
        input,
        { type: 'system', id: null },
      );

      await writeAudit(request, {
        action: 'order.supplier_response.public',
        entityType: 'order',
        entityId: result.orderId,
        details: {
          source: 'supplier_link',
          response: body.response,
          confirmed_price: body.confirmed_price ?? null,
          confirmed_qty: body.confirmed_qty ?? null,
        },
      });

      return sendOk(reply, result);
    },
  );
}
