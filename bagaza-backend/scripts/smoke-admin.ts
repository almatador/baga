/**
 * Verifies the admin SPA is actually served and can authenticate.
 *
 * Usage: npx tsx scripts/smoke-admin.ts <admin-password>
 */
import { buildApp } from '../src/app.js';
import { prisma } from '../src/core/database/index.js';

const password = process.argv[2];
if (!password) {
  console.error('Usage: npx tsx scripts/smoke-admin.ts <admin-password>');
  process.exit(1);
}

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
} catch (error) {
  check(
    'scenario ran to completion without throwing',
    false,
    error instanceof Error ? error.message.replace(/\s+/g, ' ').slice(0, 160) : String(error),
  );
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
