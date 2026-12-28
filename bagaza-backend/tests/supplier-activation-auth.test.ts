import Fastify from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  supplierFindUnique: vi.fn(),
  supplierUpdate: vi.fn(),
  auditCreate: vi.fn(),
}));

vi.mock('../src/core/database/index.js', () => ({
  prisma: {
    suppliers: { findUnique: db.supplierFindUnique, update: db.supplierUpdate },
    audit_logs: { create: db.auditCreate },
  },
}));

vi.mock('../src/domains/auth/services/auth.service.js', () => ({
  verifyAccessToken: vi.fn(async (token: string) => ({
    userId: 8n,
    sessionId: 9n,
    roles: [token === 'manager' ? 'admin' : 'viewer'],
    permissions: token === 'manager' ? ['suppliers.manage'] : ['suppliers.read'],
  })),
}));

import { registerSuppliersRoutes } from '../src/domains/stores/routes/stores.routes.js';
import { registerProtectedRoutes } from '../src/core/security/auth-guards.js';

describe('supplier status authorization', () => {
  beforeEach(() => vi.clearAllMocks());

  it('rejects read-only users before changing or auditing supplier status', async () => {
    const app = Fastify();
    await registerProtectedRoutes(app, '/suppliers', registerSuppliersRoutes);
    const response = await app.inject({
      method: 'PATCH',
      url: '/suppliers/1/status',
      headers: { authorization: 'Bearer viewer' },
      payload: { is_active: false },
    });
    expect(response.statusCode).toBe(403);
    expect(db.supplierFindUnique).not.toHaveBeenCalled();
    expect(db.supplierUpdate).not.toHaveBeenCalled();
    expect(db.auditCreate).not.toHaveBeenCalled();
    await app.close();
  });
});
