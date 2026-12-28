import Fastify from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  invoiceFindMany: vi.fn(),
  invoiceCount: vi.fn(),
  invoiceCreate: vi.fn(),
  invoiceFindUnique: vi.fn(),
  invoiceUpdate: vi.fn(),
  orderFindUnique: vi.fn(),
  auditCreate: vi.fn(),
}));

vi.mock('../src/core/database/index.js', () => ({
  prisma: {
    invoices: {
      findMany: db.invoiceFindMany,
      count: db.invoiceCount,
      create: db.invoiceCreate,
      findUnique: db.invoiceFindUnique,
      update: db.invoiceUpdate,
    },
    orders: { findUnique: db.orderFindUnique },
    audit_logs: { create: db.auditCreate },
    $transaction: vi.fn(async (arg: unknown) => {
      if (typeof arg === 'function') {
        return (arg as (tx: unknown) => unknown)({ orders: { findUnique: db.orderFindUnique }, invoices: { create: db.invoiceCreate } });
      }
      return Promise.all(arg as Promise<unknown>[]);
    }),
  },
}));

import { registerInvoicesRoutes } from '../src/domains/payments/routes/payments.routes.js';

async function buildApp() {
  const app = Fastify();
  app.addHook('preHandler', async (request) => {
    (request as unknown as { auth: unknown }).auth = {
      userId: 1n,
      roles: ['admin'],
      permissions: ['invoices.read', 'invoices.create', 'invoices.update'],
    };
  });
  await app.register(registerInvoicesRoutes);
  return app;
}

describe('invoice audit events', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.orderFindUnique.mockResolvedValue({ id: 7, total_price: '125.00' });
    db.invoiceCreate.mockResolvedValue({ id: 10, order_id: 7, invoice_number: 'INV-7', status: 'unpaid' });
    db.invoiceUpdate.mockResolvedValue({ id: 10, status: 'paid' });
    db.auditCreate.mockResolvedValue({ id: 1 });
  });

  it('audits invoice creation after the invoice is created', async () => {
    const app = await buildApp();
    const response = await app.inject({
      method: 'POST',
      url: '/',
      payload: { order_id: 7, invoice_number: 'INV-7' },
    });
    expect(response.statusCode).toBe(201);
    expect(db.auditCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ action: 'invoice.create', entity_type: 'invoice', entity_id: '10' }),
    }));
    await app.close();
  });

  it('audits invoice status updates', async () => {
    const app = await buildApp();
    const response = await app.inject({ method: 'PATCH', url: '/10', payload: { status: 'paid' } });
    expect(response.statusCode).toBe(200);
    expect(db.auditCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ action: 'invoice.update', entity_id: '10' }),
    }));
    await app.close();
  });
});
