/**
 * Smoke test: boots the real Fastify app against the real database.
 * Usage: npx tsx scripts/smoke-auth.ts <password>
 */
import { buildApp } from '../src/app.js';

const password = process.argv[2];
if (!password) {
  console.error('Usage: npx tsx scripts/smoke-auth.ts <admin-password>');
  process.exit(1);
}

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
