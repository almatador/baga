import Fastify from 'fastify';
import { Prisma } from '@prisma/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { errorHandler } from '../src/core/errors/error-handler.js';

const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    $transaction: vi.fn(),
    audit_logs: { create: vi.fn() },
    whatsapp_threads: { findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    whatsapp_quick_replies: {
      findMany: vi.fn(),
      count: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    whatsapp_internal_notes: { findMany: vi.fn(), create: vi.fn(), deleteMany: vi.fn() },
    whatsapp_attachment_queue: { create: vi.fn() },
    whatsapp_templates: { findMany: vi.fn(), create: vi.fn(), deleteMany: vi.fn(), upsert: vi.fn() },
    whatsapp_status_template_map: { findMany: vi.fn(), upsert: vi.fn() },
    whatsapp_automation_settings: { findFirst: vi.fn(), update: vi.fn(), create: vi.fn() },
    whatsapp_keyword_triggers: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    whatsapp_messages: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      updateMany: vi.fn(),
      groupBy: vi.fn(),
    },
    whatsapp_events: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
      updateMany: vi.fn(),
      groupBy: vi.fn(),
    },
    whatsapp_worker_heartbeats: { findUnique: vi.fn() },
    customers: { findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn() },
    orders: { findMany: vi.fn(), aggregate: vi.fn() },
  },
}));

vi.mock('../src/core/database/index.js', () => ({ prisma: prismaMock }));

import { registerWhatsappControlCenterRoutes } from '../src/domains/whatsapp/routes/control-center.routes.js';

const FULL_PERMISSIONS = [
  'whatsapp.read',
  'whatsapp.manage',
  'whatsapp.send',
  'customers.read',
  'customers.create',
  'customers.update',
];

const ENV_KEYS = [
  'WHATSAPP_APPROVED_TEMPLATES',
  'WHATSAPP_LIVE_SEND_ENABLED',
  'WHATSAPP_META_ACCESS_TOKEN',
  'WHATSAPP_META_WABA_ID',
  'WHATSAPP_META_PHONE_NUMBER_ID',
  'WHATSAPP_META_APP_SECRET',
  'META_APP_SECRET',
  'WHATSAPP_META_VERIFY_TOKEN',
  'META_WEBHOOK_VERIFY_TOKEN',
  'WHATSAPP_META_ENABLED',
  'WHATSAPP_META_GRAPH_VERSION',
  'META_GRAPH_VERSION',
];

function missingSchemaError() {
  return new Prisma.PrismaClientKnownRequestError('Schema object missing', {
    code: 'P2021',
    clientVersion: 'test',
    meta: { table: 'whatsapp_quick_replies' },
  });
}

async function makeApp(permissions = FULL_PERMISSIONS) {
  const app = Fastify();
  app.setErrorHandler(errorHandler);
  app.addHook('preHandler', async (request) => {
    request.auth = { userId: 1n, sessionId: 1n, roles: ['admin'], permissions };
  });
  await app.register(registerWhatsappControlCenterRoutes);
  return app;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  for (const key of ENV_KEYS) delete process.env[key];
  prismaMock.$transaction.mockImplementation(async (arg: unknown) =>
    typeof arg === 'function'
      ? (arg as (tx: typeof prismaMock) => Promise<unknown>)(prismaMock)
      : Promise.all(arg as Array<Promise<unknown>>),
  );
  prismaMock.audit_logs.create.mockResolvedValue({ id: 1n });
});

afterEach(() => {
  vi.unstubAllGlobals();
  for (const key of ENV_KEYS) delete process.env[key];
});

