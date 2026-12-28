import { isIP } from 'node:net';

const STAGING_ENV = 'STAGING';
const PRODUCTION_URL_KEYS = [
  'PRODUCTION_DATABASE_URL',
  'PROD_DATABASE_URL',
  'DATABASE_URL_PRODUCTION',
  'DATABASE_URL_PROD',
  'BAGAZA_PRODUCTION_DATABASE_URL',
  'BAGAZA_PROD_DATABASE_URL',
];
const DATABASE_URL_ALIAS_KEYS = [
  'DIRECT_URL',
  'DATABASE_DIRECT_URL',
  'DATABASE_URI',
  'DB_URL',
  'MYSQL_URL',
  'SHADOW_DATABASE_URL',
];

function normalizeHostname(value) {
  if (typeof value !== 'string' || !value.trim() || value !== value.trim()) {
    throw new Error('Invalid migration target hostname.');
  }
  let parsed;
  try {
    parsed = new URL(`http://${value}`);
  } catch {
    throw new Error('Invalid migration target hostname.');
  }
  if (parsed.username || parsed.password || parsed.port || parsed.pathname !== '/' || parsed.search || parsed.hash) {
    throw new Error('Invalid migration target hostname.');
  }
  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (!hostname || hostname.includes('*')) throw new Error('Invalid migration target hostname.');
  const bareIp = hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;
  if (!isIP(bareIp)) {
    const labels = hostname.split('.');
    if (
      hostname.length > 253
      || labels.some((label) => !label || label.length > 63 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label))
    ) throw new Error('Invalid migration target hostname.');
  }
  return hostname;
}

function normalizeDenyPattern(value) {
  if (typeof value !== 'string' || !value || value !== value.trim()) {
    throw new Error('Invalid production hostname denylist.');
  }
  const wildcard = value.startsWith('*.');
  const candidate = wildcard ? value.slice(2) : value;
  if (candidate.includes('*') || candidate.startsWith('.') || candidate.endsWith('.')) {
    throw new Error('Invalid production hostname denylist.');
  }
  const hostname = normalizeHostname(candidate);
  const bareIp = hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;
  if (wildcard && hostname.split('.').length < 2) {
    throw new Error('Prohibited broad wildcard in production hostname denylist.');
  }
  if (!wildcard && hostname.split('.').length < 2 && !isIP(bareIp)) {
    throw new Error('Prohibited single-label production hostname denylist entry.');
  }
  return hostname;
}

function isDeniedHost(hostname, patterns) {
  return patterns.some(({ hostname: denied }) => hostname === denied || hostname.endsWith(`.${denied}`));
}

function parseTargetUrl(raw, label) {
  if (typeof raw !== 'string' || !raw) throw new Error(`Missing ${label}.`);
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`Malformed ${label}.`);
  }
  if (url.protocol !== 'mysql:') throw new Error('Migration target provider must be MySQL.');
  const hostname = normalizeHostname(url.hostname);
  let schema;
  try {
    schema = decodeURIComponent(url.pathname.slice(1));
  } catch {
    throw new Error('Malformed migration target schema.');
  }
  if (!schema || schema.includes('/') || !/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(schema)) {
    throw new Error('Invalid migration target schema.');
  }
  return { url, hostname, schema };
}

/**
 * Gate Prisma commands that may read or mutate a datasource. This function is
 * pure and never opens a connection or logs environment values.
 */
export function isDatabaseTargetCommand(argv) {
  const args = argv.map((arg) => String(arg).toLowerCase());
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === 'migrate') {
      const isSchemaOnlyDiff = args[i + 1] === 'diff'
        && args.includes('--from-schema-datamodel')
        && args.includes('--to-schema-datamodel')
        && !args.some((arg) => ['--from-config-datasource', '--to-config-datasource', '--from-url', '--to-url'].includes(arg));
      if (!isSchemaOnlyDiff) return true;
    }
    if (args[i] === 'db' && ['push', 'pull', 'execute', 'seed'].includes(args[i + 1])) return true;
    if (args[i] === 'studio') return true;
  }
  return false;
}

