import Fastify from 'fastify';
import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { prisma } = vi.hoisted(() => ({
  prisma: {
    $transaction: vi.fn(),
    products: {
      create: vi.fn(),
      count: vi.fn(),
      findUnique: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    product_images: {
      create: vi.fn(),
    },
    categories: {
      create: vi.fn(),
      findUnique: vi.fn(),
    },
    customers: {
      findUnique: vi.fn(),
    },
    orders: {
      create: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      aggregate: vi.fn(),
      groupBy: vi.fn(),
    },
    order_status_history: {
      create: vi.fn(),
    },
    admin_notifications: {
      create: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    whatsapp_conversations: {
      findUnique: vi.fn(),
      upsert: vi.fn(),
      deleteMany: vi.fn(),
    },
    order_returns: {
      create: vi.fn(),
      findMany: vi.fn(),
    },
    payment_intents: {
      create: vi.fn(),
      findUnique: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      findMany: vi.fn(),
      aggregate: vi.fn(),
      count: vi.fn(),
    },
    product_variants: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      aggregate: vi.fn(),
    },
    order_items: {
      create: vi.fn(),
    },
    stock_movements: {
      create: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
    },
    ledger_entries: {
      createMany: vi.fn(),
      aggregate: vi.fn(),
      groupBy: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
    },
    deliveries: {
      upsert: vi.fn(),
      update: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
    },
    supplier_orders: {
      create: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    suppliers: {
      findUnique: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    supplier_payments: {
      create: vi.fn(),
      findMany: vi.fn(),
    },
    supplier_debts: {
      findMany: vi.fn(),
    },
    supplier_products: {
      findUnique: vi.fn(),
      create: vi.fn(),
    },
    audit_logs: {
      create: vi.fn(),
    },
    conversation_state: {
      findUnique: vi.fn(),
    },
    distribution_jobs: {
      create: vi.fn(),
      updateMany: vi.fn(),
      findUnique: vi.fn(),
      findUniqueOrThrow: vi.fn(),
    },
    platform_targets: {
      findMany: vi.fn(),
      count: vi.fn(),
      create: vi.fn(),
    },
    whatsapp_messages: {
      findMany: vi.fn(),
      count: vi.fn(),
      create: vi.fn(),
    },
    whatsapp_groups: {
      findMany: vi.fn(),
      count: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    whatsapp_settings: {
      findFirst: vi.fn(),
    },
  },
}));

vi.mock('../src/core/database/index.js', () => ({
  prisma,
  transaction: (fn: (tx: unknown) => Promise<unknown>) => prisma.$transaction(fn),
}));

let errorHandler: (error: FastifyError | Error, request: FastifyRequest, reply: FastifyReply) => void;
let registerProductsRoutes: (app: FastifyInstance) => Promise<void>;
let registerCategoriesRoutes: (app: FastifyInstance) => Promise<void>;
let registerInventoryRoutes: (app: FastifyInstance) => Promise<void>;
let registerOrdersRoutes: (app: FastifyInstance) => Promise<void>;
let registerSuppliersRoutes: (app: FastifyInstance) => Promise<void>;
let registerConversationsRoutes: (app: FastifyInstance) => Promise<void>;
let registerDistributionRoutes: (app: FastifyInstance) => Promise<void>;
let registerWhatsappRoutes: (app: FastifyInstance) => Promise<void>;

beforeAll(async () => {
  ({ errorHandler } = await import('../src/core/errors/error-handler.js'));
  ({ registerProductsRoutes } = await import('../src/domains/products/routes/products.routes.js'));
  ({ registerCategoriesRoutes } = await import('../src/domains/categories/routes/categories.routes.js'));
  ({ registerInventoryRoutes } = await import('../src/domains/inventory/routes/inventory.routes.js'));
  ({ registerOrdersRoutes } = await import('../src/domains/orders/routes/orders.routes.js'));
  ({ registerSuppliersRoutes } = await import('../src/domains/stores/routes/stores.routes.js'));
  ({ registerConversationsRoutes } = await import('../src/domains/conversations/routes/conversations.routes.js'));
  ({ registerDistributionRoutes } = await import('../src/domains/marketing/routes/marketing.routes.js'));
  ({ registerWhatsappRoutes } = await import('../src/domains/whatsapp/routes/whatsapp.routes.js'));
});

async function buildTestApp() {
  const app = Fastify({ logger: false });
  app.setErrorHandler(errorHandler);
  await app.register(registerProductsRoutes, { prefix: '/products' });
  await app.register(registerCategoriesRoutes, { prefix: '/categories' });
  await app.register(registerInventoryRoutes, { prefix: '/inventory' });
  await app.register(registerOrdersRoutes, { prefix: '/orders' });
  await app.register(registerSuppliersRoutes, { prefix: '/suppliers' });
  await app.register(registerConversationsRoutes, { prefix: '/conversations' });
  await app.register(registerDistributionRoutes, { prefix: '/distribution' });
  await app.register(registerWhatsappRoutes, { prefix: '/whatsapp' });
  return app;
}

beforeEach(() => {
  vi.clearAllMocks();
  prisma.$transaction.mockImplementation(async (arg) => {
    if (typeof arg === 'function') return arg(prisma);
    return Promise.all(arg);
  });
  prisma.suppliers.updateMany.mockResolvedValue({ count: 1 });
});

describe('products and categories routes', () => {
  it('creates a valid product with images', async () => {
    const app = await buildTestApp();
    const created = {
      id: 1,
      name: 'Shirt',
      buy_price: '100.00',
      sell_price: '150.00',
      quantity: 5,
      product_images: [{ id: 1, url: 'https://example.test/image.jpg' }],
    };
    prisma.products.create.mockResolvedValue(created);

    const response = await app.inject({
      method: 'POST',
      url: '/products',
      payload: {
        name: 'Shirt',
        buy_price: 100,
        sell_price: 150,
        size: 'L',
        quantity: 5,
        images: [{ url: 'https://example.test/image.jpg' }],
      },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ success: true, data: { id: 1 } });
    expect(prisma.products.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          name: 'Shirt',
          quantity: 5,
          product_images: { create: [{ url: 'https://example.test/image.jpg' }] },
        }),
      }),
    );
    await app.close();
  });

  it('rejects invalid product input without leaking internals', async () => {
    const app = await buildTestApp();
    const response = await app.inject({
      method: 'POST',
      url: '/products',
      payload: { name: '', buy_price: -1, sell_price: -2, size: '' },
    });

    const body = response.json();
    expect(response.statusCode).toBe(400);
    expect(body.success).toBe(false);
    expect(JSON.stringify(body)).not.toContain('Prisma');
    expect(JSON.stringify(body)).not.toContain('stack');
    expect(prisma.products.create).not.toHaveBeenCalled();
    await app.close();
  });

  it('creates a category and returns 404 for a missing category', async () => {
    const app = await buildTestApp();
    prisma.categories.create.mockResolvedValue({ id: 1, name: 'Shoes' });
    prisma.categories.findUnique.mockResolvedValue(null);

    const createResponse = await app.inject({
      method: 'POST',
      url: '/categories',
      payload: { name: 'Shoes' },
    });
    const missingResponse = await app.inject({ method: 'GET', url: '/categories/999' });

    expect(createResponse.statusCode).toBe(201);
    expect(missingResponse.statusCode).toBe(404);
    expect(missingResponse.json()).toMatchObject({
      success: false,
      error: { code: 'NOT_FOUND', message: 'Category not found' },
    });
    await app.close();
  });
});

