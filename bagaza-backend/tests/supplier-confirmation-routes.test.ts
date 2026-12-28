import Fastify from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { lookupMock, respondMock, prismaMock } = vi.hoisted(() => ({
  lookupMock: vi.fn(),
  respondMock: vi.fn(),
  prismaMock: {
    audit_logs: { create: vi.fn() },
  },
}));

vi.mock('../src/domains/orders/services/orders.service.js', () => ({
  getSupplierConfirmationByToken: lookupMock,
  respondToSupplierConfirmationByToken: respondMock,
}));
vi.mock('../src/core/database/index.js', () => ({ prisma: prismaMock }));

import { errorHandler } from '../src/core/errors/error-handler.js';
import { AppError } from '../src/core/errors/app-error.js';
import { registerSupplierConfirmationRoutes } from '../src/domains/orders/routes/supplier-confirmation.routes.js';

const TOKEN = 'b'.repeat(32);

async function buildTestApp() {
  const app = Fastify();
  app.setErrorHandler(errorHandler);
  await app.register(registerSupplierConfirmationRoutes, { prefix: '/supplier-confirm' });
  return app;
}

describe('public supplier confirmation routes', () => {
  afterEach(() => {
    vi.clearAllMocks();
    prismaMock.audit_logs.create.mockReset();
  });

  it('looks up a token and returns private headers without exposing customer data', async () => {
    lookupMock.mockResolvedValue({
      orderNumber: 'BGZ-000042',
      supplierName: 'مورد القاهرة',
      requestedAt: new Date('2026-12-11T12:00:00.000Z'),
      items: [{ productName: 'حقيبة', productCode: 'P1', color: 'أسود', size: 'M', quantity: 2 }],
    });
    const app = await buildTestApp();

    const response = await app.inject({
      method: 'POST',
      url: '/supplier-confirm/api/lookup',
      payload: { token: TOKEN },
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['referrer-policy']).toBe('no-referrer');
    expect(response.headers['x-robots-tag']).toBe('noindex, nofollow');
    expect(lookupMock).toHaveBeenCalledWith(TOKEN);
    expect(response.json().data.orderNumber).toBe('BGZ-000042');
    expect(response.body).not.toMatch(/phone|address|customer/i);
    await app.close();
  });

  it('rejects malformed tokens before calling the service', async () => {
    const app = await buildTestApp();
    const response = await app.inject({
      method: 'POST',
      url: '/supplier-confirm/api/lookup',
      payload: { token: 'short' },
    });

    expect(response.statusCode).toBe(400);
    expect(lookupMock).not.toHaveBeenCalled();
    await app.close();
  });

  it('records the response with a system actor and audits only minimised details', async () => {
    respondMock.mockResolvedValue({
      orderId: 42,
      orderNumber: 'BGZ-000042',
      status: 'awaiting_admin',
      supplierStatus: 'price_changed',
      respondedAt: new Date('2026-12-12T12:00:00.000Z'),
    });
    const app = await buildTestApp();

    const response = await app.inject({
      method: 'POST',
      url: '/supplier-confirm/api/respond',
      payload: {
        token: TOKEN,
        response: 'price_changed',
        confirmed_price: '260.00',
        confirmed_qty: 2,
        raw_reply: 'السعر زاد',
      },
    });

    expect(response.statusCode).toBe(200);
    expect(respondMock).toHaveBeenCalledWith(
      TOKEN,
      {
        response: 'price_changed',
        confirmed_price: '260.00',
        confirmed_qty: 2,
        raw_reply: 'السعر زاد',
      },
      { type: 'system', id: null },
    );

    expect(prismaMock.audit_logs.create).toHaveBeenCalledOnce();
    const audit = prismaMock.audit_logs.create.mock.calls[0]?.[0].data;
    expect(audit.action).toBe('order.supplier_response.public');
    expect(audit.entity_id).toBe('42');
    expect(audit.details).toEqual({
      source: 'supplier_link',
      response: 'price_changed',
      confirmed_price: '260.00',
      confirmed_qty: 2,
    });
    expect(JSON.stringify(audit)).not.toContain(TOKEN);
    expect(JSON.stringify(audit)).not.toContain('السعر زاد');
    await app.close();
  });

  it('maps answered/expired tokens to 410 without leaking the token', async () => {
    respondMock.mockRejectedValue(
      new AppError('This supplier confirmation link has expired.', 410, 'SUPPLIER_CONFIRMATION_EXPIRED'),
    );
    const app = await buildTestApp();

    const response = await app.inject({
      method: 'POST',
      url: '/supplier-confirm/api/respond',
      payload: { token: TOKEN, response: 'available' },
    });

    expect(response.statusCode).toBe(410);
    expect(response.json().error.code).toBe('SUPPLIER_CONFIRMATION_EXPIRED');
    expect(response.body).not.toContain(TOKEN);
    await app.close();
  });
});
