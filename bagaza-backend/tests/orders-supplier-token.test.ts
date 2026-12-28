import Fastify from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { getOrderMock, getLinkMock } = vi.hoisted(() => ({
  getOrderMock: vi.fn(),
  getLinkMock: vi.fn(),
}));

vi.mock('../src/core/database/index.js', () => ({
  prisma: { audit_logs: { create: vi.fn() } },
}));

vi.mock('../src/domains/auth/services/auth.service.js', () => ({
  verifyAccessToken: vi.fn(async (token: string) => ({
    userId: 8n,
    sessionId: 9n,
    roles: [token === 'manager' ? 'admin' : 'viewer'],
    permissions:
      token === 'manager'
        ? ['orders.read', 'orders.supplier']
        : ['orders.read'],
  })),
}));

vi.mock('../src/domains/orders/services/orders.service.js', () => ({
  getOrder: getOrderMock,
  getSupplierConfirmationLink: getLinkMock,
  listOrders: vi.fn(),
  createOrder: vi.fn(),
  approveOrder: vi.fn(),
  cancelOrder: vi.fn(),
  assignAgent: vi.fn(),
  markPickedUp: vi.fn(),
  recordSupplierResponse: vi.fn(),
  requestSupplierConfirmation: vi.fn(),
  returnOrder: vi.fn(),
  listOrderReturns: vi.fn(),
  advanceStatus: vi.fn(),
}));

vi.mock('../src/domains/orders/services/intake.service.js', () => ({
  intakeMessage: vi.fn(),
}));

import { AppError } from '../src/core/errors/app-error.js';
import { errorHandler } from '../src/core/errors/error-handler.js';
import { registerOrdersRoutes } from '../src/domains/orders/routes/orders.routes.js';
import { registerProtectedRoutes } from '../src/core/security/auth-guards.js';

const TOKEN = 'a'.repeat(32);

function orderPayload() {
  return {
    id: 42,
    order_number: 'BGZ-000042',
    status: 'awaiting_supplier',
    supplier_status: 'pending',
    supplier_confirmations: [
      {
        id: 7,
        order_id: 42,
        supplier_id: '3',
        channel: 'whatsapp',
        response: null,
        requested_at: new Date('2026-12-11T12:00:00.000Z'),
      },
    ],
  };
}

async function buildApp() {
  const app = Fastify();
  app.setErrorHandler(errorHandler);
  await registerProtectedRoutes(app, '/orders', registerOrdersRoutes);
  return app;
}

describe('supplier confirmation link authorization', () => {
  afterEach(() => vi.clearAllMocks());

  it('keeps the actionable token out of the generic order response', async () => {
    getOrderMock.mockResolvedValue(orderPayload());
    const app = await buildApp();

    const response = await app.inject({
      method: 'GET',
      url: '/orders/42',
      headers: { authorization: 'Bearer viewer' },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().data.supplier_confirmations[0]).not.toHaveProperty('token');
    expect(response.body).not.toContain(TOKEN);
    await app.close();
  });

  it('rejects a read-only user on the dedicated link route', async () => {
    const app = await buildApp();

    const response = await app.inject({
      method: 'GET',
      url: '/orders/42/supplier-link',
      headers: { authorization: 'Bearer viewer' },
    });

    expect(response.statusCode).toBe(403);
    expect(getLinkMock).not.toHaveBeenCalled();
    await app.close();
  });

  it('returns the token only to users with orders.supplier', async () => {
    getLinkMock.mockResolvedValue({
      token: TOKEN,
      supplierName: 'مورد القاهرة',
      requestedAt: new Date('2026-12-11T12:00:00.000Z'),
      expiresAt: new Date('2026-12-18T12:00:00.000Z'),
    });
    const app = await buildApp();

    const response = await app.inject({
      method: 'GET',
      url: '/orders/42/supplier-link',
      headers: { authorization: 'Bearer manager' },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().data.token).toBe(TOKEN);
    expect(getLinkMock).toHaveBeenCalledWith(42);
    expect(response.body).not.toContain('phone');
    await app.close();
  });

  it('maps an expired or closed link to 410', async () => {
    getLinkMock.mockRejectedValue(
      new AppError(
        'This supplier confirmation link has expired.',
        410,
        'SUPPLIER_CONFIRMATION_EXPIRED',
      ),
    );
    const app = await buildApp();

    const response = await app.inject({
      method: 'GET',
      url: '/orders/42/supplier-link',
      headers: { authorization: 'Bearer manager' },
    });

    expect(response.statusCode).toBe(410);
    expect(response.json().error.code).toBe('SUPPLIER_CONFIRMATION_EXPIRED');
    await app.close();
  });
});