describe('orders and inventory routes', () => {
  it('rejects new prepaid orders under the approved COD-only release scope', async () => {
    const app = await buildTestApp();

    const response = await app.inject({
      method: 'POST',
      url: '/orders',
      payload: {
        customer: { phone: '01012345678' },
        payment_method: 'prepaid',
        items: [{ variant_id: 1, quantity: 1 }],
      },
    });

    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({
      success: false,
      error: { code: 'CONFLICT', message: 'Cash on delivery is the only collection method supported for new orders' },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
    await app.close();
  });

  it('creates an order through variants and mirrors the first item into legacy columns', async () => {
    const app = await buildTestApp();
    prisma.customers.findUnique.mockResolvedValue({ id: 1, phone: '+201012345678', address: null });
    prisma.product_variants.findUnique.mockResolvedValue({
      id: 7,
      product_id: 10,
      sell_price: '150.00',
      buy_price: '100.00',
      is_active: true,
      products: {
        id: 10,
        name: 'Bag',
        sell_price: '150.00',
        buy_price: '100.00',
        availability_mode: 'stock',
        supplier_id: null,
      },
    });
    prisma.orders.create.mockResolvedValue({ id: 99 });
    prisma.orders.update.mockResolvedValue({
      id: 99,
      order_number: 'BGZ-000099',
      status: 'awaiting_admin',
      total_price: '300.00',
      order_items: [],
    });

    const response = await app.inject({
      method: 'POST',
      url: '/orders',
      payload: {
        customer: { phone: '01012345678' },
        items: [{ variant_id: 7, quantity: 2 }],
      },
    });

    expect(response.statusCode).toBe(201);
    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function));
    expect(prisma.orders.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          customer_id: 1,
          product_id: 10,
          quantity: 2,
          status: 'awaiting_admin',
          order_items: {
            create: [
              expect.objectContaining({ variant_id: 7, quantity: 2, unit_price: expect.anything() }),
            ],
          },
        }),
      }),
    );
    await app.close();
  });

  it('rejects an order whose variant does not exist before anything is written', async () => {
    const app = await buildTestApp();
    prisma.customers.findUnique.mockResolvedValue({ id: 1, phone: '+201012345678', address: null });
    prisma.product_variants.findUnique.mockResolvedValue(null);

    const response = await app.inject({
      method: 'POST',
      url: '/orders',
      payload: {
        customer: { id: 1 },
        items: [{ variant_id: 404, quantity: 1 }],
      },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      success: false,
      error: { code: 'BAD_REQUEST', message: 'Variant 404 does not exist' },
    });
    expect(prisma.orders.create).not.toHaveBeenCalled();
    await app.close();
  });

  it('returns 409 when the requested status transition is not allowed', async () => {
    const app = await buildTestApp();
    prisma.orders.findUnique.mockResolvedValue({
      id: 51,
      status: 'delivered',
      order_items: [],
      deliveries: null,
    });

    const response = await app.inject({
      method: 'PATCH',
      url: '/orders/51',
      payload: { status: 'preparing' },
    });

    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ success: false, error: { code: 'INVALID_STATUS_TRANSITION' } });
    expect(prisma.orders.update).not.toHaveBeenCalled();
    await app.close();
  });

  it('returns 404 when updating a nonexistent order', async () => {
    const app = await buildTestApp();
    prisma.orders.findUnique.mockResolvedValue(null);

    const response = await app.inject({
      method: 'PATCH',
      url: '/orders/404',
      payload: { status: 'preparing' },
    });

    expect(response.statusCode).toBe(404);
    expect(prisma.orders.update).not.toHaveBeenCalled();
    await app.close();
  });

  it('uses guarded atomic inventory delta updates', async () => {
    const app = await buildTestApp();
    prisma.products.updateMany.mockResolvedValue({ count: 1 });
    prisma.products.findUniqueOrThrow.mockResolvedValue({ id: 10, name: 'Shirt', quantity: 2, updated_at: new Date() });

    const response = await app.inject({
      method: 'PATCH',
      url: '/inventory/10',
      payload: { delta: -2 },
    });

    expect(response.statusCode).toBe(200);
    expect(prisma.products.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 10, quantity: { gte: 2 } },
        data: expect.objectContaining({ quantity: { increment: -2 } }),
      }),
    );
    await app.close();
  });
});

