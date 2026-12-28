import Fastify from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  conversationFindMany: vi.fn(),
  conversationUpsert: vi.fn(),
  whatsappFindFirst: vi.fn(),
  whatsappUpdate: vi.fn(),
  whatsappCreate: vi.fn(),
  auditCount: vi.fn(),
  auditFindFirst: vi.fn(),
  auditFindMany: vi.fn(),
  auditCreate: vi.fn(),
}));

vi.mock('../src/core/database/index.js', () => ({
  prisma: {
    conversation_settings: {
      findMany: db.conversationFindMany,
      upsert: db.conversationUpsert,
    },
    whatsapp_settings: {
      findFirst: db.whatsappFindFirst,
      update: db.whatsappUpdate,
      create: db.whatsappCreate,
    },
    audit_logs: {
      count: db.auditCount,
      findFirst: db.auditFindFirst,
      findMany: db.auditFindMany,
      create: db.auditCreate,
    },
  },
}));

import { registerSettingsRoutes } from '../src/domains/settings/routes/settings.routes.js';

async function buildApp() {
  const app = Fastify();
  app.addHook('preHandler', async (request) => {
    (request as unknown as { auth: unknown }).auth = {
      userId: 1n,
      sessionId: 1n,
      roles: ['admin'],
      permissions: ['settings.read', 'settings.manage'],
    };
  });
  await app.register(registerSettingsRoutes);
  return app;
}

const setting = {
  key: 'welcome_message',
  value: 'أهلًا بيك',
  updated_at: new Date('2026-12-11T10:00:00Z'),
};

describe('settings and audit routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.conversationFindMany.mockResolvedValue([setting]);
    db.conversationUpsert.mockResolvedValue(setting);
    db.whatsappFindFirst.mockResolvedValue({
      id: 1,
      group_name: 'Bagaza',
      retry_days: 7,
      auto_send_whatsapp_enabled: false,
      session_status: 'connected',
    });
    db.whatsappUpdate.mockImplementation(async ({ data }: { data: object }) => ({ id: 1, ...data }));
    db.whatsappCreate.mockImplementation(async ({ data }: { data: object }) => ({ id: 2, ...data }));
    db.auditCount.mockResolvedValue(4);
    db.auditFindFirst.mockResolvedValue({
      created_at: new Date('2026-12-11T11:00:00Z'),
      action: 'user.create',
    });
    db.auditFindMany.mockResolvedValue([
      {
        id: 1,
        actor_id: '1',
        actor_role: 'admin',
        action: 'user.create',
        entity_type: 'auth_user',
        entity_id: '2',
        details: { username: 'agent' },
        created_at: new Date('2026-12-11T11:00:00Z'),
      },
    ]);
    db.auditCreate.mockResolvedValue({ id: 1 });
  });

  it('returns the settings overview', async () => {
    const app = await buildApp();
    const response = await app.inject({ method: 'GET', url: '/overview' });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.success).toBe(true);
    expect(body.data.conversation).toHaveLength(1);
    expect(body.data.whatsapp.group_name).toBe('Bagaza');
    expect(body.data.audit.total).toBe(4);
    await app.close();
  });

  it('lists audit logs with filters and pagination', async () => {
    const app = await buildApp();
    const response = await app.inject({
      method: 'GET',
      url: '/audit-logs?page=2&limit=10&action=user&entity_type=auth_user&from=2026-12-01&to=2026-12-11',
    });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.data.items).toHaveLength(1);
    expect(body.data.page).toBe(2);
    expect(body.data.limit).toBe(10);
    expect(db.auditFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        skip: 10,
        take: 10,
        where: expect.objectContaining({
          action: { contains: 'user' },
          entity_type: { contains: 'auth_user' },
        }),
      }),
    );
    await app.close();
  });

  it('rejects an inverted audit date range', async () => {
    const app = await buildApp();
    const response = await app.inject({
      method: 'GET',
      url: '/audit-logs?from=2026-12-11&to=2026-12-01',
    });
    expect(response.statusCode).toBe(400);
    await app.close();
  });

  it('updates WhatsApp settings and records an audit entry', async () => {
    const app = await buildApp();
    const response = await app.inject({
      method: 'PUT',
      url: '/whatsapp',
      payload: { group_name: 'Bagaza Main', retry_days: 3, auto_send_whatsapp_enabled: true },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().data.group_name).toBe('Bagaza Main');
    expect(db.whatsappUpdate).toHaveBeenCalled();
    expect(db.auditCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'settings.whatsapp.update',
          entity_type: 'whatsapp_setting',
        }),
      }),
    );
    await app.close();
  });

  it('creates WhatsApp settings when no row exists', async () => {
    db.whatsappFindFirst.mockResolvedValue(null);
    const app = await buildApp();
    const response = await app.inject({
      method: 'PUT',
      url: '/whatsapp',
      payload: { group_name: null, retry_days: 7, auto_send_whatsapp_enabled: false },
    });
    expect(response.statusCode).toBe(200);
    expect(db.whatsappCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ group_name: 'Bagaza', retry_days: 7 }),
      }),
    );
    await app.close();
  });

  it('updates a conversation setting and audits it', async () => {
    const app = await buildApp();
    const response = await app.inject({
      method: 'PUT',
      url: '/conversation/welcome_message',
      payload: { value: 'أهلًا بيك في بجازة' },
    });
    expect(response.statusCode).toBe(200);
    expect(db.conversationUpsert).toHaveBeenCalledWith(
      expect.objectContaining({ where: { key: 'welcome_message' } }),
    );
    expect(db.auditCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: 'settings.conversation.update',
          entity_id: 'welcome_message',
        }),
      }),
    );
    await app.close();
  });
});
