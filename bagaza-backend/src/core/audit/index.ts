import type { FastifyRequest } from 'fastify';
import { prisma } from '../database/index.js';

export type AuditInput = {
  action: string;
  entityType: string;
  entityId?: string | number | bigint | null;
  details?: unknown;
};

/**
 * Writes an operational audit row for a sensitive action.
 * Auditing must never block or reveal the action's result when storage is down.
 */
export async function writeAudit(request: FastifyRequest, input: AuditInput): Promise<void> {
  try {
    await prisma.audit_logs.create({
      data: {
        actor_id: request.auth?.userId?.toString() ?? 'anonymous',
        actor_role: request.auth?.roles?.join(',') || 'unknown',
        action: input.action,
        entity_type: input.entityType,
        entity_id: input.entityId == null ? null : String(input.entityId),
        details:
          input.details === undefined
            ? undefined
            : (JSON.parse(JSON.stringify(input.details)) as object),
      },
    });
  } catch {
    // Never let audit storage failures break a business operation.
  }
}
