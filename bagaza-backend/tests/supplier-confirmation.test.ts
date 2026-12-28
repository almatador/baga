import { beforeEach, describe, expect, it, vi } from 'vitest';

const { prismaMock, txMock, transactionMock } = vi.hoisted(() => {
  const txMock = {
    supplier_confirmations: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      updateMany: vi.fn(),
    },
    orders: {
      findUnique: vi.fn(),
      updateMany: vi.fn(),
    },
    order_status_history: { create: vi.fn() },
    whatsapp_messages: { create: vi.fn() },
    admin_notifications: { create: vi.fn() },
  };

  return {
    txMock,
    prismaMock: {
      supplier_confirmations: { findUnique: vi.fn() },
      orders: { findUnique: vi.fn() },
    },
    transactionMock: vi.fn(async (fn: (tx: typeof txMock) => unknown) => fn(txMock)),
  };
});

vi.mock('../src/core/database/index.js', () => ({
  prisma: prismaMock,
  transaction: transactionMock,
  TRANSACTION_OPTIONS: {},
}));

import {
  getOrder,
  getSupplierConfirmationByToken,
  getSupplierConfirmationLink,
  respondToSupplierConfirmationByToken,
  supplierConfirmationState,
} from '../src/domains/orders/services/orders.service.js';

const TOKEN = 'a'.repeat(32);
const NOW = new Date('2026-12-12T12:00:00.000Z');

function lookupRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 7,
    order_id: 42,
    requested_at: new Date('2026-12-11T12:00:00.000Z'),
    response: null,
    suppliers: { name: 'مورد القاهرة' },
    orders: {
      id: 42,
      order_number: 'BGZ-000042',
      status: 'awaiting_supplier',
      supplier_status: 'pending',
      order_items: [
        {
          quantity: 3,
          product_variants: {
            color: 'أسود',
            size: 'M',
            products: { name: 'حقيبة جلد', code: 'BGZ-P12' },
          },
        },
      ],
    },
    ...overrides,
  };
}

describe('supplier confirmation state', () => {
  it('is pending before the TTL and expired at the boundary', () => {
    const base = { response: null, order_status: 'awaiting_supplier' };
    expect(
      supplierConfirmationState(
        { ...base, requested_at: '2026-12-10T12:00:00.000Z' },
        NOW,
        49,
      ),
    ).toBe('pending');
    expect(
      supplierConfirmationState(
        { ...base, requested_at: '2026-12-10T12:00:00.000Z' },
        NOW,
        48,
      ),
    ).toBe('expired');
  });

  it('prioritises an answer, then a closed order status', () => {
    expect(
      supplierConfirmationState(
        { requested_at: '2026-01-01T00:00:00.000Z', response: 'available', order_status: 'confirmed' },
        NOW,
      ),
    ).toBe('answered');
    expect(
      supplierConfirmationState(
        { requested_at: NOW, response: null, order_status: 'confirmed' },
        NOW,
      ),
    ).toBe('closed');
  });
});

