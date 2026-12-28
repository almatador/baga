/**
 * Explicit WhatsApp retention policy helpers.
 *
 * Absence of a configured duration means "keep": nothing is redacted or
 * deleted by default. These helpers validate policy values and compute
 * cutoffs; they perform no database work.
 */

export const WHATSAPP_RETENTION_MAX_DAYS = 36500;

export type WhatsAppRetentionPolicy = {
  messageContentDays?: number;
  deliveryMetadataDays?: number;
  webhookMetadataDays?: number;
};

export type RetentionPolicyField = keyof WhatsAppRetentionPolicy;

export type RetentionPolicyErrorCode = 'INVALID_RETENTION_DAYS' | 'INVALID_DATE';

export class RetentionPolicyError extends Error {
  readonly code: RetentionPolicyErrorCode;

  constructor(code: RetentionPolicyErrorCode, message: string) {
    super(message);
    this.name = 'RetentionPolicyError';
    this.code = code;
  }
}

function isUnset(value: unknown): value is undefined | null | '' {
  return value === undefined || value === null || value === '';
}

function parseDays(value: unknown, field: RetentionPolicyField): number | undefined {
  if (isUnset(value)) return undefined;
  if (typeof value === 'string' && value.trim() === '') return undefined;

  const parsed =
    typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value.trim()) : value;

  if (
    typeof parsed !== 'number' ||
    !Number.isInteger(parsed) ||
    parsed < 1 ||
    parsed > WHATSAPP_RETENTION_MAX_DAYS
  ) {
    throw new RetentionPolicyError(
      'INVALID_RETENTION_DAYS',
      `${field} must be an integer between 1 and ${WHATSAPP_RETENTION_MAX_DAYS} days`,
    );
  }
  return parsed;
}

/** Validates policy values and omits unset categories. */
export function normalizeRetentionPolicy(
  input: Partial<Record<RetentionPolicyField, unknown>> | null | undefined,
): WhatsAppRetentionPolicy {
  if (input == null) return {};
  const policy: WhatsAppRetentionPolicy = {};
  for (const field of [
    'messageContentDays',
    'deliveryMetadataDays',
    'webhookMetadataDays',
  ] as const) {
    const days = parseDays(input[field], field);
    if (days !== undefined) policy[field] = days;
  }
  return policy;
}

export function hasRetentionPolicy(policy: WhatsAppRetentionPolicy): boolean {
  return Boolean(policy.messageContentDays || policy.deliveryMetadataDays || policy.webhookMetadataDays);
}

/** Returns the exclusive cutoff timestamp for a validated day count. */
export function retentionCutoff(now: Date, days: unknown): Date {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new RetentionPolicyError('INVALID_DATE', 'Retention cutoff date is invalid');
  }
  const parsed = parseDays(days, 'messageContentDays');
  if (parsed === undefined) {
    throw new RetentionPolicyError('INVALID_RETENTION_DAYS', 'Retention days are required');
  }
  return new Date(now.getTime() - parsed * 24 * 60 * 60 * 1000);
}
