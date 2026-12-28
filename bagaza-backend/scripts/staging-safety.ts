export type StagingIdentityInput = {
  stagingUrl?: string;
  expectedHost?: string;
  expectedSchema?: string;
  expectedPort?: string | number;
  expectedDbUser?: string;
  expectedEnvironment?: string;
  configuredUrl?: string;
  productionHosts?: string[];
};

export type VerifiedStagingIdentity = { host: string; schema: string };

function normalizeHost(value: string): string {
  const input = value.trim();
  if (!input || input.includes('://')) throw new Error('Invalid host in staging identity.');

  let parsed: URL;
  try {
    parsed = new URL(`http://${input}`);
  } catch {
    throw new Error('Invalid host in staging identity.');
  }
  if (
    parsed.username ||
    parsed.password ||
    parsed.pathname !== '/' ||
    parsed.search ||
    parsed.hash
  ) {
    throw new Error('Invalid host in staging identity.');
  }

  return parsed.hostname.toLowerCase().replace(/\.$/, '');
}

function normalizeProductionPattern(value: string): string {
  const input = value.trim();
  if (!input || input !== value || input.includes('*') && !input.startsWith('*.')) {
    throw new Error('Invalid production-host denylist entry.');
  }
  if (input.startsWith('*.') && input.slice(2).split('.').length < 2) {
    throw new Error('Production-host wildcard is too broad.');
  }
  const host = input.startsWith('*.') ? input.slice(2) : input;
  return normalizeHost(host);
}

export function matchesProductionHost(host: string, productionHosts: string[]): boolean {
  const candidate = normalizeHost(host);
  return productionHosts.some((entry) => {
    const deniedHost = normalizeProductionPattern(entry);
    return candidate === deniedHost || candidate.endsWith(`.${deniedHost}`);
  });
}

/** Validate all identity guards without connecting to, or querying, any database. */
export function verifyStagingIdentity(input: StagingIdentityInput): VerifiedStagingIdentity {
  const productionHosts = input.productionHosts ?? [];
  if (
    !input.stagingUrl ||
    !input.expectedHost ||
    !input.expectedSchema ||
    input.expectedEnvironment !== 'staging' ||
    !input.configuredUrl ||
    !input.expectedPort ||
    !input.expectedDbUser ||
    productionHosts.length === 0
  ) {
    throw new Error('Provide staging URL/host/port/schema/user, staging environment label, matching DATABASE_URL, and production-host denylist.');
  }
  if (productionHosts.some((entry) => !entry || entry !== entry.trim())) {
    throw new Error('Production-host denylist contains a missing or malformed entry.');
  }

  let stagingTarget: URL;
  try {
    stagingTarget = new URL(input.stagingUrl);
  } catch {
    throw new Error('STAGING_DATABASE_URL is not a valid URL.');
  }
  let configuredTarget: URL;
  try {
    configuredTarget = new URL(input.configuredUrl);
  } catch {
    throw new Error('DATABASE_URL is not a valid URL.');
  }

  if (stagingTarget.protocol !== 'mysql:' || configuredTarget.protocol !== 'mysql:') throw new Error('Staging database URLs must use MySQL.');

  const host = normalizeHost(stagingTarget.hostname);
  const expectedHost = normalizeHost(input.expectedHost);
  const schema = decodeURIComponent(stagingTarget.pathname.replace(/^\//, ''));
  const expectedPort = Number(input.expectedPort);
  const targetPort = Number(stagingTarget.port || 3306);
  let targetUser: string;
  try {
    targetUser = decodeURIComponent(stagingTarget.username);
  } catch {
    throw new Error('Staging database username encoding is invalid.');
  }
  if (
    !Number.isInteger(expectedPort) || expectedPort < 1 || expectedPort > 65535
    || host !== expectedHost || schema !== input.expectedSchema
    || targetPort !== expectedPort || targetUser !== input.expectedDbUser
  ) {
    throw new Error('Staging host/schema do not match the expected identity.');
  }

  // Validate every denylist entry. A malformed value must never silently disable a guard.
  for (const deniedHost of productionHosts) normalizeProductionPattern(deniedHost);
  if (matchesProductionHost(host, productionHosts)) {
    throw new Error('The supplied staging hostname matches a production-host denylist entry.');
  }

  if (
    input.configuredUrl !== input.stagingUrl ||
    normalizeHost(configuredTarget.hostname) !== host ||
    configuredTarget.pathname !== stagingTarget.pathname
  ) {
    throw new Error('DATABASE_URL must exactly match the verified STAGING_DATABASE_URL.');
  }

  return { host, schema };
}
