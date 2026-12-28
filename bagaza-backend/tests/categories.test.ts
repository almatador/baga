import Fastify from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  findMany: vi.fn(),
  count: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  linkedProducts: vi.fn(),
  auditCreate: vi.fn(),
}));

vi.mock('../src/core/database/index.js', () => ({
  prisma: {
    categories: {
      findMany: db.findMany,
      count: db.count,
      create: db.create,
      update: db.update,
      delete: db.remove,
    },
    products: { count: db.linkedProducts },
    audit_logs: { create: db.auditCreate },
  },
}));

import { registerCategoriesRoutes } from '../src/domains/categories/routes/categories.routes.js';
import { errorHandler } from '../src/core/errors/error-handler.js';

async function buildApp() {
  const app = Fastify();
  app.setErrorHandler(errorHandler);
  app.addHook('preHandler', async (request) => {
    (request as unknown as { auth: unknown }).auth = {
      userId: 1n,
      sessionId: 1n,
      roles: ['admin'],
      permissions: ['categories.read', 'categories.create', 'categories.update', 'categories.delete'],
    };
  });
  await app.register(registerCategoriesRoutes);
  return app;
}

describe('category routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.auditCreate.mockResolvedValue({ id: 1 });
  });

  it('creates a category and writes an audit row', async () => {
    db.create.mockResolvedValue({ id: 4, name: 'أحذية' });
    const app = await buildApp();

    const response = await app.inject({
      method: 'POST',
      url: '/',
      payload: { name: '  أحذية  ' },
    });

    expect(response.statusCode).toBe(201);
    expect(db.create).toHaveBeenCalledWith({ data: { name: 'أحذية' } });
    expect(db.auditCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ action: 'category.create', entity_type: 'category' }),
      }),
    );
    await app.close();
  });

  it('refuses to delete a category that still has products', async () => {
    db.linkedProducts.mockResolvedValue(2);
    const app = await buildApp();

    const response = await app.inject({ method: 'DELETE', url: '/4' });

    expect(response.statusCode).toBe(409);
    expect(response.json().error.message).toContain('2 product');
    expect(db.remove).not.toHaveBeenCalled();
    await app.close();
  });

  it('deletes an unused category and writes an audit row', async () => {
    db.linkedProducts.mockResolvedValue(0);
    db.remove.mockResolvedValue({ id: 4, name: 'أحذية' });
    const app = await buildApp();

    const response = await app.inject({ method: 'DELETE', url: '/4' });

    expect(response.statusCode).toBe(200);
    expect(db.remove).toHaveBeenCalledWith({ where: { id: 4 } });
    expect(db.auditCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ action: 'category.delete', entity_id: '4' }),
      }),
    );
    await app.close();
  });
});
