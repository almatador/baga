/**
 * Pure webhook-to-tenant routing policy for WhatsApp connections.
 *
 * The tenant is selected exclusively from verified provider metadata
 * (WABA id + phone number id) matched against registered connections. The
 * sender's phone number and message content are never routing inputs.
 */

const META_ID_PATTERN = /^\d{1,32}$/;

export type WhatsAppConnectionRoute = {
  id: string | number | bigint;
  tenantId: bigint;
  provider: 'meta-cloud-api' | 'baileys';
  wabaId: string | null;
  phoneNumberId: string | null;
  status: 'active' | 'disabled' | 'pending';
};

export type MetaWebhookRoutingMetadata = {
  wabaId?: string | null;
  phoneNumberId?: string | null;
};

export type WebhookRouteResolution =
  | {
      status: 'resolved';
      tenantId: bigint;
      connectionId: string | number | bigint;
      wabaId: string;
      phoneNumberId: string;
    }
  | { status: 'invalid_metadata' }
  | { status: 'not_found' }
  | { status: 'disabled' }
  | { status: 'ambiguous' };

function isMetaId(value: unknown): value is string {
  return typeof value === 'string' && META_ID_PATTERN.test(value);
}

/**
 * Resolves the owning tenant for a Meta webhook from its WABA id and phone
 * number id. Fails closed on invalid metadata, duplicate matching routes, or
 * disabled routes.
 */
export function resolveMetaWebhookTenant(
  routes: readonly WhatsAppConnectionRoute[],
  metadata: MetaWebhookRoutingMetadata | null | undefined,
): WebhookRouteResolution {
  if (!metadata || !isMetaId(metadata.wabaId) || !isMetaId(metadata.phoneNumberId)) {
    return { status: 'invalid_metadata' };
  }

  const wabaId = metadata.wabaId;
  const phoneNumberId = metadata.phoneNumberId;

  const matches = routes.filter(
    (route) =>
      route.provider === 'meta-cloud-api' &&
      route.wabaId === wabaId &&
      route.phoneNumberId === phoneNumberId,
  );

  if (!matches.length) return { status: 'not_found' };
  // Duplicate registrations are configuration corruption; never pick one.
  if (matches.length > 1) return { status: 'ambiguous' };

  const [route] = matches;
  if (route.status !== 'active') return { status: 'disabled' };
  if (typeof route.tenantId !== 'bigint' || route.tenantId <= 0n) {
    return { status: 'ambiguous' };
  }

  return {
    status: 'resolved',
    tenantId: route.tenantId,
    connectionId: route.id,
    wabaId,
    phoneNumberId,
  };
}