describe('public supplier confirmation lookup', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns only the order reference, supplier name and item variants', async () => {
    prismaMock.supplier_confirmations.findUnique.mockResolvedValue(lookupRow());

    const result = await getSupplierConfirmationByToken(TOKEN, NOW);

    expect(prismaMock.supplier_confirmations.findUnique).toHaveBeenCalledWith({
      where: { token: TOKEN },
      select: expect.objectContaining({ suppliers: expect.any(Object), orders: expect.any(Object) }),
    });
    expect(result).toEqual({
      orderNumber: 'BGZ-000042',
      supplierName: 'مورد القاهرة',
      requestedAt: new Date('2026-12-11T12:00:00.000Z'),
      items: [
        {
          productName: 'حقيبة جلد',
          productCode: 'BGZ-P12',
          color: 'أسود',
          size: 'M',
          quantity: 3,
        },
      ],
    });
    expect(JSON.stringify(result)).not.toMatch(/phone|address|customer|total_price/i);
  });

  it('rejects invalid, unknown, answered and expired tokens without touching a transaction', async () => {
    await expect(getSupplierConfirmationByToken('not-a-token', NOW)).rejects.toMatchObject({
      statusCode: 404,
    });

    prismaMock.supplier_confirmations.findUnique.mockResolvedValueOnce(null);
    await expect(getSupplierConfirmationByToken(TOKEN, NOW)).rejects.toMatchObject({
      statusCode: 404,
    });

    prismaMock.supplier_confirmations.findUnique.mockResolvedValueOnce(
      lookupRow({ response: 'available' }),
    );
    await expect(getSupplierConfirmationByToken(TOKEN, NOW)).rejects.toMatchObject({
      statusCode: 410,
      code: 'SUPPLIER_CONFIRMATION_ANSWERED',
    });

    prismaMock.supplier_confirmations.findUnique.mockResolvedValueOnce(
      lookupRow({ requested_at: new Date('2026-01-01T00:00:00.000Z') }),
    );
    await expect(getSupplierConfirmationByToken(TOKEN, NOW)).rejects.toMatchObject({
      statusCode: 410,
      code: 'SUPPLIER_CONFIRMATION_EXPIRED',
    });
  });
});

describe('public supplier confirmation response', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    txMock.supplier_confirmations.findUnique.mockResolvedValue(lookupRow());
    txMock.supplier_confirmations.updateMany.mockResolvedValue({ count: 1 });
    txMock.orders.updateMany.mockResolvedValue({ count: 1 });
    txMock.order_status_history.create.mockResolvedValue({});
  });

  it('claims the confirmation, moves the order to awaiting_admin and returns no PII', async () => {
    const result = await respondToSupplierConfirmationByToken(
      TOKEN,
      {
        response: 'available',
        confirmed_price: '250.5',
        confirmed_qty: 2,
        raw_reply: 'متوفر',
      },
      { type: 'system', id: null },
      NOW,
    );

    expect(txMock.supplier_confirmations.updateMany).toHaveBeenCalledWith({
      where: { id: 7, response: null },
      data: expect.objectContaining({
        response: 'available',
        confirmed_qty: 2,
        raw_reply: 'متوفر',
        confirmed_price: expect.anything(),
      }),
    });
    expect(txMock.orders.updateMany).toHaveBeenCalledWith({
      where: { id: 42, status: 'awaiting_supplier' },
      data: expect.objectContaining({
        status: 'awaiting_admin',
        supplier_status: 'available',
      }),
    });
    expect(result).toEqual({
      orderId: 42,
      orderNumber: 'BGZ-000042',
      status: 'awaiting_admin',
      supplierStatus: 'available',
      respondedAt: expect.any(Date),
    });
    expect(JSON.stringify(result)).not.toContain('مورد القاهرة');
    expect(JSON.stringify(result)).not.toContain('حقيبة');
  });

  it('rejects a second concurrent answer through the CAS claim', async () => {
    txMock.supplier_confirmations.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      respondToSupplierConfirmationByToken(TOKEN, { response: 'unavailable' }, { type: 'system' }, NOW),
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(txMock.orders.updateMany).not.toHaveBeenCalled();
  });

  it('rejects malformed input before opening a transaction', async () => {
    transactionMock.mockClear();

    await expect(
      respondToSupplierConfirmationByToken(
        TOKEN,
        { response: 'available', confirmed_price: 'NaN' },
        { type: 'system' },
      ),
    ).rejects.toMatchObject({ statusCode: 400 });
    await expect(
      respondToSupplierConfirmationByToken(
        TOKEN,
        { response: 'available', confirmed_qty: 0 },
        { type: 'system' },
      ),
    ).rejects.toMatchObject({ statusCode: 400 });
    await expect(
      respondToSupplierConfirmationByToken(
        TOKEN,
        { response: 'nonsense' as never },
        { type: 'system' },
      ),
    ).rejects.toMatchObject({ statusCode: 400 });

    expect(transactionMock).not.toHaveBeenCalled();
  });

  it('does not apply an answer to a closed or expired confirmation', async () => {
    txMock.supplier_confirmations.findUnique.mockResolvedValueOnce(
      lookupRow({ requested_at: new Date('2026-01-01T00:00:00.000Z') }),
    );
    await expect(
      respondToSupplierConfirmationByToken(TOKEN, { response: 'available' }, { type: 'system' }, NOW),
    ).rejects.toMatchObject({ code: 'SUPPLIER_CONFIRMATION_EXPIRED' });
    expect(txMock.supplier_confirmations.updateMany).not.toHaveBeenCalled();

    txMock.supplier_confirmations.findUnique.mockResolvedValueOnce(
      lookupRow({
        orders: {
          ...lookupRow().orders,
          status: 'confirmed',
        },
      }),
    );
    await expect(
      respondToSupplierConfirmationByToken(TOKEN, { response: 'available' }, { type: 'system' }, NOW),
    ).rejects.toMatchObject({ code: 'SUPPLIER_CONFIRMATION_CLOSED' });
  });
});

