import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { writeAudit } from '../../../core/audit/index.js';
import { idParamSchema, paginationSchema, sendOk, conflict } from '../../../core/http/route-utils.js';
import type { Actor } from '../services/orders.service.js';
import {
  advanceStatus,
  approveOrder,
  assignAgent,
  cancelOrder,
  createOrder,
  getOrder,
  getSupplierConfirmationLink,
  listOrderReturns,
  listOrders,
  markPickedUp,
  recordSupplierResponse,
  requestSupplierConfirmation,
  returnOrder,
} from '../services/orders.service.js';
import { intakeMessage } from '../services/intake.service.js';
import { ORDER_STATUS, PAYMENT_METHOD, ORDER_SOURCE, SUPPLIER_STATUS } from '../constants/order-state.js';

const actorOf = (request: FastifyRequest): Actor => ({
  type: 'admin',
  id: request.auth?.userId ?? null,
});

const createSchema = z
  .object({
    customer: z.object({
      id: z.number().int().positive().optional(),
      phone: z.string().trim().min(5).max(30).optional(),
      name: z.string().trim().min(1).max(100).optional(),
    }),
    source: z.enum(ORDER_SOURCE).default('manual'),
    group_id: z.number().int().positive().optional().nullable(),
    payment_method: z.enum(PAYMENT_METHOD).default('cod'),
    shipping_fee: z.union([z.string(), z.number()]).optional().nullable(),
    discount: z.union([z.string(), z.number()]).optional().nullable(),
    address: z.string().trim().max(500).optional().nullable(),
    note: z.string().trim().max(1000).optional().nullable(),
    idempotency_key: z.string().trim().min(8).max(80).optional(),
    items: z
      .array(
        z.object({
          variant_id: z.number().int().positive(),
          quantity: z.number().int().positive().max(999),
          unit_price: z.union([z.string(), z.number()]).optional().nullable(),
        }),
      )
      .min(1)
      .max(20),
  })
  .refine((value) => value.customer.id !== undefined || Boolean(value.customer.phone), {
    message: 'customer.id or customer.phone is required',
    path: ['customer'],
  });

const listQuerySchema = paginationSchema.extend({
  status: z.enum(ORDER_STATUS).optional(),
  payment_status: z.string().trim().max(30).optional(),
  supplier_status: z.enum(SUPPLIER_STATUS).optional(),
});

const advanceSchema = z.object({
  status: z.enum(ORDER_STATUS),
  reason: z.string().trim().max(500).optional(),
});

const cancelSchema = z.object({
  reason: z.string().trim().min(3).max(500),
});

const assignSchema = z.object({
  agent_id: z.coerce.bigint().positive(),
});

const returnSchema = z.object({
  reason: z.string().trim().min(3).max(500),
  restock: z.boolean().optional(),
  refund_amount: z.union([z.string(), z.number()]).optional().nullable(),
  refund_source: z.enum(['agent', 'cash']).optional(),
});

const supplierResponseSchema = z.object({
  response: z.enum(['available', 'available_low_qty', 'unavailable', 'price_changed', 'timeout']),
  confirmed_price: z.union([z.string().trim().max(24), z.number()]).optional().nullable(),
  confirmed_qty: z.number().int().positive().optional().nullable(),
  raw_reply: z.string().trim().max(2000).optional().nullable(),
});

const approveSchema = z.object({
  mark_prepaid_as_paid: z.boolean().optional(),
});

const intakeSchema = z
  .object({
    text: z.string().trim().min(1).max(2000),
    phone: z.string().trim().min(5).max(30).optional(),
    customer_id: z.number().int().positive().optional(),
    source: z.enum(ORDER_SOURCE).default('dm'),
    group_id: z.number().int().positive().optional().nullable(),
  })
  .refine((value) => Boolean(value.phone) || value.customer_id !== undefined, {
    message: 'phone or customer_id is required',
  });

