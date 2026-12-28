/**
 * Smoke test: boots the Fastify app only against an explicitly verified Staging database.
 * The password is read from a protected environment or hidden terminal prompt.
 */
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { readSecret } from './secure-prompt.js';
import { verifyStagingIdentity } from './staging-safety.js';

if (process.argv.length > 2) throw new Error('Do not pass passwords or options as command-line arguments.');
const env = process.env;
if (
  env.BAGAZA_ENVIRONMENT !== 'STAGING'
  || env.STAGING_CREDENTIALS_STAGING_ONLY !== 'true'
  || env.DOTENV_CONFIG_PATH
  || /dotenv/i.test(env.NODE_OPTIONS ?? '')
  || /(?:^|\s)(?:-r|--require|--import)(?:=|\s)/i.test(env.NODE_OPTIONS ?? '')
) throw new Error('Explicit Staging identity and a clean, non-preloaded environment are required.');
const productionHosts = (env.PRODUCTION_DATABASE_HOSTS ?? '').split(',');
verifyStagingIdentity({
  stagingUrl: env.STAGING_DATABASE_URL,
  configuredUrl: env.DATABASE_URL,
  expectedHost: env.STAGING_EXPECTED_HOST,
  expectedPort: env.STAGING_EXPECTED_PORT,
  expectedSchema: env.STAGING_EXPECTED_SCHEMA,
  expectedDbUser: env.STAGING_EXPECTED_DB_USER,
  expectedEnvironment: env.STAGING_EXPECTED_ENVIRONMENT,
  productionHosts,
});
const password = env.STAGING_ADMIN_PASSWORD || await readSecret('Staging admin password: ');
if (!password) throw new Error('A Staging admin password is required.');
env.DOTENV_CONFIG_PATH = path.join(tmpdir(), `bagaza-empty-env-${randomUUID()}`);
const { buildApp } = await import('../src/app.js');

const app = await buildApp();
const results: Array<[string, boolean, string]> = [];

try {
  const health = await app.inject({ method: 'GET', url: '/health' });
  results.push(['GET /health → 200', health.statusCode === 200, String(health.statusCode)]);

  const unauth = await app.inject({ method: 'GET', url: '/orders' });
  results.push(['GET /orders without token → 401', unauth.statusCode === 401, String(unauth.statusCode)]);

  const login = await app.inject({
    method: 'POST',
    url: '/auth/login',
    payload: { login: 'admin', password },
  });
  const loginBody = login.json() as { data?: { accessToken?: string; permissions?: string[] } };
  const token = loginBody.data?.accessToken;
  results.push([
    'POST /auth/login → 200 + accessToken',
    login.statusCode === 200 && Boolean(token),
    String(login.statusCode),
  ]);
  results.push([
    `login returns permissions (${loginBody.data?.permissions?.length ?? 0})`,
    (loginBody.data?.permissions?.length ?? 0) > 0,
    '',
  ]);

  if (token) {
    const auth = { authorization: `Bearer ${token}` };
    const me = await app.inject({ method: 'GET', url: '/auth/me', headers: auth });
    results.push(['GET /auth/me → 200', me.statusCode === 200, String(me.statusCode)]);

    for (const url of ['/products', '/orders', '/inventory', '/analytics/summary']) {
      const res = await app.inject({ method: 'GET', url, headers: auth });
      results.push([`GET ${url} → 200`, res.statusCode === 200, String(res.statusCode)]);
    }

    const bad = await app.inject({
      method: 'POST',
      url: '/orders',
      headers: auth,
      payload: {},
    });
    results.push(['POST /orders with empty body → 400', bad.statusCode === 400, String(bad.statusCode)]);
  }
} finally {
  await app.close();
}

let failed = 0;
for (const [label, ok, detail] of results) {
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ` (${detail})` : ''}`);
}
console.log(failed === 0 ? '\nAll smoke checks passed.' : `\n${failed} check(s) failed.`);
process.exit(failed === 0 ? 0 : 1);
