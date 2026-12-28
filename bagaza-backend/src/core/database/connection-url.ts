/**
 * Prisma connection-pool sizing for small shared MySQL plans.
 *
 * `connection_limit` in Prisma is per client process, not per database user.
 * When the API and the WhatsApp worker both read `connection_limit=5` from
 * DATABASE_URL they can open up to ten sessions and hit MySQL's
 * `max_user_connections` (for example 5 on the managed plan).
 *
 * This helper caps each process's pool. `PRISMA_CONNECTION_LIMIT` can override
 * the default per process (clamped to MAX_PRISMA_CONNECTION_LIMIT). Keep the
 * sum across API + worker + ad-hoc scripts below the plan's user limit.
 */
export const DEFAULT_PRISMA_CONNECTION_LIMIT = 2;
export const MAX_PRISMA_CONNECTION_LIMIT = 5;

function parsePositiveInt(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^\d+$/.test(trimmed)) {
      const parsed = Number(trimmed);
      return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
    }
  }
  return null;
}

export function resolvePrismaConnectionLimit(
  urlLimit?: string | number | null,
  overrideLimit?: string | number | null,
): number {
  const fromOverride = parsePositiveInt(overrideLimit);
  if (fromOverride !== null) {
    return Math.min(fromOverride, MAX_PRISMA_CONNECTION_LIMIT);
  }
  const fromUrl = parsePositiveInt(urlLimit);
  if (fromUrl !== null) {
    return Math.min(fromUrl, DEFAULT_PRISMA_CONNECTION_LIMIT);
  }
  return DEFAULT_PRISMA_CONNECTION_LIMIT;
}

/**
 * Returns DATABASE_URL with a bounded `connection_limit` query parameter.
 * Never logs credentials separately; missing, malformed, or non-MySQL URLs are
 * returned untouched so Prisma can report its normal configuration error.
 */
export function prismaDatasourceUrl(
  rawUrl: string | undefined,
  overrideLimit?: string | number | null,
): string | undefined {
  if (!rawUrl) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return rawUrl;
  }
  if (parsed.protocol !== 'mysql:' && parsed.protocol !== 'mysql+srv:') {
    return rawUrl;
  }
  const limit = resolvePrismaConnectionLimit(
    parsed.searchParams.get('connection_limit'),
    overrideLimit,
  );
  parsed.searchParams.set('connection_limit', String(limit));
  return parsed.toString();
}