export async function registerOrdersRoutes(app: FastifyInstance) {
  app.get('/', async (request, reply) => {
    const query = listQuerySchema.parse(request.query);
    const result = await listOrders(query);
    return sendOk(reply, result);
  });

  app.get('/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    return sendOk(reply, await getOrder(id));
  });

  // The supplier token is intentionally absent from every order payload. Only
  // operators with `orders.supplier` may retrieve the copyable link.
  app.get('/:id/supplier-link', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    return sendOk(reply, await getSupplierConfirmationLink(id));
  });

  app.post('/', async (request, reply) => {
    const body = createSchema.parse(request.body);
    const headerKey = request.headers['idempotency-key'];
    const result = await createOrder(
      {
        ...body,
        idempotency_key:
          body.idempotency_key ?? (typeof headerKey === 'string' ? headerKey : undefined),
      },
      actorOf(request),
    );
    await writeAudit(request, {
      action: result.replayed ? 'order.create_replayed' : 'order.create',
      entityType: 'order',
      entityId: result.order.id,
      details: {
        order_number: result.order.order_number,
        source: result.order.source,
        total: String(result.order.total_price),
      },
    });
    return sendOk(reply, result.order, result.replayed ? 200 : 201);
  });

  /**
   * Deterministic WhatsApp intake. Safe to call from the engine or manually
   * from the admin UI when a customer sends a message the bot could not handle.
   */
  app.post('/intake', async (request, reply) => {
    const body = intakeSchema.parse(request.body);
    const outcome = await intakeMessage(body, actorOf(request));

    if (outcome.kind === 'ignored') {
      return reply.status(422).send({
        success: false,
        error: {
          code: 'INTAKE_NOT_MATCHED',
          message: 'The message does not contain a known product code',
          details: { reason: outcome.reason },
        },
      });
    }

    if (outcome.kind === 'needs_info') {
      return reply.status(200).send({
        success: true,
        data: {
          status: 'needs_info',
          questions: outcome.questions,
          matched: outcome.parsed,
        },
      });
    }

    return sendOk(
      reply,
      {
        status: 'created',
        order: outcome.order,
        matched: outcome.parsed,
      },
      201,
    );
  });

  app.patch('/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const body = advanceSchema.parse(request.body);
    const order = await advanceStatus(id, body.status, actorOf(request), body.reason);
    await writeAudit(request, {
      action: 'order.status',
      entityType: 'order',
      entityId: id,
      details: { status: body.status, reason: body.reason ?? null },
    });
    return sendOk(reply, order);
  });

  app.post('/:id/approve', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const body = approveSchema.parse(request.body ?? {});
    const order = await approveOrder(id, actorOf(request), {
      markPrepaidAsPaid: body.mark_prepaid_as_paid,
    });
    await writeAudit(request, {
      action: 'order.approve',
      entityType: 'order',
      entityId: id,
      details: { mark_prepaid_as_paid: Boolean(body.mark_prepaid_as_paid) },
    });
    return sendOk(reply, order);
  });

  app.post('/:id/cancel', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const body = cancelSchema.parse(request.body);
    const order = await cancelOrder(id, body.reason, actorOf(request));
    await writeAudit(request, {
      action: 'order.cancel',
      entityType: 'order',
      entityId: id,
      details: { reason: body.reason },
    });
    return sendOk(reply, order);
  });

  /**
   * Return a delivered order. Delivered orders cannot be cancelled: the stock was
   * already sold, so it must come back through this flow (restock + refund).
   */
  app.post('/:id/return', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const body = returnSchema.parse(request.body);
    const result = await returnOrder(id, body, actorOf(request));
    await writeAudit(request, {
      action: 'order.return',
      entityType: 'order',
      entityId: id,
      details: {
        reason: body.reason,
        restock: body.restock ?? true,
        refund_amount: body.refund_amount ?? null,
        refund_source: body.refund_source ?? null,
      },
    });
    return sendOk(reply, result, 201);
  });

  app.get('/:id/returns', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    return sendOk(reply, await listOrderReturns(id));
  });

  app.post('/:id/supplier-request', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const result = await requestSupplierConfirmation(id, actorOf(request));
    await writeAudit(request, {
      action: 'order.supplier_request',
      entityType: 'order',
      entityId: id,
    });
    return sendOk(reply, result, 201);
  });

  app.post('/:id/supplier-response', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const body = supplierResponseSchema.parse(request.body);
    const result = await recordSupplierResponse(id, body, actorOf(request));
    await writeAudit(request, {
      action: 'order.supplier_response',
      entityType: 'order',
      entityId: id,
      details: {
        response: body.response,
        confirmed_price: body.confirmed_price ?? null,
        confirmed_qty: body.confirmed_qty ?? null,
      },
    });
    return sendOk(reply, result);
  });

  app.post('/:id/assign', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const body = assignSchema.parse(request.body);
    const result = await assignAgent(id, body.agent_id, actorOf(request));
    await writeAudit(request, {
      action: 'order.assign',
      entityType: 'order',
      entityId: id,
      details: { agent_id: body.agent_id.toString() },
    });
    return sendOk(reply, result);
  });

  app.post('/:id/dispatch', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const order = await getOrder(id);
    if (!order.deliveries) conflict('Assign a delivery agent before dispatching this order');
    const result = await markPickedUp(id, order.deliveries.agent_id, actorOf(request));
    await writeAudit(request, {
      action: 'order.dispatch',
      entityType: 'order',
      entityId: id,
      details: { agent_id: String(order.deliveries.agent_id) },
    });
    return sendOk(reply, result);
  });
}