describe('WhatsApp Control Center routes', () => {
  it('manages quick replies with audit details that exclude message bodies', async () => {
    const row = {
      id: 5,
      title: 'الشحن',
      category: 'shipping',
      body: 'الشحن 50 جنيه',
      sort_order: 1,
      is_active: true,
      created_by: 1n,
    };
    prismaMock.whatsapp_quick_replies.create.mockResolvedValue(row);
    const app = await makeApp();
    const created = await app.inject({
      method: 'POST',
      url: '/quick-replies',
      payload: { title: 'الشحن', category: 'shipping', body: 'الشحن 50 جنيه', sort_order: 1 },
    });
    expect(created.statusCode).toBe(201);
    expect(created.json().data).toMatchObject({ id: 5, title: 'الشحن', created_by: '1' });
    expect(prismaMock.whatsapp_quick_replies.create).toHaveBeenCalledWith({
      data: {
        title: 'الشحن',
        category: 'shipping',
        body: 'الشحن 50 جنيه',
        sort_order: 1,
        is_active: true,
        created_by: 1n,
      },
    });
    const audit = prismaMock.audit_logs.create.mock.calls[0]?.[0].data;
    expect(audit.action).toBe('whatsapp.quick_reply.created');
    expect(audit.details).toEqual({ category: 'shipping', is_active: true });
    expect(JSON.stringify(audit)).not.toContain('الشحن 50 جنيه');

    prismaMock.whatsapp_quick_replies.findMany.mockResolvedValue([row]);
    prismaMock.whatsapp_quick_replies.count.mockResolvedValue(1);
    const listed = await app.inject({ method: 'GET', url: '/quick-replies?active=true' });
    expect(listed.statusCode).toBe(200);
    expect(listed.json().data).toMatchObject({ total: 1, page: 1 });
    expect(prismaMock.whatsapp_quick_replies.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { is_active: true } }),
    );

    prismaMock.whatsapp_quick_replies.update.mockResolvedValue({ ...row, body: 'الشحن 60 جنيه' });
    const updated = await app.inject({
      method: 'PATCH',
      url: '/quick-replies/5',
      payload: { body: 'الشحن 60 جنيه' },
    });
    expect(updated.statusCode).toBe(200);
    expect(prismaMock.audit_logs.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ action: 'whatsapp.quick_reply.updated' }),
    }));

    prismaMock.whatsapp_quick_replies.delete.mockResolvedValue(row);
    const deleted = await app.inject({ method: 'DELETE', url: '/quick-replies/5' });
    expect(deleted.statusCode).toBe(200);
    expect(deleted.json().data).toEqual({ id: 5, deleted: true });
    await app.close();
  });

  it('maps missing schema to SCHEMA_NOT_READY without leaking table names', async () => {
    prismaMock.whatsapp_quick_replies.create.mockRejectedValue(missingSchemaError());
    const app = await makeApp();
    const response = await app.inject({
      method: 'POST',
      url: '/quick-replies',
      payload: { title: 'الشحن', body: 'الشحن 50 جنيه' },
    });
    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({
      success: false,
      error: {
        code: 'SCHEMA_NOT_READY',
        message: 'The database schema has not been upgraded for this feature',
      },
    });
    expect(response.body).not.toContain('whatsapp_quick_replies');
    await app.close();
  });

  it('stores internal notes without ever queuing a WhatsApp message', async () => {
    prismaMock.whatsapp_threads.findUnique.mockResolvedValue({ id: 3 });
    const note = {
      id: 9,
      thread_id: 3,
      body: 'العميل طلب تأجيل الشحن',
      author_id: 1n,
      author_name: null,
      created_at: new Date('2026-01-02T10:00:00.000Z'),
    };
    prismaMock.whatsapp_internal_notes.create.mockResolvedValue(note);
    const app = await makeApp();
    const created = await app.inject({
      method: 'POST',
      url: '/threads/3/notes',
      payload: { body: 'العميل طلب تأجيل الشحن' },
    });
    expect(created.statusCode).toBe(201);
    expect(created.json().data).toMatchObject({ id: 9, body: 'العميل طلب تأجيل الشحن', author_id: '1' });
    expect(prismaMock.whatsapp_messages.create).not.toHaveBeenCalled();
    expect(prismaMock.whatsapp_messages.findMany).not.toHaveBeenCalled();
    expect(prismaMock.audit_logs.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        action: 'whatsapp.note.created',
        details: { thread_id: 3, sent_to_whatsapp: false },
      }),
    }));

    prismaMock.whatsapp_internal_notes.deleteMany.mockResolvedValue({ count: 1 });
    const deleted = await app.inject({ method: 'DELETE', url: '/threads/3/notes/9' });
    expect(deleted.statusCode).toBe(200);
    expect(prismaMock.whatsapp_internal_notes.deleteMany).toHaveBeenCalledWith({
      where: { id: 9, thread_id: 3 },
    });

    prismaMock.whatsapp_internal_notes.deleteMany.mockResolvedValue({ count: 0 });
    const missing = await app.inject({ method: 'DELETE', url: '/threads/3/notes/99' });
    expect(missing.statusCode).toBe(404);
    await app.close();
  });

  it('toggles thread open/closed status and audits it', async () => {
    prismaMock.whatsapp_threads.update.mockResolvedValue({ id: 3, status: 'closed' });
    const app = await makeApp();
    const response = await app.inject({
      method: 'PATCH',
      url: '/threads/3/status',
      payload: { status: 'closed' },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().data).toEqual({ id: 3, status: 'closed' });
    expect(prismaMock.audit_logs.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        action: 'whatsapp.thread.status_changed',
        entity_id: '3',
        details: { status: 'closed' },
      }),
    }));

    const invalid = await app.inject({
      method: 'PATCH',
      url: '/threads/3/status',
      payload: { status: 'archived' },
    });
    expect(invalid.statusCode).toBe(400);
    await app.close();
  });

  it('prechecks attachments with media-policy metadata only and never queues or sends', async () => {
    prismaMock.whatsapp_threads.findUnique.mockResolvedValue({
      id: 3,
      phone: '+201012345678',
      customer_id: 7,
      last_inbound_at: new Date(),
    });
    prismaMock.whatsapp_attachment_queue.create.mockResolvedValue({
      id: 4,
      status: 'prechecked',
      mime_type: 'image/jpeg',
      extension: 'jpg',
      size_bytes: 2048,
      created_at: new Date('2026-01-02T10:00:00.000Z'),
    });
    const app = await makeApp();
    const response = await app.inject({
      method: 'POST',
      url: '/threads/3/attachments',
      payload: { mime_type: 'image/jpeg', size_bytes: 2048, caption: 'صورة' },
    });
    expect(response.statusCode).toBe(201);
    expect(response.json().data).toMatchObject({
      id: 4,
      mime_type: 'image/jpeg',
      extension: 'jpg',
      size_bytes: 2048,
      queued: false,
      send_supported: false,
    });
    expect(prismaMock.whatsapp_attachment_queue.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        thread_id: 3,
        mime_type: 'image/jpeg',
        extension: 'jpg',
        size_bytes: 2048,
        status: 'prechecked',
        created_by: 1n,
      }),
    }));
    expect(prismaMock.whatsapp_messages.create).not.toHaveBeenCalled();

    const unsupported = await app.inject({
      method: 'POST',
      url: '/threads/3/attachments',
      payload: { mime_type: 'text/html', size_bytes: 10 },
    });
    expect(unsupported.statusCode).toBe(400);
    expect(unsupported.json().error.details).toEqual({ code: 'unsupported_media_type' });

    const tooLarge = await app.inject({
      method: 'POST',
      url: '/threads/3/attachments',
      payload: { mime_type: 'image/jpeg', size_bytes: 16 * 1024 * 1024 + 1 },
    });
    expect(tooLarge.statusCode).toBe(400);
    expect(tooLarge.json().error.details).toEqual({ code: 'media_too_large' });

    prismaMock.whatsapp_threads.findUnique.mockResolvedValue({
      id: 3,
      phone: '+201012345678',
      customer_id: 7,
      last_inbound_at: new Date('2025-01-01T00:00:00.000Z'),
    });
    const expired = await app.inject({
      method: 'POST',
      url: '/threads/3/attachments',
      payload: { mime_type: 'image/jpeg', size_bytes: 2048 },
    });
    expect(expired.statusCode).toBe(409);
    await app.close();
  });

  it('searches candidate customers and creates and links a customer from the thread', async () => {
    prismaMock.whatsapp_threads.findUnique.mockResolvedValue({
      id: 3,
      phone: '+201012345678',
      customer_id: null,
    });
    prismaMock.customers.findMany.mockResolvedValue([
      { id: 7, name: 'أحمد', phone: '201012345678', address: null },
    ]);
    const app = await makeApp();
    const candidates = await app.inject({
      method: 'GET',
      url: '/threads/3/customer-candidates?q=أحمد',
    });
    expect(candidates.statusCode).toBe(200);
    expect(candidates.json().data.items[0]).toMatchObject({
      id: 7,
      name: 'أحمد',
      phone_matches_thread: true,
    });
    expect(prismaMock.customers.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { OR: [{ name: { contains: 'أحمد' } }, { phone: { contains: 'أحمد' } }] },
      take: 20,
    }));

    prismaMock.customers.findUnique.mockResolvedValue(null);
    prismaMock.customers.create.mockResolvedValue({ id: 11, name: 'أحمد', phone: '+201012345678' });
    prismaMock.whatsapp_threads.updateMany.mockResolvedValue({ count: 1 });
    const created = await app.inject({
      method: 'POST',
      url: '/threads/3/customer/create',
      payload: { name: 'أحمد', phone: '+201012345678' },
    });
    expect(created.statusCode).toBe(201);
    expect(created.json().data).toEqual({
      thread_id: 3,
      customer: { id: 11, name: 'أحمد', phone: '+201012345678' },
    });
    expect(prismaMock.customers.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ name: 'أحمد', phone: '+201012345678', source: 'whatsapp' }),
    }));
    expect(prismaMock.whatsapp_threads.updateMany).toHaveBeenCalledWith({
      where: { id: 3, customer_id: null },
      data: { customer_id: 11 },
    });
    expect(prismaMock.audit_logs.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        action: 'whatsapp.thread.customer_created',
        details: { customer_id: 11 },
      }),
    }));

    const mismatch = await app.inject({
      method: 'POST',
      url: '/threads/3/customer/create',
      payload: { name: 'أحمد', phone: '+201099999999' },
    });
    expect(mismatch.statusCode).toBe(400);

    prismaMock.whatsapp_threads.findUnique.mockResolvedValue({
      id: 3,
      phone: '+201012345678',
      customer_id: 5,
    });
    const alreadyLinked = await app.inject({
      method: 'POST',
      url: '/threads/3/customer/create',
      payload: { name: 'أحمد', phone: '+201012345678' },
    });
    expect(alreadyLinked.statusCode).toBe(409);
    await app.close();
  });

  it('requires customers.read for candidate search', async () => {
    const app = await makeApp(['whatsapp.read']);
    const response = await app.inject({
      method: 'GET',
      url: '/threads/3/customer-candidates?q=أحمد',
    });
    expect(response.statusCode).toBe(403);
    await app.close();
  });

  it('requires customers.create to create a customer from a conversation', async () => {
    const app = await makeApp(['whatsapp.read']);
    const response = await app.inject({
      method: 'POST',
      url: '/threads/3/customer/create',
      payload: { name: 'أحمد', phone: '+201012345678' },
    });
    expect(response.statusCode).toBe(403);
    expect(prismaMock.customers.create).not.toHaveBeenCalled();
    await app.close();
  });

  it('lists env and DB templates with Approved/Pending/Rejected buckets and graceful 006 fallback', async () => {
    process.env.WHATSAPP_APPROVED_TEMPLATES = 'order_update:ar_EG';
    prismaMock.whatsapp_templates.findMany.mockResolvedValue([
      {
        id: 2,
        name: 'order_update',
        language: 'ar_EG',
        status: 'APPROVED',
        category: 'UTILITY',
        source: 'meta',
        last_synced_at: null,
      },
      {
        id: 3,
        name: 'promo',
        language: 'ar_EG',
        status: 'pending',
        category: null,
        source: 'local',
        last_synced_at: null,
      },
      {
        id: 4,
        name: 'old_promo',
        language: 'ar_EG',
        status: 'REJECTED',
        category: null,
        source: 'local',
        last_synced_at: null,
      },
    ]);
    prismaMock.whatsapp_status_template_map.findMany.mockResolvedValue([
      {
        status_key: 'order_confirmation',
        template_id: 2,
        templates: { id: 2, name: 'order_update', language: 'ar_EG', status: 'APPROVED' },
      },
    ]);
    const app = await makeApp();
    const response = await app.inject({ method: 'GET', url: '/templates/list' });
    expect(response.statusCode).toBe(200);
    const data = response.json().data;
    expect(data.schema_ready).toBe(true);
    expect(data.mapping_schema_ready).toBe(true);
    expect(data.sync_configured).toBe(false);
    expect(data.live_send_enabled).toBe(false);
    const byName = new Map(data.items.map((item: { name: string }) => [item.name, item]));
    expect(byName.get('order_update')).toMatchObject({ status: 'Approved', send_ready: true });
    expect(byName.get('promo')).toMatchObject({ status: 'Pending', send_ready: false });
    expect(byName.get('old_promo')).toMatchObject({ status: 'Rejected', send_ready: false });
    expect(data.mappings).toHaveLength(6);
    expect(data.mappings[0]).toMatchObject({
      status_key: 'order_confirmation',
      template_id: 2,
      template: { send_ready: true, status: 'Approved' },
    });

    prismaMock.whatsapp_templates.findMany.mockRejectedValue(missingSchemaError());
    const fallback = await app.inject({ method: 'GET', url: '/templates/list' });
    expect(fallback.statusCode).toBe(200);
    expect(fallback.json().data.schema_ready).toBe(false);
    expect(fallback.json().data.mapping_schema_ready).toBe(false);
    expect(fallback.json().data.items).toEqual([
      expect.objectContaining({ name: 'order_update', language: 'ar_EG', source: 'env', send_ready: true }),
    ]);
    await app.close();
  });

  it('creates and deletes local templates only when they are approved and allowlisted for sending', async () => {
    process.env.WHATSAPP_APPROVED_TEMPLATES = 'shipping_update:ar_EG';
    prismaMock.whatsapp_templates.create.mockResolvedValue({
      id: 8,
      name: 'shipping_update',
      language: 'ar_EG',
      status: 'Approved',
      category: 'UTILITY',
      source: 'local',
      last_synced_at: null,
    });
    const app = await makeApp();
    const created = await app.inject({
      method: 'POST',
      url: '/templates/local',
      payload: { name: 'shipping_update', language: 'ar_EG', category: 'UTILITY' },
    });
    expect(created.statusCode).toBe(201);
    expect(created.json().data).toMatchObject({
      id: 8,
      status: 'Approved',
      in_env_allowlist: true,
      send_ready: true,
    });

    prismaMock.whatsapp_templates.create.mockResolvedValue({
      id: 9,
      name: 'local_only',
      language: 'ar_EG',
      status: 'Pending',
      category: null,
      source: 'local',
      last_synced_at: null,
    });
    const pending = await app.inject({
      method: 'POST',
      url: '/templates/local',
      payload: { name: 'local_only', language: 'ar_EG', status: 'Pending' },
    });
    expect(pending.statusCode).toBe(201);
    expect(pending.json().data).toMatchObject({
      status: 'Pending',
      in_env_allowlist: false,
      send_ready: false,
    });

    prismaMock.whatsapp_templates.deleteMany.mockResolvedValue({ count: 1 });
    const deleted = await app.inject({ method: 'DELETE', url: '/templates/local/8' });
    expect(deleted.statusCode).toBe(200);
    expect(prismaMock.whatsapp_templates.deleteMany).toHaveBeenCalledWith({
      where: { id: 8, source: 'local' },
    });

    prismaMock.whatsapp_templates.deleteMany.mockResolvedValue({ count: 0 });
    const missing = await app.inject({ method: 'DELETE', url: '/templates/local/99' });
    expect(missing.statusCode).toBe(404);
    await app.close();
  });

  it('maps order statuses to approved templates only and persists mappings', async () => {
    prismaMock.whatsapp_templates.findMany.mockResolvedValue([{ id: 2, status: 'Approved' }]);
    prismaMock.whatsapp_status_template_map.upsert.mockResolvedValue({});
    const app = await makeApp();
    const saved = await app.inject({
      method: 'PUT',
      url: '/templates/status-mappings',
      payload: { mappings: [{ status_key: 'shipped', template_id: 2 }] },
    });
    expect(saved.statusCode).toBe(200);
    expect(saved.json().data).toEqual({ updated: 1 });
    expect(prismaMock.whatsapp_status_template_map.upsert).toHaveBeenCalledWith({
      where: { status_key: 'shipped' },
      update: { template_id: 2 },
      create: { status_key: 'shipped', template_id: 2 },
    });

    prismaMock.whatsapp_templates.findMany.mockResolvedValue([{ id: 2, status: 'Pending' }]);
    const notApproved = await app.inject({
      method: 'PUT',
      url: '/templates/status-mappings',
      payload: { mappings: [{ status_key: 'shipped', template_id: 2 }] },
    });
    expect(notApproved.statusCode).toBe(400);

    prismaMock.whatsapp_templates.findMany.mockResolvedValue([]);
    const unknown = await app.inject({
      method: 'PUT',
      url: '/templates/status-mappings',
      payload: { mappings: [{ status_key: 'delivered', template_id: 99 }] },
    });
    expect(unknown.statusCode).toBe(400);

    const duplicate = await app.inject({
      method: 'PUT',
      url: '/templates/status-mappings',
      payload: {
        mappings: [
          { status_key: 'shipped', template_id: 2 },
          { status_key: 'shipped', template_id: 2 },
        ],
      },
    });
    expect(duplicate.statusCode).toBe(400);
    await app.close();
  });

  it('blocks template test-send without queuing when live send is disabled', async () => {
    process.env.WHATSAPP_APPROVED_TEMPLATES = 'order_update:ar_EG';
    const app = await makeApp();
    const response = await app.inject({
      method: 'POST',
      url: '/templates/test-send',
      payload: { thread_id: 3, name: 'order_update', language: 'ar_EG' },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().data).toMatchObject({
      queued: false,
      live_send_enabled: false,
      reason: 'LIVE_SEND_DISABLED',
    });
    expect(prismaMock.whatsapp_messages.create).not.toHaveBeenCalled();
    expect(prismaMock.whatsapp_threads.findUnique).not.toHaveBeenCalled();
    expect(prismaMock.audit_logs.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        action: 'whatsapp.template.test_send_blocked',
        details: { thread_id: 3, template: 'order_update', reason: 'LIVE_SEND_DISABLED' },
      }),
    }));
    await app.close();
  });

  it('queues an approved template test-send when live send is enabled and never calls Meta directly', async () => {
    process.env.WHATSAPP_LIVE_SEND_ENABLED = 'true';
    process.env.WHATSAPP_APPROVED_TEMPLATES = 'order_update:ar_EG';
    const fetchStub = vi.fn();
    vi.stubGlobal('fetch', fetchStub);
    prismaMock.whatsapp_threads.findUnique.mockResolvedValue({
      id: 3,
      phone: '+201012345678',
      customer_id: 7,
    });
    prismaMock.whatsapp_messages.findUnique.mockResolvedValue(null);
    prismaMock.whatsapp_messages.create.mockResolvedValue({
      id: 55,
      thread_id: 3,
      status: 'queued',
      message_type: 'template',
    });
    const app = await makeApp();
    const response = await app.inject({
      method: 'POST',
      url: '/templates/test-send',
      payload: {
        thread_id: 3,
        name: 'order_update',
        language: 'ar_EG',
        idempotency_key: 'test-key-0001',
      },
    });
    expect(response.statusCode).toBe(201);
    expect(response.json().data).toMatchObject({
      queued: true,
      live_send_enabled: true,
      message_id: 55,
      status: 'queued',
    });
    expect(prismaMock.whatsapp_messages.create).toHaveBeenCalledWith({
      data: {
        thread_id: 3,
        customer_id: 7,
        phone: '+201012345678',
        message: 'قالب WhatsApp: order_update',
        message_type: 'template',
        sender: 'agent',
        direction: 'outbound',
        status: 'queued',
        idempotency_key: 'test-key-0001',
        metadata: {
          kind: 'template_test',
          template: { name: 'order_update', language: 'ar_EG', components: [] },
        },
      },
    });
    expect(fetchStub).not.toHaveBeenCalled();

    const unapproved = await app.inject({
      method: 'POST',
      url: '/templates/test-send',
      payload: { thread_id: 3, name: 'not_approved', language: 'ar_EG' },
    });
    expect(unapproved.statusCode).toBe(400);
    await app.close();
  });

  it('fails closed on Meta template sync when not configured and upserts normalized rows when mocked offline', async () => {
    const app = await makeApp();
    const unconfigured = await app.inject({ method: 'POST', url: '/templates/sync', payload: {} });
    expect(unconfigured.statusCode).toBe(409);
    expect(unconfigured.json().error.code).toBe('META_NOT_CONFIGURED');

    process.env.WHATSAPP_META_ACCESS_TOKEN = 'secret-token';
    process.env.WHATSAPP_META_WABA_ID = 'waba-123';
    const fetchStub = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        data: [
          { name: 'order_update', language: 'ar_EG', status: 'APPROVED', category: 'UTILITY' },
          { name: 'Bad Name', language: 'ar_EG', status: 'APPROVED', category: 'UTILITY' },
          { name: 'promo', language: 'ar_EG', status: 'PENDING', category: 'MARKETING', components: [] },
        ],
      }),
    }));
    vi.stubGlobal('fetch', fetchStub);
    prismaMock.whatsapp_templates.upsert.mockResolvedValue({});
    const synced = await app.inject({ method: 'POST', url: '/templates/sync', payload: {} });
    expect(synced.statusCode).toBe(200);
    expect(synced.json().data).toEqual({ synced: 2, schema_ready: true });
    expect(fetchStub).toHaveBeenCalledWith(
      expect.stringContaining('/waba-123/message_templates'),
      expect.objectContaining({ method: 'GET' }),
    );
    expect(prismaMock.whatsapp_templates.upsert).toHaveBeenCalledTimes(2);
    expect(prismaMock.whatsapp_templates.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { name_language: { name: 'order_update', language: 'ar_EG' } },
      update: expect.objectContaining({ status: 'Approved', source: 'meta' }),
      create: expect.objectContaining({ status: 'Approved', source: 'meta' }),
    }));
    const audit = prismaMock.audit_logs.create.mock.calls.at(-1)?.[0].data;
    expect(audit.action).toBe('whatsapp.templates.synced');
    expect(audit.details).toEqual({ synced: 2 });
    await app.close();
  });

  it('reports health using presence-only env, honest worker status, counts, and minimized errors', async () => {
    process.env.WHATSAPP_META_APP_SECRET = 'secret-app-secret';
    process.env.WHATSAPP_META_VERIFY_TOKEN = 'secret-verify-token';
    process.env.WHATSAPP_META_ACCESS_TOKEN = 'secret-access-token';
    process.env.WHATSAPP_LIVE_SEND_ENABLED = 'false';
    prismaMock.whatsapp_events.findFirst.mockResolvedValue({
      created_at: new Date('2026-01-02T10:00:00.000Z'),
      event_type: 'message',
      status: 'processed',
    });
    prismaMock.whatsapp_worker_heartbeats.findUnique.mockResolvedValue(null);
    prismaMock.whatsapp_events.groupBy.mockResolvedValue([
      { status: 'pending', _count: { _all: 2 } },
      { status: 'dead', _count: { _all: 1 } },
    ]);
    prismaMock.whatsapp_messages.groupBy.mockResolvedValue([
      { status: 'queued', _count: { _all: 3 } },
      { status: 'failed', _count: { _all: 1 } },
    ]);
    prismaMock.whatsapp_events.findMany.mockResolvedValue([
      {
        id: 100n,
        event_type: 'message',
        direction: 'in',
        status: 'dead',
        attempts: 8,
        error: 'boom',
        created_at: new Date('2026-01-02T09:00:00.000Z'),
        processed_at: null,
        thread_id: 3,
      },
    ]);
    prismaMock.whatsapp_messages.findMany.mockResolvedValue([
      {
        id: 9,
        thread_id: 3,
        message_type: 'text',
        status: 'failed',
        attempts: 2,
        error_code: '429',
        error_message: 'rate limited',
        failed_at: new Date('2026-01-02T09:30:00.000Z'),
        created_at: new Date('2026-01-02T09:00:00.000Z'),
        phone: '+201012345678',
      },
    ]);
    const app = await makeApp();
    const response = await app.inject({ method: 'GET', url: '/health' });
    expect(response.statusCode).toBe(200);
    const data = response.json().data;
    expect(data.env).toEqual([
      { key: 'WHATSAPP_META_APP_SECRET', status: 'configured' },
      { key: 'WHATSAPP_META_VERIFY_TOKEN', status: 'configured' },
      { key: 'WHATSAPP_META_ACCESS_TOKEN', status: 'configured' },
      { key: 'WHATSAPP_META_WABA_ID', status: 'missing' },
      { key: 'WHATSAPP_META_PHONE_NUMBER_ID', status: 'missing' },
      { key: 'WHATSAPP_LIVE_SEND_ENABLED', status: 'configured' },
    ]);
    expect(response.body).not.toContain('secret-app-secret');
    expect(response.body).not.toContain('secret-verify-token');
    expect(response.body).not.toContain('secret-access-token');
    expect(response.body).not.toContain('201012345678');
    expect(data.flags).toEqual({ live_send_enabled: false, meta_enabled: false });
    expect(data.webhook).toMatchObject({
      configured: true,
      last_post_at: '2026-01-02T10:00:00.000Z',
      last_event: { event_type: 'message', status: 'processed' },
    });
    expect(data.worker).toMatchObject({ name: 'bagaza-worker', status: 'not_tracked', source: 'none' });
    expect(data.events).toMatchObject({
      available: true,
      pending: 2,
      processing: 0,
      processed: 0,
      retry: 0,
      dead: 1,
    });
    expect(data.outbound).toMatchObject({ available: true, queued: 3, failed: 1 });
    expect(data.errors.dead_events[0]).toMatchObject({ id: '100', event_type: 'message', attempts: 8 });
    expect(data.errors.failed_messages[0]).toMatchObject({
      id: 9,
      error_code: '429',
      phone_last4: '5678',
    });

    prismaMock.whatsapp_worker_heartbeats.findUnique.mockResolvedValue({
      last_seen_at: new Date(),
      last_inbox_count: 1,
      last_outbox_count: 2,
      failed_cycles: 0,
      live_send_enabled: false,
    });
    const alive = await app.inject({ method: 'GET', url: '/health' });
    expect(alive.json().data.worker).toMatchObject({ status: 'alive', source: 'heartbeat' });

    prismaMock.whatsapp_worker_heartbeats.findUnique.mockResolvedValue({
      last_seen_at: new Date('2025-01-01T00:00:00.000Z'),
      last_inbox_count: 0,
      last_outbox_count: 0,
      failed_cycles: 2,
      live_send_enabled: false,
    });
    const stale = await app.inject({ method: 'GET', url: '/health' });
    expect(stale.json().data.worker).toMatchObject({ status: 'stale', failed_cycles: 2 });
    await app.close();
  });

  it('reprocesses only dead events and failed outbound messages back to the queue', async () => {
    prismaMock.whatsapp_events.findUnique.mockResolvedValue({ id: 100n, status: 'dead', attempts: 8 });
    prismaMock.whatsapp_events.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.whatsapp_messages.findUnique.mockResolvedValue({
      id: 9,
      status: 'failed',
      direction: 'outbound',
      error_code: '429',
    });
    prismaMock.whatsapp_messages.updateMany.mockResolvedValue({ count: 1 });
    const app = await makeApp();
    const event = await app.inject({ method: 'POST', url: '/events/100/reprocess', payload: {} });
    expect(event.statusCode).toBe(200);
    expect(event.json().data).toEqual({ id: '100', status: 'pending' });
    expect(prismaMock.whatsapp_events.updateMany).toHaveBeenCalledWith({
      where: { id: 100n, status: 'dead' },
      data: {
        status: 'pending',
        attempts: 0,
        next_attempt_at: expect.any(Date),
        locked_at: null,
        lock_token: null,
        processed_at: null,
        error: null,
      },
    });

    const message = await app.inject({ method: 'POST', url: '/messages/9/reprocess', payload: {} });
    expect(message.statusCode).toBe(200);
    expect(message.json().data).toEqual({ id: 9, status: 'queued' });
    expect(prismaMock.whatsapp_messages.updateMany).toHaveBeenCalledWith({
      where: { id: 9, status: 'failed', direction: 'outbound' },
      data: {
        status: 'queued',
        next_attempt_at: expect.any(Date),
        locked_at: null,
        lock_token: null,
        failed_at: null,
        error_code: null,
        error_message: null,
      },
    });
    expect(
      prismaMock.whatsapp_messages.updateMany.mock.calls.at(-1)?.[0].data,
    ).not.toHaveProperty('attempts');
    expect(prismaMock.whatsapp_messages.create).not.toHaveBeenCalled();

    prismaMock.whatsapp_events.findUnique.mockResolvedValue({ id: 101n, status: 'pending', attempts: 0 });
    const notDead = await app.inject({ method: 'POST', url: '/events/101/reprocess', payload: {} });
    expect(notDead.statusCode).toBe(409);

    prismaMock.whatsapp_messages.findUnique.mockResolvedValue({
      id: 10,
      status: 'delivered',
      direction: 'outbound',
      error_code: null,
    });
    const notFailed = await app.inject({ method: 'POST', url: '/messages/10/reprocess', payload: {} });
    expect(notFailed.statusCode).toBe(409);

    prismaMock.whatsapp_messages.findUnique.mockResolvedValue({
      id: 11,
      status: 'failed',
      direction: 'inbound',
      error_code: 'x',
    });
    const inbound = await app.inject({ method: 'POST', url: '/messages/11/reprocess', payload: {} });
    expect(inbound.statusCode).toBe(409);
    await app.close();
  });

  it('reads and updates automation settings with defaults and validation', async () => {
    prismaMock.whatsapp_automation_settings.findFirst.mockResolvedValue(null);
    prismaMock.whatsapp_keyword_triggers.findMany.mockResolvedValue([]);
    const app = await makeApp();
    const initial = await app.inject({ method: 'GET', url: '/automation' });
    expect(initial.statusCode).toBe(200);
    expect(initial.json().data.settings).toMatchObject({
      welcome_enabled: false,
      out_of_hours_enabled: false,
      timezone: 'Africa/Cairo',
      order_status_notifications_enabled: true,
    });
    expect(initial.json().data.settings.business_hours).toHaveLength(7);
    expect(initial.json().data.keyword_triggers).toEqual([]);

    const welcomeWithoutText = await app.inject({
      method: 'PUT',
      url: '/automation/settings',
      payload: { welcome_enabled: true },
    });
    expect(welcomeWithoutText.statusCode).toBe(400);

    const badHours = await app.inject({
      method: 'PUT',
      url: '/automation/settings',
      payload: {
        business_hours: [{ day: 0, enabled: true, open: '22:00', close: '10:00' }],
      },
    });
    expect(badHours.statusCode).toBe(400);

    const badTimezone = await app.inject({
      method: 'PUT',
      url: '/automation/settings',
      payload: { timezone: 'Invalid/Zone' },
    });
    expect(badTimezone.statusCode).toBe(400);

    prismaMock.whatsapp_automation_settings.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
      id: 1,
      ...data,
    }));
    const saved = await app.inject({
      method: 'PUT',
      url: '/automation/settings',
      payload: {
        welcome_enabled: true,
        welcome_message: 'أهلًا بكم في بجازة',
        out_of_hours_enabled: true,
        out_of_hours_message: 'نعتذر، خارج ساعات العمل',
        timezone: 'Africa/Cairo',
        order_status_notifications_enabled: false,
        business_hours: [{ day: 1, enabled: true, open: '09:00', close: '17:00' }],
      },
    });
    expect(saved.statusCode).toBe(200);
    expect(saved.json().data).toMatchObject({
      welcome_enabled: true,
      welcome_message: 'أهلًا بكم في بجازة',
      out_of_hours_enabled: true,
      out_of_hours_message: 'نعتذر، خارج ساعات العمل',
      order_status_notifications_enabled: false,
      timezone: 'Africa/Cairo',
    });
    expect(saved.json().data.business_hours).toHaveLength(7);
    expect(saved.json().data.business_hours[1]).toEqual({
      day: 1,
      enabled: true,
      open: '09:00',
      close: '17:00',
    });
    expect(prismaMock.audit_logs.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        action: 'whatsapp.automation.settings_updated',
        entity_id: '1',
      }),
    }));
    await app.close();
  });

  it('creates, updates, toggles, and deletes keyword triggers with validation', async () => {
    const row = {
      id: 1,
      keyword: 'شحن',
      match_type: 'contains',
      reply_type: 'text',
      reply_text: 'الشحن 50 جنيه',
      template_name: null,
      template_language: null,
      is_active: true,
      priority: 5,
    };
    prismaMock.whatsapp_keyword_triggers.create.mockResolvedValue(row);
    const app = await makeApp();
    const created = await app.inject({
      method: 'POST',
      url: '/automation/keyword-triggers',
      payload: {
        keyword: 'شحن',
        match_type: 'contains',
        reply_type: 'text',
        reply_text: 'الشحن 50 جنيه',
        priority: 5,
      },
    });
    expect(created.statusCode).toBe(201);
    expect(created.json().data).toMatchObject({ id: 1, keyword: 'شحن' });
    expect(prismaMock.whatsapp_keyword_triggers.create).toHaveBeenCalledWith({
      data: {
        keyword: 'شحن',
        match_type: 'contains',
        reply_type: 'text',
        reply_text: 'الشحن 50 جنيه',
        template_name: null,
        template_language: null,
        is_active: true,
        priority: 5,
      },
    });
    expect(prismaMock.audit_logs.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ action: 'whatsapp.keyword_trigger.created' }),
    }));

    const missingReplyText = await app.inject({
      method: 'POST',
      url: '/automation/keyword-triggers',
      payload: { keyword: 'سعر', reply_type: 'text' },
    });
    expect(missingReplyText.statusCode).toBe(400);

    const missingTemplate = await app.inject({
      method: 'POST',
      url: '/automation/keyword-triggers',
      payload: { keyword: 'أوردر', reply_type: 'template', template_name: 'order_status' },
    });
    expect(missingTemplate.statusCode).toBe(400);

    prismaMock.whatsapp_keyword_triggers.findUnique.mockResolvedValue(row);
    prismaMock.whatsapp_keyword_triggers.update.mockResolvedValue({ ...row, is_active: false });
    const toggled = await app.inject({
      method: 'PATCH',
      url: '/automation/keyword-triggers/1',
      payload: { is_active: false },
    });
    expect(toggled.statusCode).toBe(200);
    expect(toggled.json().data).toMatchObject({ id: 1, is_active: false });
    expect(prismaMock.audit_logs.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ action: 'whatsapp.keyword_trigger.updated' }),
    }));

    prismaMock.whatsapp_keyword_triggers.delete.mockResolvedValue(row);
    const deleted = await app.inject({ method: 'DELETE', url: '/automation/keyword-triggers/1' });
    expect(deleted.statusCode).toBe(200);
    expect(deleted.json().data).toEqual({ id: 1, deleted: true });

    prismaMock.whatsapp_keyword_triggers.findUnique.mockResolvedValue(null);
    const missing = await app.inject({
      method: 'PATCH',
      url: '/automation/keyword-triggers/999',
      payload: { is_active: true },
    });
    expect(missing.statusCode).toBe(404);
    await app.close();
  });
});
