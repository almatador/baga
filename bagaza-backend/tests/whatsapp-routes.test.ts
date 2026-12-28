import Fastify from 'fastify';
import { Prisma } from '@prisma/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { errorHandler } from '../src/core/errors/error-handler.js';

const { prismaMock, handleInboundMock, phoneFromJidMock, createOrderMock } = vi.hoisted(() => ({
  prismaMock: {
    whatsapp_threads: { findFirst: vi.fn(), findUnique: vi.fn() },
    whatsapp_messages: { create: vi.fn(), findUnique: vi.fn() },
    whatsapp_thread_orders: { upsert: vi.fn() },
    audit_logs: { create: vi.fn() },
  },
  handleInboundMock: vi.fn(),
  phoneFromJidMock: vi.fn((jid: string) => jid.split('@')[0] ?? null),
  createOrderMock: vi.fn(),
}));

vi.mock('../src/core/database/index.js', () => ({ prisma: prismaMock }));
vi.mock('../src/domains/whatsapp/services/inbound.service.js', () => ({
  handleInbound: handleInboundMock,
  phoneFromJid: phoneFromJidMock,
}));
vi.mock('../src/domains/orders/services/orders.service.js', () => ({ createOrder: createOrderMock }));

import { registerWhatsappRoutes } from '../src/domains/whatsapp/routes/whatsapp.routes.js';

