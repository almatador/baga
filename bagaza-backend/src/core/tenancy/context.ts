import { AsyncLocalStorage } from 'node:async_hooks';
import { AppError } from '../errors/app-error.js';

export type TenantContext = {
  tenantId: bigint;
  source: 'session' | 'job' | 'system';
  userId?: bigint;
  sessionId?: bigint;
};

const storage = new AsyncLocalStorage<TenantContext>();

export class TenantContextError extends AppError {
  constructor(message = 'Tenant context is required') {
    super(message, 403, 'TENANT_CONTEXT_REQUIRED');
    this.name = 'TenantContextError';
  }
}

export class TenantIsolationError extends AppError {
  constructor(message = 'Cross-tenant access is not permitted') {
    super(message, 403, 'TENANT_ISOLATION_VIOLATION');
    this.name = 'TenantIsolationError';
  }
}

export function isValidTenantId(value: bigint): boolean {
  return typeof value === 'bigint' && value > 0n;
}

export function runWithTenant<T>(context: TenantContext, operation: () => T): T {
  if (!isValidTenantId(context.tenantId)) {
    throw new TenantContextError('Invalid tenant context');
  }
  const frozen = Object.freeze({ ...context });
  return storage.run(frozen, operation);
}

export function currentTenantContext(): TenantContext | undefined {
  return storage.getStore();
}

export function requireTenantContext(): TenantContext {
  const context = storage.getStore();
  if (!context) throw new TenantContextError();
  return context;
}

/** Build a Prisma-compatible tenant filter for business queries. */
export function tenantWhere<T extends Record<string, unknown>>(
  context: TenantContext,
  where: T = {} as T,
): T & { tenant_id: bigint } {
  if (!isValidTenantId(context.tenantId)) {
    throw new TenantContextError('Invalid tenant context');
  }
  return { ...where, tenant_id: context.tenantId };
}

/** Stamp tenant_id on inserts; explicit cross-tenant values are rejected. */
export function tenantData<T extends Record<string, unknown>>(
  context: TenantContext,
  data: T,
): T & { tenant_id: bigint } {
  if (!isValidTenantId(context.tenantId)) {
    throw new TenantContextError('Invalid tenant context');
  }
  if ('tenant_id' in data && data.tenant_id !== context.tenantId) {
    throw new TenantIsolationError();
  }
  return { ...data, tenant_id: context.tenantId };
}

export function assertTenantOwnership(
  context: TenantContext,
  record: { tenant_id?: bigint | null } | null | undefined,
): asserts record is { tenant_id: bigint } {
  if (!record) return;
  if (record.tenant_id == null || record.tenant_id !== context.tenantId) {
    throw new TenantIsolationError();
  }
}