export function validateMigrationEnvironment(env, options = {}) {
  if (env.BAGAZA_ENVIRONMENT !== STAGING_ENV || env.STAGING_EXPECTED_ENVIRONMENT !== 'staging') {
    throw new Error('BAGAZA_ENVIRONMENT and STAGING_EXPECTED_ENVIRONMENT must explicitly identify STAGING.');
  }
  if (env.NODE_ENV?.toLowerCase() === 'production') {
    throw new Error('Production process environment is prohibited for migrations.');
  }
  for (const key of ['ENVIRONMENT', 'APP_ENV']) {
    if (env[key] && env[key].toUpperCase() !== STAGING_ENV) {
      throw new Error('Conflicting environment identity configuration.');
    }
  }
  if (PRODUCTION_URL_KEYS.some((key) => env[key])) {
    throw new Error('Production database URL variables are prohibited in the migration environment.');
  }
  if (DATABASE_URL_ALIAS_KEYS.some((key) => env[key])) {
    throw new Error('Additional database URL aliases are prohibited in the migration environment.');
  }
  if (env.DATABASE_URL !== env.STAGING_DATABASE_URL || !env.DATABASE_URL) {
    throw new Error('DATABASE_URL must exactly match STAGING_DATABASE_URL.');
  }
  if (env.STAGING_CREDENTIALS_STAGING_ONLY !== 'true') {
    throw new Error('Explicit staging-only credential attestation is required.');
  }
  if (options.requireMigrationApproval !== false && env.STAGING_MIGRATION_APPROVED !== 'true') {
    throw new Error('Explicit staging migration approval and staging-only credential attestations are required.');
  }

  const expectedHost = normalizeHostname(env.STAGING_EXPECTED_HOST ?? '');
  const expectedPort = Number(env.STAGING_EXPECTED_PORT);
  if (!Number.isInteger(expectedPort) || expectedPort < 1 || expectedPort > 65535) {
    throw new Error('Invalid or missing approved staging port.');
  }
  const expectedSchema = env.STAGING_EXPECTED_SCHEMA ?? '';
  if (!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(expectedSchema)) {
    throw new Error('Invalid or missing approved staging schema.');
  }
  const target = parseTargetUrl(env.STAGING_DATABASE_URL, 'STAGING_DATABASE_URL');
  const expectedUser = env.STAGING_EXPECTED_DB_USER;
  let targetUser;
  try {
    targetUser = decodeURIComponent(target.url.username);
  } catch {
    throw new Error('Migration target database username is malformed.');
  }
  if (!expectedUser || targetUser !== expectedUser) {
    throw new Error('Database user does not match the explicitly approved staging user.');
  }
  const targetPort = Number(target.url.port || 3306);
  if (target.hostname !== expectedHost || targetPort !== expectedPort || target.schema !== expectedSchema) {
    throw new Error('Migration target does not match the explicitly approved staging host and schema.');
  }

  const rawDenylist = env.PRODUCTION_DATABASE_HOSTS;
  if (typeof rawDenylist !== 'string' || !rawDenylist.trim()) {
    throw new Error('A valid production hostname denylist is required.');
  }
  const entries = rawDenylist.split(',');
  if (entries.some((entry) => !entry.trim())) {
    throw new Error('Production hostname denylist contains an empty entry.');
  }
  const patterns = entries.map((entry) => ({ hostname: normalizeDenyPattern(entry.trim()) }));
  if (isDeniedHost(target.hostname, patterns)) {
    throw new Error('Migration target matches a prohibited production hostname pattern.');
  }

  // Reject implicit dotenv preloads: Prisma configuration consumes process env only.
  if (
    env.DOTENV_CONFIG_PATH
    || env.DOTENV_CONFIG_OVERRIDE
    || /dotenv/i.test(env.NODE_OPTIONS ?? '')
    || /(?:^|\s)(?:-r|--require|--import)(?:=|\s)/i.test(env.NODE_OPTIONS ?? '')
  ) {
    throw new Error('Preloaded environment configuration is prohibited for migration commands.');
  }
  return Object.freeze({
    host: target.hostname,
    port: targetPort,
    schema: target.schema,
    user: expectedUser,
    environment: STAGING_ENV,
  });
}

export function assertStagingPreflightSafe(env) {
  if (env.BAGAZA_PRISMA_APPROVED_RUNNER !== 'staging-preflight-v1') {
    throw new Error('Staging database preflight must use the approved read-only runner.');
  }
  return validateMigrationEnvironment(env, { requireMigrationApproval: false });
}

export function assertPrismaCommandSafe(argv, env) {
  if (!isDatabaseTargetCommand(argv)) return;

  const args = argv.map((arg) => String(arg).toLowerCase());
  const migrateIndex = args.findIndex((arg) => arg === 'migrate');
  const isReadOnlyStatus = migrateIndex >= 0 && args[migrateIndex + 1] === 'status';
  if (!isReadOnlyStatus) {
    throw new Error('Prisma database mutations and interactive database tools are disabled in this repository workflow.');
  }
  if (env.BAGAZA_PRISMA_APPROVED_RUNNER !== 'staging-status-v1') {
    throw new Error('Database-targeting Prisma commands must use the approved Staging runner.');
  }
  validateMigrationEnvironment(env, { requireMigrationApproval: false });
}

/** Seed remains disabled until a dedicated protected seed workflow is implemented. */
export function assertPrismaSeedSafe() {
  throw new Error('Seed execution is disabled; no protected Staging seed runner exists.');
}
