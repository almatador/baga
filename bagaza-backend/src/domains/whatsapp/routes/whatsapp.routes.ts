import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '../../../core/database/index.js';
import { badRequest, conflict, forbidden, idParamSchema, notFound, pageArgs, paginationSchema, sendOk, toInputJson } from '../../../core/http/route-utils.js';
import { writeAudit } from '../../../core/audit/index.js';
import { handleInbound, phoneFromJid } from '../services/inbound.service.js';
import { createOrder } from '../../orders/services/orders.service.js';
import { approvedTemplatesFromEnv, isWithinWhatsAppServiceWindow } from '../services/outbox.service.js';
import { normalizeMetaPhone } from '../providers/meta-cloud-api.js';
import {
  serviceWindowStatus,
  THREAD_FILTERS,
  threadFilterWhere,
} from '../services/control-center.policy.js';

const groupSchema = z.object({
  group_jid: z.string().trim().min(1).max(100),
  group_name: z.string().trim().max(255).optional().nullable(),
  is_active: z.boolean().optional(),
});

const messageSchema = z.object({
  phone: z.string().trim().regex(/^\+?[1-9]\d{7,14}$/).max(50).optional().nullable(),
  message: z.string().trim().min(1).max(4096),
  idempotency_key: z.string().trim().min(8).max(80),
});

const templateComponentSchema = z.object({
  type: z.enum(['header', 'body']),
  parameters: z.array(z.object({
    type: z.literal('text'),
    text: z.string().trim().min(1).max(512),
  }).strict()).max(20),
}).strict();

const threadMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('text'),
    message: z.string().trim().min(1).max(4096),
    idempotency_key: z.string().trim().min(8).max(80),
  }),
  z.object({
    type: z.literal('template'),
    name: z.string().regex(/^[a-z0-9_]{1,512}$/),
    language: z.string().regex(/^[a-z]{2,3}_[A-Z]{2,4}$/),
    components: z.array(templateComponentSchema).max(10).optional(),
    idempotency_key: z.string().trim().min(8).max(80),
  }),
]);

const orderFromThreadSchema = z.object({
  items: z.array(z.object({
    variant_id: z.number().int().positive(),
    quantity: z.number().int().positive().max(999),
    unit_price: z.union([z.string(), z.number()]).optional().nullable(),
  })).min(1).max(20),
  address: z.string().trim().max(500).optional().nullable(),
  note: z.string().trim().max(1000).optional().nullable(),
  shipping_fee: z.union([z.string(), z.number()]).optional().nullable(),
  discount: z.union([z.string(), z.number()]).optional().nullable(),
  cod_confirmed: z.boolean().optional(),
  idempotency_key: z.string().trim().min(8).max(60),
});

