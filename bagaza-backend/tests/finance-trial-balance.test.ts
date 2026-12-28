import Fastify from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  groupBy: vi.fn(),
}));

vi.mock('../src/core/database/index.js', () => ({
  prisma: {
    $transaction: vi.fn((ops: Array<Promise<unknown>>) => Promise.all(ops)),
    ledger_entries: { groupBy: db.groupBy },
  },
}));

import { registerFinanceRoutes } from '../src/domains/finance/routes/finance.routes.js';

async function buildApp() {
  const app = Fastify();
  await app.register(registerFinanceRoutes);
  return app;
}

describe('finance trial balance', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('balances accounts and verifies every reference on its own', async () => {
    db.groupBy.mockImplementation(async (args: { by: string[] }) =>
      args.by.includes('ref_id')
        ? [{ ref_type: 'order', ref_id: 10n, _sum: { debit: 100, credit: 100 } }]
        : [
            { account: 'cash', _sum: { debit: 100, credit: 0 } },
            { account: 'revenue', _sum: { debit: 0, credit: 100 } },
          ],
    );

    const app = await buildApp();
    const response = await app.inject({ method: 'GET', url: '/trial-balance' });
    expect(response.statusCode).toBe(200);

    const body = response.json();
    expect(body.data.balanced).toBe(true);
    expect(body.data.totals).toEqual({ debit: '100.00', credit: '100.00', difference: '0.00' });
    expect(body.data.references).toBe(1);
    expect(body.data.unbalancedRefs.count).toBe(0);
    expect(body.data.accounts).toEqual([
      { account: 'cash', debit: '100.00', credit: '0.00', balance: '100.00' },
      { account: 'revenue', debit: '0.00', credit: '100.00', balance: '-100.00' },
    ]);
    await app.close();
  });

  it('flags an unbalanced reference even when the grand total is zero', async () => {
    db.groupBy.mockImplementation(async (args: { by: string[] }) =>
      args.by.includes('ref_id')
        ? [{ ref_type: 'order', ref_id: 11n, _sum: { debit: 100, credit: 90 } }]
        : [
            { account: 'cash', _sum: { debit: 100, credit: 0 } },
            { account: 'revenue', _sum: { debit: 0, credit: 100 } },
          ],
    );

    const app = await buildApp();
    const response = await app.inject({ method: 'GET', url: '/trial-balance' });
    expect(response.statusCode).toBe(200);

    const body = response.json();
    expect(body.data.balanced).toBe(false);
    expect(body.data.totals.difference).toBe('0.00');
    expect(body.data.unbalancedRefs.count).toBe(1);
    expect(body.data.unbalancedRefs.rows[0]).toEqual({
      ref_type: 'order',
      ref_id: '11',
      debit: '100.00',
      credit: '90.00',
      difference: '10.00',
    });
    await app.close();
  });

  it('passes the date window to the ledger query', async () => {
    db.groupBy.mockResolvedValue([]);

    const app = await buildApp();
    const response = await app.inject({
      method: 'GET',
      url: '/trial-balance?from=2026-12-01&to=2026-12-11',
    });
    expect(response.statusCode).toBe(200);
    expect(db.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          created_at: {
            gte: new Date('2026-12-01T00:00:00.000Z'),
            lte: new Date('2026-12-11T00:00:00.000Z'),
          },
        },
      }),
    );
    await app.close();
  });

  it('rejects an inverted date range', async () => {
    const app = await buildApp();
    const response = await app.inject({
      method: 'GET',
      url: '/trial-balance?from=2026-12-11&to=2026-12-01',
    });
    expect(response.statusCode).toBe(400);
    await app.close();
  });
});
