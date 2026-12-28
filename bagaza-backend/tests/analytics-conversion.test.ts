import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  conversionMetrics,
  deliveryAgentMetrics,
  resolveWorkspacePeriod,
} from '../src/domains/analytics/services/workspace.service.js';

describe('analytics conversion', () => {
  it('counts only customers present in both sets', () => {
    const result = conversionMetrics(
      [{ customer_id: 1 }, { customer_id: 2 }, { customer_id: 3 }, { customer_id: 1 }],
      [{ customer_id: 2 }, { customer_id: 3 }, { customer_id: 9 }],
    );

    expect(result).toEqual({
      whatsappContacts: 3,
      orderCustomers: 3,
      convertedCustomers: 2,
      rate: 66.7,
    });
  });

  it('returns a null rate when nobody contacted us', () => {
    const result = conversionMetrics([], [{ customer_id: 1 }]);
    expect(result.whatsappContacts).toBe(0);
    expect(result.convertedCustomers).toBe(0);
    expect(result.rate).toBeNull();
  });

  it('returns zero when contacts never ordered', () => {
    const result = conversionMetrics([{ customer_id: 5 }], []);
    expect(result.rate).toBe(0);
    expect(result.convertedCustomers).toBe(0);
  });

  it('resolves the same-length previous period', () => {
    const period = resolveWorkspacePeriod({ days: 7 }, new Date('2026-12-11T12:00:00Z'));
    expect(period.days).toBe(7);
    expect(period.previousTo.getTime()).toBeLessThan(period.from.getTime());
    expect(period.previousTo.getTime() - period.previousFrom.getTime()).toBe(
      period.to.getTime() - period.from.getTime(),
    );
  });

  it('aggregates delivery performance by agent without inventing commission', () => {
    const result = deliveryAgentMetrics(
      [
        { agent_id: 2n, status: 'delivered', _count: { _all: 2 }, _sum: { collected_amount: new Prisma.Decimal('300.00') } },
        { agent_id: 2n, status: 'failed', _count: { _all: 1 }, _sum: { collected_amount: new Prisma.Decimal('0.00') } },
        { agent_id: 5n, status: 'delivered', _count: { _all: 1 }, _sum: { collected_amount: new Prisma.Decimal('80.50') } },
      ],
      [{ user_id: 2n, users: { username: 'courier-a' } }],
    );
    expect(result).toEqual([
      { agent_id: '2', name: 'courier-a', delivered: 2, failed: 1, collected: '300.00' },
      { agent_id: '5', name: 'مندوب 5', delivered: 1, failed: 0, collected: '80.50' },
    ]);
    expect(result[0]).not.toHaveProperty('commission');
  });
});