describe('WhatsApp API route delivery safety', () => {
  afterEach(() => {
    vi.clearAllMocks();
    process.env.NODE_ENV = 'test';
    delete process.env.BAGAZA_ENVIRONMENT;
    delete process.env.WHATSAPP_APPROVED_TEMPLATES;
  });

  it('refuses free-form messages after the service window and queues only approved templates', async () => {
    prismaMock.whatsapp_threads.findUnique.mockResolvedValue({
      id: 8,
      phone: '+201012345678',
      customer_id: 7,
      last_inbound_at: new Date('2025-01-01T00:00:00.000Z'),
    });
    const app = Fastify();
    await app.register(registerWhatsappRoutes);
    const textResponse = await app.inject({
      method: 'POST',
      url: '/threads/8/messages',
      payload: { type: 'text', message: 'Hello', idempotency_key: 'text-key-0001' },
    });
    expect(textResponse.statusCode).toBe(409);
    expect(prismaMock.whatsapp_messages.create).not.toHaveBeenCalled();

    process.env.WHATSAPP_APPROVED_TEMPLATES = 'order_update:ar_EG';
    prismaMock.whatsapp_messages.findUnique.mockResolvedValue(null);
    prismaMock.whatsapp_messages.create.mockResolvedValue({
      id: 46,
      thread_id: 8,
      message: 'قالب WhatsApp: order_update',
      message_type: 'template',
      status: 'queued',
    });
    const templateResponse = await app.inject({
      method: 'POST',
      url: '/threads/8/messages',
      payload: {
        type: 'template',
        name: 'order_update',
        language: 'ar_EG',
        idempotency_key: 'template-key-001',
      },
    });
    expect(templateResponse.statusCode).toBe(201);
    expect(prismaMock.whatsapp_messages.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        message_type: 'template',
        metadata: { template: { name: 'order_update', language: 'ar_EG', components: [] } },
      }),
    }));
    await app.close();
  });

  it('creates an order only through the explicit order workflow and links it to the conversation', async () => {
    prismaMock.whatsapp_threads.findUnique.mockResolvedValue({
      id: 8,
      phone: '+201012345678',
      customer_id: 7,
    });
    prismaMock.whatsapp_thread_orders.upsert.mockResolvedValue({ id: 1 });
    createOrderMock.mockResolvedValue({
      order: { id: 90, order_number: 'BGZ-000090' },
      replayed: false,
    });
    const app = Fastify();
    app.addHook('preHandler', async (request) => {
      request.auth = {
        userId: 1n,
        sessionId: 1n,
        roles: ['admin'],
        permissions: ['whatsapp.read', 'products.read', 'orders.create'],
      };
    });
    await app.register(registerWhatsappRoutes);

    const response = await app.inject({
      method: 'POST',
      url: '/threads/8/orders',
      payload: {
        items: [{ variant_id: 15, quantity: 1 }],
        address: 'عنوان العميل',
        idempotency_key: 'order-key-0001',
      },
    });

    expect(response.statusCode).toBe(201);
    expect(createOrderMock).toHaveBeenCalledWith(expect.objectContaining({
      customer: { id: 7 },
      source: 'dm',
      payment_method: 'cod',
      idempotency_key: 'wa:8:order-key-0001',
    }), { type: 'admin', id: 1n });
    expect(prismaMock.whatsapp_thread_orders.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: { thread_id: 8, order_id: 90 },
    }));
    await app.close();
  });

  it('queues manual messages without accepting arbitrary metadata and audits only minimized details', async () => {
    prismaMock.whatsapp_threads.findFirst.mockResolvedValue({
      id: 8,
      phone: '+201012345678',
      customer_id: null,
      last_inbound_at: new Date(),
    });
    prismaMock.whatsapp_messages.findUnique.mockResolvedValue(null);
    prismaMock.whatsapp_messages.create.mockResolvedValue({
      id: 45,
      phone: '+201012345678',
      message: 'order update',
      message_type: 'text',
      sender: 'agent',
      direction: 'outbound',
      status: 'queued',
    });
    const app = Fastify();
    await app.register(registerWhatsappRoutes);
    const response = await app.inject({
      method: 'POST',
      url: '/messages',
      payload: {
        phone: '+201012345678',
        message: 'order update',
        idempotency_key: 'manual-message-01',
        metadata: { accessToken: 'must-not-persist' },
      },
    });

    expect(response.statusCode).toBe(201);
    expect(prismaMock.whatsapp_messages.create).toHaveBeenCalledWith({
      data: {
        thread_id: 8,
        customer_id: null,
        phone: '+201012345678',
        message: 'order update',
        message_type: 'text',
        sender: 'agent',
        direction: 'outbound',
        status: 'queued',
        idempotency_key: 'manual-message-01',
      },
    });
    expect(prismaMock.audit_logs.create).toHaveBeenCalledOnce();
    const auditData = prismaMock.audit_logs.create.mock.calls[0]?.[0].data;
    expect(auditData.action).toBe('whatsapp.message.queued');
    expect(auditData.details).toEqual({
      thread_id: 8,
      phoneLast4: '5678',
      messageType: 'text',
      characterCount: 12,
    });
    expect(JSON.stringify(auditData)).not.toContain('must-not-persist');
    await app.close();
  });

  it('marks simulation mode and does not allow the simulation endpoint in Production', async () => {
    handleInboundMock.mockResolvedValue({ status: 'ignored', reason: 'intent:greeting', reply: 'hello' });
    const app = Fastify();
    await app.register(registerWhatsappRoutes);
    const response = await app.inject({ method: 'POST', url: '/simulate', payload: { text: 'hello' } });
    expect(response.statusCode).toBe(200);
    expect(handleInboundMock.mock.calls[0]?.[3]).toEqual({ simulation: true });

    process.env.NODE_ENV = 'production';
    const blocked = await app.inject({ method: 'POST', url: '/simulate', payload: {} });
    expect(blocked.statusCode).toBe(404);
    expect(handleInboundMock).toHaveBeenCalledOnce();
    await app.close();
  });

  it.each(['P2021', 'P2022'])('maps missing schema object %s to SCHEMA_NOT_READY without leaking table details', async (code) => {
    const app = Fastify();
    app.setErrorHandler(errorHandler);
    app.get('/probe', async () => {
      throw new Prisma.PrismaClientKnownRequestError('Schema object missing', {
        code,
        clientVersion: 'test',
        meta: { table: 'whatsapp_threads', column: 'thread_id' },
      });
    });

    const response = await app.inject({ method: 'GET', url: '/probe' });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({
      success: false,
      error: {
        code: 'SCHEMA_NOT_READY',
        message: 'The database schema has not been upgraded for this feature',
      },
    });
    expect(response.body).not.toContain('whatsapp_threads');
    await app.close();
  });
});