export async function registerWhatsappRoutes(app: FastifyInstance) {
  app.get('/order-options', async (request, reply) => {
    if (!request.auth?.permissions.includes('products.read')) forbidden();
    const variants = await prisma.product_variants.findMany({
      where: { is_active: true, products: { status: 'active' } },
      select: {
        id: true,
        sku: true,
        color: true,
        size: true,
        stock_qty: true,
        reserved_qty: true,
        products: { select: { name: true, code: true } },
      },
      orderBy: { id: 'desc' },
      take: 100,
    });
    return sendOk(reply, variants.map((variant) => ({
      id: variant.id,
      sku: variant.sku,
      color: variant.color,
      size: variant.size,
      available_qty: Math.max(0, variant.stock_qty - variant.reserved_qty),
      product_name: variant.products.name,
      product_code: variant.products.code,
    })));
  });

  app.get('/templates', async (_request, reply) => {
    return sendOk(reply, approvedTemplatesFromEnv());
  });

  app.get('/threads', async (request, reply) => {
    const query = paginationSchema.extend({
      status: z.enum(['open', 'closed']).optional(),
      filter: z.enum(THREAD_FILTERS).optional(),
    }).parse(request.query);
    const where = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.filter ? threadFilterWhere(query.filter) : {}),
      ...(query.q ? {
        OR: [
          { phone: { contains: query.q } },
          { display_name: { contains: query.q } },
          { customers: { name: { contains: query.q } } },
        ],
      } : {}),
    };
    const [items, total] = await prisma.$transaction([
      prisma.whatsapp_threads.findMany({
        where,
        select: {
          id: true,
          phone: true,
          display_name: true,
          status: true,
          unread_count: true,
          last_message_at: true,
          last_inbound_at: true,
          customer_id: true,
          customers: { select: { id: true, name: true, phone: true } },
        },
        orderBy: [{ last_message_at: 'desc' }, { id: 'desc' }],
        ...pageArgs(query.page, query.limit),
      }),
      prisma.whatsapp_threads.count({ where }),
    ]);
    return sendOk(reply, {
      items: items.map((item) => ({
        ...item,
        service_window: serviceWindowStatus(item.last_inbound_at),
      })),
      total,
      page: query.page,
      limit: query.limit,
    });
  });

  app.get('/threads/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const thread = await prisma.whatsapp_threads.findUnique({
      where: { id },
      select: {
        id: true,
        phone: true,
        display_name: true,
        status: true,
        unread_count: true,
        last_message_at: true,
        last_inbound_at: true,
        last_outbound_at: true,
        customer_id: true,
        customers: { select: { id: true, name: true, phone: true } },
        messages: {
          orderBy: { created_at: 'desc' },
          take: 100,
          select: {
            id: true,
            direction: true,
            sender: true,
            message: true,
            message_type: true,
            status: true,
            error_code: true,
            error_message: true,
            attempts: true,
            idempotency_key: true,
            created_at: true,
            accepted_at: true,
            delivered_at: true,
            read_at: true,
            failed_at: true,
          },
        },
        thread_orders: {
          orderBy: { created_at: 'desc' },
          select: {
            created_at: true,
            orders: { select: { id: true, order_number: true, status: true, payment_status: true, total_price: true, created_at: true } },
          },
        },
      },
    });
    if (!thread) notFound('WhatsApp conversation not found');
    const { thread_orders, messages, ...details } = thread;
    const [notes, customerSummary] = await Promise.all([
      loadThreadNotes(id),
      loadCustomerSummary(thread.customer_id ?? thread.customers?.id ?? null),
    ]);
    return sendOk(reply, {
      ...details,
      messages: [...messages].reverse(),
      linked_orders: thread_orders.map((link) => link.orders),
      service_window: serviceWindowStatus(thread.last_inbound_at),
      internal_notes: notes,
      customer_summary: customerSummary,
    });
  });

  app.post('/threads/:id/read', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const thread = await prisma.whatsapp_threads.update({
      where: { id },
      data: { unread_count: 0 },
      select: { id: true },
    });
    await writeAudit(request, {
      action: 'whatsapp.thread.read',
      entityType: 'whatsapp_thread',
      entityId: thread.id,
    });
    return sendOk(reply, { id: thread.id, unread_count: 0 });
  });

  app.post('/threads/:id/customer', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    if (!request.auth?.permissions.includes('whatsapp.read')) forbidden();
    const body = z.object({ customer_id: z.number().int().positive() }).parse(request.body);
    const [thread, customer] = await Promise.all([
      prisma.whatsapp_threads.findUnique({ where: { id }, select: { id: true, phone: true, customer_id: true } }),
      prisma.customers.findUnique({ where: { id: body.customer_id }, select: { id: true, phone: true } }),
    ]);
    if (!thread) notFound('WhatsApp conversation not found');
    if (!customer || !thread.phone || !sameMetaPhone(customer.phone, thread.phone)) {
      badRequest('The selected customer phone does not exactly match this conversation.');
    }
    if (thread.customer_id && thread.customer_id !== customer.id) {
      conflict('This conversation is already linked to another customer.');
    }
    if (!thread.customer_id) {
      const linked = await prisma.whatsapp_threads.updateMany({
        where: { id, customer_id: null },
        data: { customer_id: customer.id },
      });
      if (linked.count !== 1) conflict('This conversation was linked to a customer by another operator.');
    }
    await writeAudit(request, {
      action: 'whatsapp.thread.customer_linked',
      entityType: 'whatsapp_thread',
      entityId: id,
      details: { customer_id: customer.id },
    });
    return sendOk(reply, { thread_id: id, customer_id: customer.id });
  });

  app.post('/threads/:id/orders', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const body = orderFromThreadSchema.parse(request.body);
    const thread = await prisma.whatsapp_threads.findUnique({
      where: { id },
      select: { id: true, phone: true, customer_id: true },
    });
    if (!thread) notFound('WhatsApp conversation not found');
    if (!thread.customer_id) conflict('Link a verified customer to this conversation before creating an order.');
    if (!request.auth?.permissions.includes('orders.create')) forbidden();
    if (!request.auth?.permissions.includes('products.read')) forbidden();
    if (!request.auth?.permissions.includes('whatsapp.read')) forbidden();
    const result = await createOrder({
      customer: { id: thread.customer_id },
      source: 'dm',
      payment_method: 'cod',
      address: body.address,
      note: body.note,
      shipping_fee: body.shipping_fee,
      discount: body.discount,
      items: body.items,
      idempotency_key: `wa:${id}:${body.idempotency_key}`,
    }, { type: 'admin', id: request.auth.userId });
    await prisma.whatsapp_thread_orders.upsert({
      where: { thread_id_order_id: { thread_id: id, order_id: result.order.id } },
      update: {},
      create: { thread_id: id, order_id: result.order.id },
    });
    await writeAudit(request, {
      action: 'whatsapp.thread.order_created',
      entityType: 'whatsapp_thread',
      entityId: id,
      details: {
        order_id: result.order.id,
        replayed: result.replayed,
        cod_confirmed: body.cod_confirmed === true,
      },
    });
    return sendOk(reply, {
      order_id: result.order.id,
      order_number: result.order.order_number,
      replayed: result.replayed,
    }, result.replayed ? 200 : 201);
  });

  app.post('/threads/:id/messages', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const body = threadMessageSchema.parse(request.body);
    const thread = await prisma.whatsapp_threads.findUnique({
      where: { id },
      select: { id: true, phone: true, customer_id: true, last_inbound_at: true },
    });
    if (!thread) notFound('WhatsApp conversation not found');
    if (!thread.phone) badRequest('This conversation has no individual recipient.');

    const template = body.type === 'template'
      ? approvedTemplatesFromEnv().find((item) => item.name === body.name && item.language === body.language)
      : null;
    if (body.type === 'template' && !template) badRequest('The requested WhatsApp template is not approved.');
    if (body.type === 'text' && !isWithinWhatsAppServiceWindow(thread.last_inbound_at)) {
      conflict('Free-form text is available only within 24 hours of the customer’s latest message. Use an approved template.');
    }

    const message = body.type === 'text'
      ? body.message
      : `قالب WhatsApp: ${body.name}`;
    const metadata = body.type === 'template'
      ? { template: { name: body.name, language: body.language, components: body.components ?? [] } }
      : undefined;
    const row = await createOutboundMessage({
      threadId: thread.id,
      customerId: thread.customer_id,
      phone: thread.phone,
      message,
      messageType: body.type,
      idempotencyKey: body.idempotency_key,
      metadata,
    });
    await writeAudit(request, {
      action: 'whatsapp.message.queued',
      entityType: 'whatsapp_message',
      entityId: row.id,
      details: {
        thread_id: thread.id,
        phoneLast4: thread.phone.replace(/\D/g, '').slice(-4),
        messageType: body.type,
        characterCount: body.type === 'text' ? body.message.length : 0,
        template: body.type === 'template' ? body.name : undefined,
      },
    });
    return sendOk(reply, row, 201);
  });

  app.post('/messages/:id/retry', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const message = await prisma.whatsapp_messages.findUnique({
      where: { id },
      select: { id: true, status: true, error_code: true, attempts: true, idempotency_key: true },
    });
    if (!message) notFound('WhatsApp message not found');
    if (
      message.status !== 'failed'
      || message.error_code !== '429'
      || message.attempts < 1
      || !message.idempotency_key
    ) conflict('This WhatsApp message is not eligible for retry.');
    const queued = await prisma.whatsapp_messages.updateMany({
      where: { id, status: 'failed', error_code: '429' },
      data: {
        status: 'queued',
        failed_at: null,
        next_attempt_at: new Date(),
        error_code: null,
        error_message: null,
      },
    });
    if (queued.count !== 1) conflict('This WhatsApp message is no longer eligible for retry.');
    await writeAudit(request, {
      action: 'whatsapp.message.retry_queued',
      entityType: 'whatsapp_message',
      entityId: id,
      details: { previousAttempts: message.attempts },
    });
    return sendOk(reply, { id, status: 'queued' });
  });

  app.get('/groups', async (request, reply) => {
    const query = paginationSchema.parse(request.query);
    const [items, total] = await prisma.$transaction([
      prisma.whatsapp_groups.findMany({
        orderBy: { id: query.sortDir },
        ...pageArgs(query.page, query.limit),
      }),
      prisma.whatsapp_groups.count(),
    ]);
    return sendOk(reply, { items, total, page: query.page, limit: query.limit });
  });

  app.post('/groups', async (request, reply) => {
    const data = groupSchema.parse(request.body);
    const group = await prisma.whatsapp_groups.create({ data });
    return sendOk(reply, group, 201);
  });

  app.patch('/groups/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const data = groupSchema.partial().parse(request.body);
    const group = await prisma.whatsapp_groups.update({ where: { id }, data });
    return sendOk(reply, group);
  });

  app.get('/messages', async (request, reply) => {
    const query = paginationSchema.parse(request.query);
    const [items, total] = await prisma.$transaction([
      prisma.whatsapp_messages.findMany({
        orderBy: { created_at: query.sortDir },
        ...pageArgs(query.page, query.limit),
      }),
      prisma.whatsapp_messages.count(),
    ]);
    return sendOk(reply, { items, total, page: query.page, limit: query.limit });
  });

  app.post('/messages', async (request, reply) => {
    const data = messageSchema.parse(request.body);
    const phone = data.phone ? normalizeMetaPhone(data.phone) : null;
    if (!phone) badRequest('A WhatsApp recipient is required.');
    const thread = await prisma.whatsapp_threads.findFirst({
      where: { OR: [{ phone }, { chat_jid: phone }] },
      select: { id: true, phone: true, customer_id: true, last_inbound_at: true },
    });
    if (!thread || !thread.phone) notFound('An existing WhatsApp conversation is required.');
    if (!isWithinWhatsAppServiceWindow(thread.last_inbound_at)) {
      conflict('Free-form text is available only within 24 hours of the customer’s latest message.');
    }
    const message = await createOutboundMessage({
      threadId: thread.id,
      customerId: thread.customer_id,
      phone,
      message: data.message,
      messageType: 'text',
      idempotencyKey: data.idempotency_key,
    });
    await writeAudit(request, {
      action: 'whatsapp.message.queued',
      entityType: 'whatsapp_message',
      entityId: message.id,
      details: {
        thread_id: thread.id,
        phoneLast4: phone.replace(/\D/g, '').slice(-4),
        messageType: 'text',
        characterCount: data.message.length,
      },
    });
    return sendOk(reply, message, 201);
  });

  app.get('/settings', async (_request, reply) => {
    const settings = await prisma.whatsapp_settings.findFirst({ orderBy: { id: 'asc' } });
    return sendOk(reply, settings);
  });

  /**
   * Feeds a message through the exact same handler the Baileys worker uses.
   * Lets the team test the bot without a phone, and gives us end-to-end coverage.
   */
  app.post('/simulate', async (request, reply) => {
    if (process.env.NODE_ENV === 'production' || process.env.BAGAZA_ENVIRONMENT?.toUpperCase() === 'PRODUCTION') {
      return reply.code(404).send({ success: false, error: { code: 'NOT_FOUND', message: 'Not found.' } });
    }
    const body = simulateSchema.parse(request.body);
    const replies: Array<{ chatJid: string; text: string }> = [];

    const result = await handleInbound(
      {
        waMessageId: body.wa_message_id ?? `sim-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        chatJid: body.chat_jid,
        senderJid: body.sender_jid,
        text: body.text,
        isGroup: body.is_group,
        fromMe: body.from_me,
        pushName: body.push_name,
      },
      async (chatJid, text) => {
        replies.push({ chatJid, text });
      },
      { type: 'admin', id: request.auth?.userId ?? null },
      { simulation: true },
    );

    return sendOk(reply, { result, replies });
  });

  app.get('/events', async (request, reply) => {
    const query = paginationSchema.extend({
      direction: z.enum(['in', 'out']).optional(),
      only_errors: z.coerce.boolean().optional(),
    }).parse(request.query);

    const where = {
      ...(query.direction ? { direction: query.direction } : {}),
      ...(query.only_errors ? { error: { not: null } } : {}),
    };

    const [items, total] = await prisma.$transaction([
      prisma.whatsapp_events.findMany({
        where,
        orderBy: { id: 'desc' },
        select: {
          id: true,
          direction: true,
          event_type: true,
          status: true,
          processed_at: true,
          error: true,
          created_at: true,
        },
        ...pageArgs(query.page, query.limit),
      }),
      prisma.whatsapp_events.count({ where }),
    ]);

    return sendOk(reply, { items, total, page: query.page, limit: query.limit });
  });

  app.get('/sessions', async (_request, reply) => {
    const sessions = await prisma.whatsapp_sessions.findMany({ orderBy: { id: 'asc' } });
    return sendOk(reply, sessions);
  });

  app.get('/phone-preview', async (request, reply) => {
    const { jid } = z.object({ jid: z.string().trim().min(3).max(100) }).parse(request.query);
    return sendOk(reply, { jid, phone: phoneFromJid(jid) });
  });
}

async function createOutboundMessage(input: {
  threadId: number;
  customerId: number | null;
  phone: string;
  message: string;
  messageType: 'text' | 'template';
  idempotencyKey: string;
  metadata?: Record<string, unknown>;
}) {
  const existing = await prisma.whatsapp_messages.findUnique({
    where: { idempotency_key: input.idempotencyKey },
  });
  if (existing) {
    if (
      existing.thread_id !== input.threadId
      || existing.message !== input.message
      || existing.message_type !== input.messageType
      || JSON.stringify(existing.metadata ?? null) !== JSON.stringify(input.metadata ?? null)
    ) conflict('This idempotency key was already used for a different message.');
    return existing;
  }
  try {
    return await prisma.whatsapp_messages.create({
      data: {
        thread_id: input.threadId,
        customer_id: input.customerId,
        phone: input.phone,
        message: input.message,
        message_type: input.messageType,
        sender: 'agent',
        direction: 'outbound',
        status: 'queued',
        idempotency_key: input.idempotencyKey,
        ...(input.metadata ? { metadata: toInputJson(input.metadata) } : {}),
      },
    });
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    const duplicate = await prisma.whatsapp_messages.findUnique({
      where: { idempotency_key: input.idempotencyKey },
    });
    if (!duplicate) throw error;
    if (
      duplicate.thread_id !== input.threadId
      || duplicate.message !== input.message
      || duplicate.message_type !== input.messageType
      || JSON.stringify(duplicate.metadata ?? null) !== JSON.stringify(input.metadata ?? null)
    ) conflict('This idempotency key was already used for a different message.');
    return duplicate;
  }
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002';
}

function sameMetaPhone(left: string, right: string): boolean {
  try {
    return normalizeMetaPhone(left) === normalizeMetaPhone(right);
  } catch {
    return false;
  }
}

/** Optional 006 notes; missing schema degrades instead of breaking the inbox. */
async function loadThreadNotes(threadId: number) {
  try {
    const items = await prisma.whatsapp_internal_notes.findMany({
      where: { thread_id: threadId },
      orderBy: { created_at: 'desc' },
      take: 100,
      select: { id: true, body: true, author_id: true, author_name: true, created_at: true },
    });
    return { available: true, items };
  } catch {
    return { available: false, items: [] as Array<{
      id: number; body: string; author_id: bigint | null; author_name: string | null; created_at: Date;
    }> };
  }
}

/** Customer orders summary using existing 004/001 tables (no 006 dependency). */
async function loadCustomerSummary(customerId: number | null) {
  if (!customerId) {
    return { available: true, orders_count: 0, total_spent: '0', recent_orders: [] as unknown[] };
  }
  try {
    const [recentOrders, aggregate] = await Promise.all([
      prisma.orders.findMany({
        where: { customer_id: customerId },
        orderBy: { created_at: 'desc' },
        take: 5,
        select: {
          id: true,
          order_number: true,
          status: true,
          payment_status: true,
          total_price: true,
          created_at: true,
        },
      }),
      prisma.orders.aggregate({
        where: { customer_id: customerId, status: { notIn: ['cancelled', 'returned'] } },
        _sum: { total_price: true },
        _count: { _all: true },
      }),
    ]);
    return {
      available: true,
      orders_count: aggregate._count._all,
      total_spent: aggregate._sum.total_price == null ? '0' : String(aggregate._sum.total_price),
      recent_orders: recentOrders.map((order) => ({
        ...order,
        total_price: order.total_price == null ? null : String(order.total_price),
      })),
    };
  } catch {
    return { available: false, orders_count: null, total_spent: null, recent_orders: [] as unknown[] };
  }
}

const simulateSchema = z.object({
  text: z.string().min(1).max(4000),
  chat_jid: z.string().trim().min(3).max(100).default('201012345678@s.whatsapp.net'),
  sender_jid: z.string().trim().min(3).max(100).default('201012345678@s.whatsapp.net'),
  wa_message_id: z.string().trim().min(3).max(120).optional(),
  is_group: z.boolean().optional(),
  from_me: z.boolean().optional(),
  push_name: z.string().trim().max(100).optional(),
});
