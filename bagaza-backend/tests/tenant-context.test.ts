import { describe, expect, it } from 'vitest';
import {
  assertTenantOwnership,
  currentTenantContext,
  isValidTenantId,
  requireTenantContext,
  runWithTenant,
  tenantData,
  tenantWhere,
  TenantContextError,
  TenantIsolationError,
} from '../src/core/tenancy/context.js';

describe('tenant context foundation', () => {
  it('runs operations inside an isolated async tenant context and restores outer context', async () => {
    expect(currentTenantContext()).toBeUndefined();
    await runWithTenant({ tenantId: 10n, source: 'session', userId: 7n }, async () => {
      expect(requireTenantContext()).toEqual({
        tenantId: 10n,
        source: 'session',
        userId: 7n,
      });

      await runWithTenant({ tenantId: 20n, source: 'job' }, async () => {
        await Promise.resolve();
        expect(requireTenantContext().tenantId).toBe(20n);
      });

      expect(requireTenantContext().tenantId).toBe(10n);
    });
    expect(currentTenantContext()).toBeUndefined();
  });

  it('rejects missing or non-positive tenant ids', () => {
    expect(() => requireTenantContext()).toThrow(TenantContextError);
    expect(() => runWithTenant({ tenantId: 0n, source: 'session' }, () => null)).toThrow(TenantContextError);
    expect(() => runWithTenant({ tenantId: -1n, source: 'session' }, () => null)).toThrow(TenantContextError);
    expect(isValidTenantId(1n)).toBe(true);
    expect(isValidTenantId(0n)).toBe(false);
  });

  it('builds tenant-scoped query where/data helpers and refuses cross-tenant stamps', () => {
    const context = { tenantId: 5n, source: 'session' as const };
    expect(tenantWhere(context, { status: 'active' })).toEqual({ status: 'active', tenant_id: 5n });
    expect(tenantData(context, { name: 'Shirt' })).toEqual({ name: 'Shirt', tenant_id: 5n });

    expect(() => tenantData(context, { tenant_id: 6n, name: 'Other' })).toThrow(TenantIsolationError);
    expect(tenantData(context, { tenant_id: 5n, name: 'Same' })).toEqual({ tenant_id: 5n, name: 'Same' });
  });

  it('verifies record ownership without leaking cross-tenant records', () => {
    const context = { tenantId: 5n, source: 'session' as const };
    expect(() => assertTenantOwnership(context, null)).not.toThrow();
    expect(() => assertTenantOwnership(context, undefined)).not.toThrow();
    expect(() => assertTenantOwnership(context, { tenant_id: 5n })).not.toThrow();
    expect(() => assertTenantOwnership(context, { tenant_id: 6n })).toThrow(TenantIsolationError);
    expect(() => assertTenantOwnership(context, { tenant_id: null })).toThrow(TenantIsolationError);
  });
});
