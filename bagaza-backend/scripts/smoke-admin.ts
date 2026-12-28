/**
 * Verifies the admin SPA is actually served and can authenticate.
 *
 * Run only against an explicitly identified Staging instance. The password is
 * read from a protected environment variable or a no-echo terminal prompt.
 */
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { readSecret } from './secure-prompt.js';
import { matchesProductionHost, verifyStagingIdentity } from './staging-safety.js';

const env = process.env;
if (process.argv.length > 2) {
  throw new Error('Unexpected command-line arguments; never pass an admin password as an argument.');
}
if (
  env.BAGAZA_ENVIRONMENT !== 'STAGING'
  || env.STAGING_EXPECTED_ENVIRONMENT !== 'staging'
  || env.STAGING_CREDENTIALS_STAGING_ONLY !== 'true'
) {
  throw new Error('Admin smoke requires explicit Staging identity and staging-only credentials.');
}
if (env.DOTENV_CONFIG_PATH || /dotenv/i.test(env.NODE_OPTIONS ?? '') || /(?:^|\s)(?:-r|--require|--import)(?:=|\s)/i.test(env.NODE_OPTIONS ?? '')) {
  throw new Error('Admin smoke refuses implicit or preloaded environment files.');
}
const productionHosts = (env.PRODUCTION_DATABASE_HOSTS ?? '').split(',').map((value) => value.trim()).filter(Boolean);
const identity = verifyStagingIdentity({
  stagingUrl: env.STAGING_DATABASE_URL,
  configuredUrl: env.DATABASE_URL,
  expectedHost: env.STAGING_EXPECTED_HOST,
  expectedPort: env.STAGING_EXPECTED_PORT,
  expectedSchema: env.STAGING_EXPECTED_SCHEMA,
  expectedDbUser: env.STAGING_EXPECTED_DB_USER,
  expectedEnvironment: env.STAGING_EXPECTED_ENVIRONMENT,
  productionHosts,
});
const target = new URL(env.STAGING_DATABASE_URL!);
const expectedPort = Number(env.STAGING_EXPECTED_PORT);
if (
  !Number.isInteger(expectedPort)
  || expectedPort < 1
  || expectedPort > 65535
  || Number(target.port || 3306) !== expectedPort
  || decodeURIComponent(target.username) !== env.STAGING_EXPECTED_DB_USER
  || matchesProductionHost(identity.host, productionHosts)
) {
  throw new Error('Admin smoke database host, port, username, or production denylist does not match Staging approval.');
}

const password = env.STAGING_ADMIN_PASSWORD || await readSecret('Staging admin password: ');
if (!password) throw new Error('A Staging admin password is required.');

// core/config/env uses dotenv for local server startup. Point it at a fresh,
// nonexistent path so this smoke script cannot silently merge an arbitrary .env.
env.DOTENV_CONFIG_PATH = path.join(tmpdir(), `bagaza-empty-env-${randomUUID()}`);
const [{ buildApp }, { prisma }] = await Promise.all([
  import('../src/app.js'),
  import('../src/core/database/index.js'),
]);

const app = await buildApp();
const results: Array<[string, boolean, string]> = [];

function check(label: string, ok: boolean, detail = '') {
  results.push([label, ok, detail]);
}

try {
  for (const [url, marker] of [
    ['/admin/', 'BAGAZA'],
    ['/admin/app.js', 'order-detail'],
    ['/admin/styles.css', '--primary'],
  ] as const) {
    const response = await app.inject({ method: 'GET', url });
    check(
      `GET ${url} → 200`,
      response.statusCode === 200 && response.body.includes(marker),
      `${response.statusCode} / ${response.body.length} bytes`,
    );
  }

  const root = await app.inject({ method: 'GET', url: '/' });
  check('GET / redirects to /admin/', root.statusCode === 302 && root.headers.location === '/admin/', String(root.statusCode));

  const login = await app.inject({
    method: 'POST',
    url: '/auth/login',
    payload: { login: 'admin', password },
  });
  const body = login.json() as { data?: { accessToken?: string } };
  check('POST /auth/login → access token', login.statusCode === 200 && Boolean(body.data?.accessToken));

  const me = await app.inject({
    method: 'GET',
    url: '/auth/me',
    headers: { authorization: `Bearer ${body.data?.accessToken}` },
  });
  check('GET /auth/me → admin profile', me.statusCode === 200, String(me.statusCode));

  const metrics = await app.inject({ method: 'GET', url: '/metrics' });
  check('GET /metrics → prometheus text', metrics.statusCode === 200 && metrics.body.includes('bagaza_'));
} catch {
  check('scenario ran to completion without throwing', false, 'Details suppressed.');
} finally {
  await app.close();
  await prisma.$disconnect();
}

let failed = 0;
for (const [label, ok, detail] of results) {
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ` (${detail})` : ''}`);
}
console.log(failed === 0 ? '\nAdmin SPA passed.' : `\n${failed} check(s) failed.`);
process.exit(failed === 0 ? 0 : 1);