describe('order payload token isolation', () => {
  beforeEach(() => vi.clearAllMocks());

  it('never selects the supplier token in generic order payloads', async () => {
    prismaMock.orders.findUnique.mockResolvedValue({ id: 42 });

    await getOrder(42);

    const query = prismaMock.orders.findUnique.mock.calls[0]?.[0];
    expect(query.include.supplier_confirmations.select).toBeDefined();
    expect(query.include.supplier_confirmations.select).not.toHaveProperty('token');
  });

  it('returns a copyable token only through the dedicated link lookup', async () => {
    prismaMock.orders.findUnique.mockResolvedValue({
      id: 42,
      status: 'awaiting_supplier',
      supplier_confirmations: [
        {
          id: 7,
          token: TOKEN,
          requested_at: new Date('2026-12-11T12:00:00.000Z'),
          suppliers: { name: 'مورد القاهرة' },
        },
      ],
    });

    const result = await getSupplierConfirmationLink(42, NOW);

    expect(result).toEqual({
      token: TOKEN,
      supplierName: 'مورد القاهرة',
      requestedAt: new Date('2026-12-11T12:00:00.000Z'),
      expiresAt: new Date('2026-12-18T12:00:00.000Z'),
    });
  });

  it('rejects missing, expired and closed links before returning a token', async () => {
    prismaMock.orders.findUnique.mockResolvedValueOnce({
      id: 42,
      status: 'awaiting_supplier',
      supplier_confirmations: [],
    });
    await expect(getSupplierConfirmationLink(42, NOW)).rejects.toMatchObject({ statusCode: 404 });

    prismaMock.orders.findUnique.mockResolvedValueOnce({
      id: 42,
      status: 'awaiting_supplier',
      supplier_confirmations: [
        {
          id: 7,
          token: TOKEN,
          requested_at: new Date('2026-01-01T00:00:00.000Z'),
          suppliers: { name: 'مورد القاهرة' },
        },
      ],
    });
    await expect(getSupplierConfirmationLink(42, NOW)).rejects.toMatchObject({
      statusCode: 410,
      code: 'SUPPLIER_CONFIRMATION_EXPIRED',
    });

    prismaMock.orders.findUnique.mockResolvedValueOnce({
      id: 42,
      status: 'confirmed',
      supplier_confirmations: [
        {
          id: 7,
          token: TOKEN,
          requested_at: new Date('2026-12-11T12:00:00.000Z'),
          suppliers: { name: 'مورد القاهرة' },
        },
      ],
    });
    await expect(getSupplierConfirmationLink(42, NOW)).rejects.toMatchObject({
      statusCode: 410,
      code: 'SUPPLIER_CONFIRMATION_CLOSED',
    });
  });
});