describe('suppliers, conversations, and distribution routes', () => {
  it('rejects a new supplier order for an inactive supplier', async () => {
    const app = await buildTestApp();
    prisma.suppliers.findUnique.mockResolvedValue({ is_active: false });
    prisma.suppliers.updateMany.mockResolvedValue({ count: 0 });
    const response = await app.inject({
      method: 'POST', url: '/suppliers/orders',
      payload: { supplier_id: '1', reservation_id: 1, product_id: 1, quantity: 1, buy_price: 50 },
    });
    expect(response.statusCode).toBe(409);
    expect(response.json().error.message).toMatch(/Inactive suppliers/);
    expect(prisma.supplier_orders.create).not.toHaveBeenCalled();
    await app.close();
  });

  it('rejects a new product link for an inactive supplier', async () => {
    const app = await buildTestApp();
    prisma.suppliers.findUnique.mockResolvedValue({ id: 1n, is_active: false });
    prisma.products.findUnique.mockResolvedValue({ id: 2, supplier_id: null });
    const response = await app.inject({ method: 'POST', url: '/suppliers/1/products', payload: { product_id: 2 } });
    expect(response.statusCode).toBe(409);
    expect(response.json().error.message).toMatch(/Inactive suppliers/);
    await app.close();
  });

  it('accepts an active supplier for a new order and product link', async () => {
    const app = await buildTestApp();
    prisma.suppliers.findUnique.mockResolvedValue({ id: 1n, is_active: true });
    prisma.supplier_orders.create.mockResolvedValue({ id: 21, supplier_id: 1n });
    const order = await app.inject({
      method: 'POST', url: '/suppliers/orders',
      payload: { supplier_id: '1', reservation_id: 1, product_id: 1, quantity: 1, buy_price: 50 },
    });
    expect(order.statusCode).toBe(201);
    prisma.suppliers.findUnique.mockResolvedValue({ id: 1n, is_active: true });
    prisma.products.findUnique.mockResolvedValue({ id: 2, supplier_id: null });
    prisma.supplier_products.findUnique.mockResolvedValue(null);
    prisma.supplier_products.create.mockResolvedValue({ supplier_id: 1n, product_id: 2 });
    const link = await app.inject({ method: 'POST', url: '/suppliers/1/products', payload: { product_id: 2 } });
    expect(link.statusCode).toBe(201);
    await app.close();
  });

  it('allows operations on an existing open supplier order after supplier deactivation', async () => {
    const app = await buildTestApp();
    prisma.supplier_orders.findUnique.mockResolvedValue({
      id: 10, supplier_id: 1n, total_cost: 100, paid_amount: 40, remaining_amount: 60, status: 'confirmed',
    });
    prisma.supplier_orders.updateMany.mockResolvedValue({ count: 1 });
    prisma.supplier_payments.create.mockResolvedValue({ id: 11, amount: 20 });
    const response = await app.inject({
      method: 'POST', url: '/suppliers/payments',
      payload: { supplier_id: '1', supplier_order_id: 10, amount: 20, payment_method: 'cash' },
    });
    expect(response.statusCode).toBe(201);
    expect(prisma.supplier_orders.updateMany).toHaveBeenCalledOnce();
    await app.close();
  });

  it('keeps historical supplier payments and debts visible in supplier details', async () => {
    const app = await buildTestApp();
    const historical = {
      id: 1n, name: 'Historical', is_active: false,
      supplier_orders: [], supplier_payments: [{ id: 7 }], supplier_debts: [{ id: 8 }],
      supplier_products: [], confirmations: [],
    };
    prisma.suppliers.findUnique.mockResolvedValue(historical);
    const response = await app.inject({ method: 'GET', url: '/suppliers/1' });
    expect(response.statusCode).toBe(200);
    expect(response.json().data.supplier_payments).toHaveLength(1);
    expect(response.json().data.supplier_debts).toHaveLength(1);
    await app.close();
  });

  it('audits authorized supplier activation and deactivation', async () => {
    const app = await buildTestApp();
    prisma.suppliers.findUnique.mockResolvedValue({ id: 1n, is_active: true });
    prisma.suppliers.update.mockResolvedValue({ id: 1n, is_active: false });
    const response = await app.inject({ method: 'PATCH', url: '/suppliers/1/status', payload: { is_active: false } });
    expect(response.statusCode).toBe(200);
    expect(prisma.audit_logs.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ action: 'supplier.deactivate', entity_type: 'supplier', entity_id: '1' }),
    }));
    prisma.suppliers.findUnique.mockResolvedValue({ id: 1n, is_active: false });
    prisma.suppliers.update.mockResolvedValue({ id: 1n, is_active: true });
    const activated = await app.inject({ method: 'PATCH', url: '/suppliers/1/status', payload: { is_active: true } });
    expect(activated.statusCode).toBe(200);
    expect(prisma.audit_logs.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ action: 'supplier.activate', entity_type: 'supplier', entity_id: '1' }),
    }));
    await app.close();
  });

  it('does not authorize supplier status changes for read-only users', async () => {
    const { permissionForRoute } = await import('../src/core/security/permissions.js');
    expect(permissionForRoute('/suppliers', 'PATCH', '/1/status')).toBe('suppliers.manage');
    expect(['suppliers.read', 'supplier_payments.create']).not.toContain(
      permissionForRoute('/suppliers', 'PATCH', '/1/status'),
    );
  });

  it('rejects supplier orders where paid amount exceeds total cost', async () => {
    const app = await buildTestApp();

    const response = await app.inject({
      method: 'POST',
      url: '/suppliers/orders',
      payload: {
        supplier_id: '1',
        reservation_id: 1,
        product_id: 1,
        quantity: 2,
        buy_price: 50,
        paid_amount: 150,
      },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      success: false,
      error: { code: 'BAD_REQUEST', message: 'Paid amount cannot exceed total cost' },
    });
    expect(prisma.supplier_orders.create).not.toHaveBeenCalled();
    await app.close();
  });

  it('rejects supplier payments linked to another supplier order before creating payment', async () => {
    const app = await buildTestApp();
    prisma.supplier_orders.findUnique.mockResolvedValue({
      id: 10,
      supplier_id: 2n,
      total_cost: 100,
      paid_amount: 0,
    });

    const response = await app.inject({
      method: 'POST',
      url: '/suppliers/payments',
      payload: {
        supplier_id: '1',
        supplier_order_id: 10,
        amount: 20,
        payment_method: 'cash',
      },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      success: false,
      error: { code: 'BAD_REQUEST', message: 'Supplier payment does not match supplier order' },
    });
    expect(prisma.supplier_payments.create).not.toHaveBeenCalled();
    expect(prisma.supplier_orders.update).not.toHaveBeenCalled();
    await app.close();
  });

  it('rejects supplier payments that overpay an order before creating payment', async () => {
    const app = await buildTestApp();
    prisma.supplier_orders.findUnique.mockResolvedValue({
      id: 10,
      supplier_id: 1n,
      total_cost: 100,
      paid_amount: 90,
      remaining_amount: 10,
      status: 'confirmed',
    });

    const response = await app.inject({
      method: 'POST',
      url: '/suppliers/payments',
      payload: {
        supplier_id: '1',
        supplier_order_id: 10,
        amount: 20,
        payment_method: 'cash',
      },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      success: false,
      error: { code: 'BAD_REQUEST', message: 'Paid amount cannot exceed supplier order total' },
    });
    expect(prisma.supplier_payments.create).not.toHaveBeenCalled();
    expect(prisma.supplier_orders.update).not.toHaveBeenCalled();
    await app.close();
  });

  it('records supplier payment only after a guarded financial update succeeds', async () => {
    const app = await buildTestApp();
    prisma.supplier_orders.findUnique.mockResolvedValue({
      id: 10,
      supplier_id: 1n,
      total_cost: 100,
      paid_amount: 40,
      remaining_amount: 60,
      status: 'confirmed',
    });
    prisma.supplier_orders.updateMany.mockResolvedValue({ count: 1 });
    prisma.supplier_payments.create.mockResolvedValue({ id: 99, amount: 20 });

    const response = await app.inject({
      method: 'POST',
      url: '/suppliers/payments',
      payload: {
        supplier_id: '1',
        supplier_order_id: 10,
        amount: 20,
        payment_method: 'cash',
      },
    });

    expect(response.statusCode).toBe(201);
    expect(prisma.supplier_orders.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 10, supplier_id: 1n, remaining_amount: expect.objectContaining({ gte: expect.anything() }) }),
      }),
    );
    expect(prisma.supplier_payments.create).toHaveBeenCalledTimes(1);
    await app.close();
  });

  it('does not record supplier payment if the guarded financial update loses a race', async () => {
    const app = await buildTestApp();
    prisma.supplier_orders.findUnique.mockResolvedValue({
      id: 10,
      supplier_id: 1n,
      total_cost: 100,
      paid_amount: 40,
      remaining_amount: 60,
      status: 'confirmed',
    });
    prisma.supplier_orders.updateMany.mockResolvedValue({ count: 0 });

    const response = await app.inject({
      method: 'POST',
      url: '/suppliers/payments',
      payload: {
        supplier_id: '1',
        supplier_order_id: 10,
        amount: 20,
        payment_method: 'cash',
      },
    });

    expect(response.statusCode).toBe(400);
    expect(prisma.supplier_payments.create).not.toHaveBeenCalled();
    await app.close();
  });

  it('returns 404 for a missing conversation state', async () => {
    const app = await buildTestApp();
    prisma.conversation_state.findUnique.mockResolvedValue(null);

    const response = await app.inject({ method: 'GET', url: '/conversations/state/123' });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({
      success: false,
      error: { code: 'NOT_FOUND', message: 'Conversation state not found' },
    });
    await app.close();
  });

  it('rejects canceling a completed distribution job', async () => {
    const app = await buildTestApp();
    prisma.distribution_jobs.updateMany.mockResolvedValue({ count: 0 });
    prisma.distribution_jobs.findUnique.mockResolvedValue({ id: 1n, status: 'done' });

    const response = await app.inject({ method: 'PATCH', url: '/distribution/jobs/1/cancel' });

    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({
      success: false,
      error: { code: 'CONFLICT', message: 'Distribution job cannot be canceled in its current status' },
    });
    expect(prisma.distribution_jobs.findUniqueOrThrow).not.toHaveBeenCalled();
    await app.close();
  });

  it('returns an existing distribution job for the same idempotency key and same payload', async () => {
    const app = await buildTestApp();
    prisma.distribution_jobs.create.mockRejectedValue({ code: 'P2002', name: 'PrismaClientKnownRequestError' });
    prisma.distribution_jobs.findUnique.mockResolvedValue({
      id: 1n,
      idempotency_key: 'same-key',
      payload_hash: '43258cff783fe7036d8a43033f830adfc60ec037382473548ac742b888292777',
    });

    const response = await app.inject({
      method: 'POST',
      url: '/distribution/jobs',
      payload: {
        platform: 'wa_group',
        target_id: '1',
        payload_json: { b: 2, a: 1 },
        idempotency_key: 'same-key',
      },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ success: true, data: { id: '1' } });
    await app.close();
  });

  it('rejects reusing a distribution idempotency key with a different payload', async () => {
    const app = await buildTestApp();
    prisma.distribution_jobs.create.mockRejectedValue({ code: 'P2002', name: 'PrismaClientKnownRequestError' });
    prisma.distribution_jobs.findUnique.mockResolvedValue({
      id: 1n,
      idempotency_key: 'same-key',
      payload_hash: 'different',
    });

    const response = await app.inject({
      method: 'POST',
      url: '/distribution/jobs',
      payload: {
        platform: 'wa_group',
        target_id: '1',
        payload_json: { a: 1 },
        idempotency_key: 'same-key',
      },
    });

    expect(response.statusCode).toBe(409);
    await app.close();
  });

  it('does not let WhatsApp message clients force sent status', async () => {
    const app = await buildTestApp();

    const response = await app.inject({
      method: 'POST',
      url: '/whatsapp/messages',
      payload: {
        phone: '+201234567890',
        message: 'hello',
        sender: 'bot',
        status: 'sent',
      },
    });

    expect(response.statusCode).toBe(400);
    expect(prisma.whatsapp_messages.create).not.toHaveBeenCalled();
    await app.close();
  });
});
