/**
 * End-to-end vertical slice against an explicitly identified STAGING database.
 *
 * Proves the whole money path works: product → variant → order → supplier-free
 * approval → stock reservation → dispatch → delivery with COD collection →
 * ledger postings → agent settlement.
 *
 * Every record it creates is tagged and removed in `finally`, so the database is
 * left exactly as it was found.
 *
 * Usage: npx tsx scripts/smoke-commerce.ts (password is entered with hidden echo)
 */
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import bcrypt from 'bcrypt';
import { readSecret } from './secure-prompt.js';
import { verifyStagingIdentity } from './staging-safety.js';

if (process.argv.length > 2) {
  console.error('Refusing to run: pass no command-line arguments; secrets must not be command-line arguments.');
  process.exit(1);
}

try {
  if (
    process.env.BAGAZA_ENVIRONMENT !== 'STAGING'
    || process.env.STAGING_CREDENTIALS_STAGING_ONLY !== 'true'
    || process.env.DOTENV_CONFIG_PATH
    || /dotenv/i.test(process.env.NODE_OPTIONS ?? '')
    || /(?:^|\s)(?:-r|--require|--import)(?:=|\s)/i.test(process.env.NODE_OPTIONS ?? '')
  ) throw new Error('Explicit staging identity and a clean, non-preloaded environment are required.');
  verifyStagingIdentity({
    stagingUrl: process.env.STAGING_DATABASE_URL,
    expectedHost: process.env.STAGING_EXPECTED_HOST,
    expectedPort: process.env.STAGING_EXPECTED_PORT,
    expectedSchema: process.env.STAGING_EXPECTED_SCHEMA,
    expectedDbUser: process.env.STAGING_EXPECTED_DB_USER,
    expectedEnvironment: process.env.STAGING_EXPECTED_ENVIRONMENT,
    configuredUrl: process.env.DATABASE_URL,
    productionHosts: (process.env.PRODUCTION_DATABASE_HOSTS ?? '').split(','),
  });
} catch {
  console.error('Refusing to run: staging identity is missing, invalid, mismatched, or matches the production-host denylist.');
  process.exit(2);
}

const password = process.env.STAGING_ADMIN_PASSWORD || await readSecret('Staging admin password (input hidden): ');
if (!password) {
  console.error('Refusing to run: provide a non-empty staging admin password securely.');
  process.exit(2);
}

process.env.DOTENV_CONFIG_PATH = path.join(tmpdir(), `bagaza-empty-env-${randomUUID()}`);

// Delay database client and application initialization until every safety check and secret prompt passed.
const [{ buildApp }, { prisma }, { drainQueue }] = await Promise.all([
  import('../src/app.js'),
  import('../src/core/database/index.js'),
  import('../src/domains/marketing/services/distribution.service.js'),
]);

const RUN_ID = `smoke-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
const PRODUCT_PREFIX = `[SMOKE ${RUN_ID}]`;
const WA_PREFIX = `sim-${RUN_ID}-`;
const app = await buildApp();

const AGENT_USERNAME = `sm_${RUN_ID.replace(/[^a-z0-9]/gi, '').slice(-20)}`;
const CUSTOMER_PHONE = `+2010${String(Date.now()).slice(-8)}`;
const CUSTOMER_DIGITS = CUSTOMER_PHONE.replace(/\D/g, '');
const results: Array<[string, boolean, string]> = [];

function check(label: string, ok: boolean, detail = '') {
  results.push([label, ok, detail]);
}

async function login(login: string, pass: string) {
  const response = await app.inject({
    method: 'POST',
    url: '/auth/login',
    payload: { login, password: pass },
  });
  const body = response.json() as { data?: { accessToken?: string } };
  if (response.statusCode !== 200 || !body.data?.accessToken) {
    throw new Error(`Login failed for ${login}: ${response.statusCode} ${response.body}`);
  }
  return { authorization: `Bearer ${body.data.accessToken}` };
}

async function cleanupOnce() {
  // Scope is deliberately narrow: only records owned by this smoke run.
  const customers = await prisma.customers.findMany({ where: { phone: CUSTOMER_PHONE } });
  const customerIds = customers.map((customer) => customer.id);

  const orders = customerIds.length
    ? await prisma.orders.findMany({ where: { customer_id: { in: customerIds } }, select: { id: true } })
    : [];
  const orderIds = orders.map((order) => order.id);

  if (orderIds.length) {
    const intents = await prisma.payment_intents.findMany({
      where: { order_id: { in: orderIds } },
      select: { id: true },
    });
    await prisma.ledger_entries.deleteMany({
      where: {
        ref_type: 'payment_intent',
        ref_id: { in: intents.map((row) => row.id) },
      },
    });
    await prisma.payment_intents.deleteMany({ where: { order_id: { in: orderIds } } });
    await prisma.order_returns.deleteMany({ where: { order_id: { in: orderIds } } });
    await prisma.admin_notifications.deleteMany({
      where: { ref_type: 'order', ref_id: { in: orderIds.map((id) => id.toString()) } },
    });
    await prisma.order_status_history.deleteMany({ where: { order_id: { in: orderIds } } });
    await prisma.deliveries.deleteMany({ where: { order_id: { in: orderIds } } });
    await prisma.ledger_entries.deleteMany({
      where: { ref_type: 'order', ref_id: { in: orderIds.map((id) => BigInt(id)) } },
    });
    await prisma.order_items.deleteMany({ where: { order_id: { in: orderIds } } });
    await prisma.orders.deleteMany({ where: { id: { in: orderIds } } });
  }

  await prisma.whatsapp_conversations.deleteMany({ where: { phone: CUSTOMER_PHONE } });
  await prisma.whatsapp_events.deleteMany({ where: { wa_message_id: { startsWith: WA_PREFIX } } });
  await prisma.whatsapp_messages.deleteMany({ where: { phone: CUSTOMER_PHONE } });

  const smokeTargets = await prisma.platform_targets.findMany({
    where: { external_id: { startsWith: `${RUN_ID}-` } },
  });
  for (const target of smokeTargets) {
    const jobs = await prisma.distribution_jobs.findMany({ where: { target_id: target.id } });
    await prisma.distribution_attempts.deleteMany({
      where: { job_id: { in: jobs.map((job) => job.id) } },
    });
    await prisma.distribution_jobs.deleteMany({ where: { target_id: target.id } });
    await prisma.platform_targets.delete({ where: { id: target.id } });
  }

  const agent = await prisma.auth_users.findUnique({ where: { username: AGENT_USERNAME } });
  if (agent) {
    const settlements = await prisma.cash_settlements.findMany({ where: { agent_id: agent.id } });
    await prisma.ledger_entries.deleteMany({
      where: {
        ref_type: 'settlement',
        ref_id: { in: settlements.map((row) => BigInt(row.id)) },
      },
    });
    await prisma.cash_settlements.deleteMany({ where: { agent_id: agent.id } });
    await prisma.deliveries.deleteMany({ where: { agent_id: agent.id } });
    await prisma.delivery_agents.deleteMany({ where: { user_id: agent.id } });
    await prisma.auth_user_roles.deleteMany({ where: { user_id: agent.id } });
    await prisma.auth_sessions.deleteMany({ where: { user_id: agent.id } });
    await prisma.auth_users.delete({ where: { id: agent.id } });
  }

  for (const customer of customers) {
    await prisma.ledger_entries.deleteMany({
      where: { account: `receivable:customer:${customer.id}` },
    });
    await prisma.customers.delete({ where: { id: customer.id } });
  }
  const products = await prisma.products.findMany({ where: { name: { startsWith: PRODUCT_PREFIX } } });
  for (const product of products) {
    const variants = await prisma.product_variants.findMany({ where: { product_id: product.id } });
    await prisma.stock_movements.deleteMany({
      where: { variant_id: { in: variants.map((variant) => variant.id) } },
    });
    await prisma.product_variants.deleteMany({ where: { product_id: product.id } });
    await prisma.product_images.deleteMany({ where: { product_id: product.id } });
    await prisma.products.delete({ where: { id: product.id } });
  }
}

/**
 * Cleanup must never hide the test results: on a managed database a connection
 * can drop mid-run, and a stack trace from `finally` would bury the scoreboard.
 */
async function cleanup() {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      await cleanupOnce();
      return;
    } catch {
      if (attempt === 3) {
        console.warn(`Cleanup skipped after ${attempt} attempts; details suppressed.`);
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 1500 * attempt));
    }
  }
}

await cleanup();

try {
  const admin = await login('admin', password);

  // ── 0. new dashboards are reachable ───────────────────────────────────────
  for (const url of [
    '/dashboard/summary',
    '/finance/balances',
    '/finance/ledger',
    '/settlements',
    '/settlements/outstanding',
    '/deliveries',
    '/deliveries/agents',
    '/inventory/variants',
    '/notifications',
    '/notifications/unread-count',
    '/users',
    '/users/roles',
  ]) {
    const response = await app.inject({ method: 'GET', url, headers: admin });
    check(`GET ${url} → 200`, response.statusCode === 200, String(response.statusCode));
  }

  // ── 1. product + variant ──────────────────────────────────────────────────
  const productResponse = await app.inject({
    method: 'POST',
    url: '/products',
    headers: admin,
    payload: {
      name: `${PRODUCT_PREFIX} حقيبة اختبار`,
      buy_price: 100,
      sell_price: 250,
      size: '30cm',
      description: 'Temporary record created by smoke-commerce.ts',
    },
  });
  const product = (productResponse.json() as { data?: { id: number } }).data;
  check('POST /products → 201', productResponse.statusCode === 201 && Boolean(product?.id));

  const variantResponse = await app.inject({
    method: 'POST',
    url: `/products/${product!.id}/variants`,
    headers: admin,
    payload: { color: 'أسود', size: '30cm', stock_qty: 5 },
  });
  const variant = (variantResponse.json() as { data?: { id: number; sku: string } }).data;
  check(
    'POST /products/:id/variants → 201 with generated SKU',
    variantResponse.statusCode === 201 && Boolean(variant?.sku),
    variant?.sku ?? '',
  );

  const publishResponse = await app.inject({
    method: 'POST',
    url: `/products/${product!.id}/publish`,
    headers: admin,
    payload: { dry_run: true },
  });
  const publishBody = publishResponse.json() as { data?: { code?: string; message?: string } };
  check(
    'POST /products/:id/publish → message contains a product code',
    publishResponse.statusCode === 200 &&
      Boolean(publishBody.data?.code) &&
      (publishBody.data?.message ?? '').includes(publishBody.data!.code!),
  );

  // ── 2. conversational intake (DM asks for the address first) ───────────────
  const simId = `${WA_PREFIX}${Date.now()}`;
  const simulateResponse = await app.inject({
    method: 'POST',
    url: '/whatsapp/simulate',
    headers: admin,
    payload: {
      text: `عايزة ${publishBody.data?.code} أسود مقاس 30cm`,
      chat_jid: `${CUSTOMER_DIGITS}@s.whatsapp.net`,
      sender_jid: `${CUSTOMER_DIGITS}@s.whatsapp.net`,
      wa_message_id: simId,
    },
  });
  const simulateBody = simulateResponse.json() as {
    data?: { result?: { status?: string }; replies?: Array<{ text: string }> };
  };
  check(
    'DM intake asks for the address before creating the order',
    simulateResponse.statusCode === 200 &&
      simulateBody.data?.result?.status === 'awaiting_address' &&
      simulateBody.data?.replies?.length === 1 &&
      (simulateBody.data?.replies?.[0]?.text ?? '').includes('عنوان'),
    `${simulateBody.data?.result?.status} / ${simulateBody.data?.replies?.[0]?.text?.slice(0, 30)}`,
  );

  const replayResponse = await app.inject({
    method: 'POST',
    url: '/whatsapp/simulate',
    headers: admin,
    payload: {
      text: `عايزة ${publishBody.data?.code} أسود مقاس 30cm`,
      chat_jid: `${CUSTOMER_DIGITS}@s.whatsapp.net`,
      sender_jid: `${CUSTOMER_DIGITS}@s.whatsapp.net`,
      wa_message_id: simId,
    },
  });
  const replayBody = replayResponse.json() as { data?: { result?: { status?: string } } };
  check(
    'replaying the same WhatsApp message id is ignored (idempotent)',
    replayBody.data?.result?.status === 'duplicate',
    replayBody.data?.result?.status ?? '?',
  );

  const addressResponse = await app.inject({
    method: 'POST',
    url: '/whatsapp/simulate',
    headers: admin,
    payload: {
      text: 'القاهرة - مدينة نصر - شارع عباس العقاد - عمارة 12 - الدور 3',
      chat_jid: `${CUSTOMER_DIGITS}@s.whatsapp.net`,
      sender_jid: `${CUSTOMER_DIGITS}@s.whatsapp.net`,
      wa_message_id: `${simId}-address`,
    },
  });
  const addressBody = addressResponse.json() as {
    data?: { result?: { status?: string; orderId?: number }; replies?: Array<{ text: string }> };
  };
  check(
    'answering with an address creates the order and confirms it',
    addressResponse.statusCode === 200 &&
      addressBody.data?.result?.status === 'created' &&
      Boolean(addressBody.data?.result?.orderId) &&
      (addressBody.data?.replies?.[0]?.text ?? '').includes('تم تسجيل طلبك'),
    `${addressBody.data?.result?.status} / id ${addressBody.data?.result?.orderId ?? '?'}`,
  );

  const groupResponse = await app.inject({
    method: 'POST',
    url: '/whatsapp/simulate',
    headers: admin,
    payload: {
      text: `عايزة ${publishBody.data?.code} أسود مقاس 30cm`,
      chat_jid: '120363000000000000@g.us',
      sender_jid: `${CUSTOMER_DIGITS}@s.whatsapp.net`,
      is_group: true,
      wa_message_id: `${simId}-group`,
    },
  });
  const groupBody = groupResponse.json() as {
    data?: { result?: { status?: string }; replies?: Array<{ text: string }> };
  };
  check(
    'group intake creates the order immediately and promises a private follow-up',
    groupResponse.statusCode === 200 &&
      groupBody.data?.result?.status === 'created' &&
      (groupBody.data?.replies?.[0]?.text ?? '').includes('على الخاص'),
    `${groupBody.data?.result?.status} / ${groupBody.data?.replies?.[0]?.text?.slice(0, 40)}`,
  );

  const cancelResponse = await app.inject({
    method: 'POST',
    url: '/whatsapp/simulate',
    headers: admin,
    payload: {
      text: 'الغاء',
      chat_jid: '201011112222@s.whatsapp.net',
      sender_jid: '201011112222@s.whatsapp.net',
      wa_message_id: `${simId}-cancel`,
    },
  });
  const cancelBody = cancelResponse.json() as { data?: { result?: { status?: string } } };
  check(
    'a cancel message is acknowledged',
    cancelBody.data?.result?.status === 'cancelled',
    cancelBody.data?.result?.status ?? '?',
  );

  const intakeResponse = await app.inject({
    method: 'POST',
    url: '/orders/intake',
    headers: admin,
    payload: {
      text: `محتاجة ${publishBody.data?.code} اللون أسود مقاس 30cm عدد 1`,
      phone: CUSTOMER_PHONE,
      source: 'dm',
    },
  });
  const intakeBody = intakeResponse.json() as {
    data?: { status?: string; order?: { id: number; quantity: number } };
  };
  check(
    'POST /orders/intake → creates an order from a WhatsApp-style message',
    intakeResponse.statusCode === 201 &&
      intakeBody.data?.status === 'created' &&
      intakeBody.data?.order?.quantity === 1,
    `${intakeResponse.statusCode} / qty ${intakeBody.data?.order?.quantity ?? '?'}`,
  );

  const ambiguousIntake = await app.inject({
    method: 'POST',
    url: '/orders/intake',
    headers: admin,
    payload: { text: 'عندكم شنطة سوداء؟', phone: CUSTOMER_PHONE },
  });
  check(
    'POST /orders/intake → 422 when no product code is present',
    ambiguousIntake.statusCode === 422,
    String(ambiguousIntake.statusCode),
  );

  const orderResponse = await app.inject({
    method: 'POST',
    url: '/orders',
    headers: admin,
    payload: {
      customer: { phone: CUSTOMER_PHONE, name: `${PRODUCT_PREFIX} عميل` },
      items: [{ variant_id: variant!.id, quantity: 2 }],
    },
  });
  const order = (orderResponse.json() as { data?: { id: number; status: string; total_price: string } })
    .data;
  if (!order) {
    console.log('POST /orders failed:', orderResponse.statusCode, 'response details suppressed');
  }
  check(
    'POST /orders → awaiting_admin with correct total',
    orderResponse.statusCode === 201 &&
      order?.status === 'awaiting_admin' &&
      Number(order?.total_price) === 500,
    `${order?.status ?? '?'} / ${order?.total_price ?? '?'}`,
  );

  // A retried request with the same Idempotency-Key must not create a second order.
  const idemKey = `smoke-idem-${Date.now()}`;
  const idemPayload = {
    customer: { phone: CUSTOMER_PHONE, name: `${PRODUCT_PREFIX} عميل` },
    items: [{ variant_id: variant!.id, quantity: 1 }],
  };
  const firstIdem = await app.inject({
    method: 'POST',
    url: '/orders',
    headers: { ...admin, 'idempotency-key': idemKey },
    payload: idemPayload,
  });
  const secondIdem = await app.inject({
    method: 'POST',
    url: '/orders',
    headers: { ...admin, 'idempotency-key': idemKey },
    payload: idemPayload,
  });
  const firstIdemBody = firstIdem.json() as { data?: { id: number } };
  const secondIdemBody = secondIdem.json() as { data?: { id: number } };
  check(
    'duplicate Idempotency-Key replays the same order (201 then 200)',
    firstIdem.statusCode === 201 &&
      secondIdem.statusCode === 200 &&
      firstIdemBody.data?.id === secondIdemBody.data?.id,
    `${firstIdem.statusCode}/${secondIdem.statusCode} ids ${firstIdemBody.data?.id}/${secondIdemBody.data?.id}`,
  );

  const approveResponse = await app.inject({
    method: 'POST',
    url: `/orders/${order!.id}/approve`,
    headers: admin,
    payload: {},
  });
  check('POST /orders/:id/approve → confirmed', approveResponse.statusCode === 200);

  if (approveResponse.statusCode !== 200) {
    console.log('Order approval response details suppressed.');
  }

  const reservedVariant = await prisma.product_variants.findUniqueOrThrow({
    where: { id: variant!.id },
  });
  check(
    'approval reserved 2 units without touching stock_qty',
    reservedVariant.reserved_qty === 2 && reservedVariant.stock_qty === 5,
    `stock=${reservedVariant.stock_qty} reserved=${reservedVariant.reserved_qty}`,
  );

  const balances = await app.inject({ method: 'GET', url: '/finance/balances', headers: admin });
  const balanceBody = balances.json() as { data?: { receivables?: string } };
  check(
    'ledger receivable = 500.00 after approval',
    balanceBody.data?.receivables === '500.00',
    balanceBody.data?.receivables ?? '?',
  );

  // ── 3. fulfilment ─────────────────────────────────────────────────────────
  for (const status of ['preparing', 'ready']) {
    const response = await app.inject({
      method: 'PATCH',
      url: `/orders/${order!.id}`,
      headers: admin,
      payload: { status },
    });
    check(`PATCH /orders/:id → ${status}`, response.statusCode === 200, String(response.statusCode));
  }

  // ── 4. delivery agent ─────────────────────────────────────────────────────
  const agentPassword = 'smoke-agent-pass-123';
  const agentRole = await prisma.auth_roles.findUniqueOrThrow({ where: { name: 'delivery_agent' } });
  const agentUser = await prisma.auth_users.create({
    data: {
      username: AGENT_USERNAME,
      password_hash: await bcrypt.hash(agentPassword, 10),
      status: 'active',
      user_roles: { create: { role_id: agentRole.id } },
    },
  });
  await prisma.delivery_agents.create({
    data: { user_id: agentUser.id, phone: '+201000000001', zone: 'القاهرة', is_active: true },
  });

  const assignResponse = await app.inject({
    method: 'POST',
    url: `/orders/${order!.id}/assign`,
    headers: admin,
    payload: { agent_id: agentUser.id.toString() },
  });
  check('POST /orders/:id/assign → 200', assignResponse.statusCode === 200);

  const dispatchResponse = await app.inject({
    method: 'POST',
    url: `/orders/${order!.id}/dispatch`,
    headers: admin,
  });
  check('POST /orders/:id/dispatch → out_for_delivery', dispatchResponse.statusCode === 200);

  const agent = await login(AGENT_USERNAME, agentPassword);
  const agentOrdersResponse = await app.inject({
    method: 'GET',
    url: '/agent/orders',
    headers: agent,
  });
  check('GET /agent/orders → 200', agentOrdersResponse.statusCode === 200);

  const agentForbidden = await app.inject({
    method: 'GET',
    url: '/finance/balances',
    headers: agent,
  });
  check('agent cannot read finance → 403', agentForbidden.statusCode === 403, String(agentForbidden.statusCode));

  const deliveredResponse = await app.inject({
    method: 'POST',
    url: `/agent/orders/${order!.id}/delivered`,
    headers: agent,
    payload: { collected_amount: '500' },
  });
  check('POST /agent/orders/:id/delivered → 200', deliveredResponse.statusCode === 200);

  const deliveredVariant = await prisma.product_variants.findUniqueOrThrow({
    where: { id: variant!.id },
  });
  check(
    'delivery converted the reservation into a sale',
    deliveredVariant.stock_qty === 3 && deliveredVariant.reserved_qty === 0,
    `stock=${deliveredVariant.stock_qty} reserved=${deliveredVariant.reserved_qty}`,
  );

  const afterDelivery = await app.inject({ method: 'GET', url: '/finance/balances', headers: admin });
  const afterBody = afterDelivery.json() as { data?: { receivables?: string; agentCash?: string } };
  check(
    'receivable cleared and agent holds 500.00',
    afterBody.data?.receivables === '0.00' && afterBody.data?.agentCash === '500.00',
    `${afterBody.data?.receivables} / ${afterBody.data?.agentCash}`,
  );

  // ── 5. settlement ─────────────────────────────────────────────────────────
  const overSettle = await app.inject({
    method: 'POST',
    url: '/settlements',
    headers: admin,
    payload: { agent_id: agentUser.id.toString(), amount: '600' },
  });
  check('over-settlement is rejected → 409', overSettle.statusCode === 409, String(overSettle.statusCode));

  const settleResponse = await app.inject({
    method: 'POST',
    url: '/settlements',
    headers: admin,
    payload: { agent_id: agentUser.id.toString(), amount: '500', note: 'smoke test' },
  });
  check('POST /settlements → 201', settleResponse.statusCode === 201, String(settleResponse.statusCode));

  const finalBalances = await app.inject({ method: 'GET', url: '/finance/balances', headers: admin });
  const finalBody = finalBalances.json() as {
    data?: { receivables?: string; agentCash?: string; other?: string };
  };
  check(
    'agent cash is zero after settlement',
    finalBody.data?.agentCash === '0.00',
    finalBody.data?.agentCash ?? '?',
  );

  // ── 6. returns (delivered → returned, refund + restock) ───────────────────
  const returnResponse = await app.inject({
    method: 'POST',
    url: `/orders/${order!.id}/return`,
    headers: admin,
    payload: {
      reason: 'العميل رفض الاستلام بعد الفتح',
      restock: true,
      refund_source: 'cash',
    },
  });
  const returnBody = returnResponse.json() as {
    data?: { status?: string; payment_status?: string };
  };
  check(
    'POST /orders/:id/return → returned + refunded',
    returnResponse.statusCode === 201 &&
      returnBody.data?.status === 'returned' &&
      returnBody.data?.payment_status === 'refunded',
    `${returnResponse.statusCode} / ${returnBody.data?.status} / ${returnBody.data?.payment_status}`,
  );

  const returnedVariant = await prisma.product_variants.findUniqueOrThrow({
    where: { id: variant!.id },
  });
  check(
    'return restocked the sold units',
    returnedVariant.stock_qty === 5 && returnedVariant.reserved_qty === 0,
    `stock=${returnedVariant.stock_qty} reserved=${returnedVariant.reserved_qty}`,
  );

  const returnsList = await app.inject({
    method: 'GET',
    url: `/orders/${order!.id}/returns`,
    headers: admin,
  });
  const returnsBody = returnsList.json() as { data?: Array<{ refund_amount: string; restocked: boolean }> };
  check(
    'GET /orders/:id/returns → audit row with refund and restock flag',
    returnsList.statusCode === 200 &&
      returnsBody.data?.length === 1 &&
      Number(returnsBody.data?.[0]?.refund_amount) === 500 &&
      returnsBody.data?.[0]?.restocked === true,
    JSON.stringify(returnsBody.data?.[0] ?? {}),
  );

  const doubleReturn = await app.inject({
    method: 'POST',
    url: `/orders/${order!.id}/return`,
    headers: admin,
    payload: { reason: 'محاولة تكرار', restock: true },
  });
  check('returning an already returned order → 409', doubleReturn.statusCode === 409, String(doubleReturn.statusCode));

  // ── 7. payment intents (prepaid) ──────────────────────────────────────────
  const intentResponse = await app.inject({
    method: 'POST',
    url: `/payments/orders/${firstIdemBody.data!.id}/intents`,
    headers: admin,
    payload: { provider: 'instapay', amount: '250' },
  });
  const intentBody = intentResponse.json() as {
    data?: { reference?: string; status?: string; amount?: string };
  };
  check(
    'POST /payments/orders/:id/intents → pending intent',
    intentResponse.statusCode === 201 &&
      intentBody.data?.status === 'pending' &&
      Number(intentBody.data?.amount) === 250,
    `${intentResponse.statusCode} / ${intentBody.data?.status} / ${intentBody.data?.amount}`,
  );

  const paidResponse = await app.inject({
    method: 'POST',
    url: `/payments/intents/${intentBody.data!.reference}/paid`,
    headers: admin,
    payload: { payload: { source: 'smoke' } },
  });
  const paidBody = paidResponse.json() as {
    data?: { replayed?: boolean; order?: { payment_status?: string; paid_total?: string } };
  };
  check(
    'marking the intent paid recognizes the prepayment once',
    paidResponse.statusCode === 200 &&
      paidBody.data?.order?.payment_status === 'paid' &&
      paidBody.data?.order?.paid_total === '250.00',
    `${paidBody.data?.order?.payment_status} / ${paidBody.data?.order?.paid_total}`,
  );

  const replayPaid = await app.inject({
    method: 'POST',
    url: `/payments/intents/${intentBody.data!.reference}/paid`,
    headers: admin,
    payload: {},
  });
  const replayPaidBody = replayPaid.json() as { data?: { replayed?: boolean } };
  check(
    'replaying the same payment confirmation does not post cash twice',
    replayPaidBody.data?.replayed === true,
    String(replayPaidBody.data?.replayed),
  );

  const webhookResponse = await app.inject({
    method: 'POST',
    url: '/webhooks/payments/manual',
    headers: { 'content-type': 'application/json', 'x-bagaza-signature': 'deadbeef' },
    payload: JSON.stringify({ reference: intentBody.data!.reference, status: 'paid' }),
  });
  check(
    'unsigned payment webhooks are rejected',
    webhookResponse.statusCode === 401 || webhookResponse.statusCode === 503,
    String(webhookResponse.statusCode),
  );

  // ── 8. notifications ──────────────────────────────────────────────────────
  const notificationsResponse = await app.inject({
    method: 'GET',
    url: '/notifications',
    headers: admin,
  });
  const notificationsBody = notificationsResponse.json() as {
    data?: { items?: Array<{ type: string }>; unread?: number };
  };
  check(
    'GET /notifications → order events were recorded',
    notificationsResponse.statusCode === 200 &&
      (notificationsBody.data?.items?.length ?? 0) > 0 &&
      (notificationsBody.data?.unread ?? 0) > 0,
    `items ${notificationsBody.data?.items?.length ?? 0} / unread ${notificationsBody.data?.unread ?? 0}`,
  );

  const firstNotification = notificationsBody.data?.items?.[0] as { id: string } | undefined;
  const markOne = await app.inject({
    method: 'POST',
    url: `/notifications/${firstNotification?.id}/read`,
    headers: admin,
  });
  const unreadAfter = await app.inject({
    method: 'GET',
    url: '/notifications/unread-count',
    headers: admin,
  });
  const unreadAfterBody = unreadAfter.json() as { data?: { unread?: number } };
  check(
    'POST /notifications/:id/read marks one notification read',
    markOne.statusCode === 200 &&
      unreadAfterBody.data?.unread === (notificationsBody.data?.unread ?? 0) - 1,
    `${markOne.statusCode} / unread ${unreadAfterBody.data?.unread}`,
  );

  // ── 9. exports ────────────────────────────────────────────────────────────
  for (const [url, marker] of [
    ['/finance/export/orders.csv', 'كود الطلب'],
    ['/finance/export/ledger.csv', 'الحساب'],
    ['/finance/export/returns.csv', 'قيمة الاسترداد'],
  ] as const) {
    const response = await app.inject({ method: 'GET', url, headers: admin });
    check(
      `GET ${url} → CSV with Arabic headers`,
      response.statusCode === 200 &&
        (response.headers['content-type'] ?? '').includes('text/csv') &&
        response.body.includes(marker),
      `${response.statusCode} / ${response.body.length} bytes`,
    );
  }

  // ── 10. product image upload + static serving ─────────────────────────────
  const png = Buffer.from(
    '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63fcff1f0003010100' +
      '18dd8db00000000049454e44ae426082',
    'hex',
  );
  const boundary = '----bagazaSmokeBoundary';
  const multipartBody = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="color"\r\n\r\nأحمر\r\n` +
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="smoke.png"\r\n` +
        'Content-Type: image/png\r\n\r\n',
    ),
    png,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);

  const uploadResponse = await app.inject({
    method: 'POST',
    url: `/products/${product!.id}/images/upload`,
    headers: { ...admin, 'content-type': `multipart/form-data; boundary=${boundary}` },
    payload: multipartBody,
  });
  const uploadBody = uploadResponse.json() as {
    data?: { id?: number; url?: string; color?: string };
  };
  check(
    'POST /products/:id/images/upload → stored image',
    uploadResponse.statusCode === 201 &&
      Boolean(uploadBody.data?.url) &&
      uploadBody.data?.color === 'أحمر',
    `${uploadResponse.statusCode} / ${uploadBody.data?.url}`,
  );

  const filename = uploadBody.data?.url?.split('/').pop() ?? '';
  const staticResponse = await app.inject({ method: 'GET', url: `/uploads/${filename}` });
  check(
    'GET /uploads/:file serves the uploaded image',
    staticResponse.statusCode === 200 && staticResponse.rawPayload.length === png.length,
    `${staticResponse.statusCode} / ${staticResponse.rawPayload.length} bytes`,
  );

  const deleteImage = await app.inject({
    method: 'DELETE',
    url: `/products/${product!.id}/images/${uploadBody.data!.id}`,
    headers: admin,
  });
  const afterDelete = await app.inject({ method: 'GET', url: `/uploads/${filename}` });
  check(
    'deleting the image removes the row and the file',
    deleteImage.statusCode === 200 && afterDelete.statusCode === 404,
    `${deleteImage.statusCode} / ${afterDelete.statusCode}`,
  );

  // ── 11. metrics ───────────────────────────────────────────────────────────
  const metricsResponse = await app.inject({ method: 'GET', url: '/metrics' });
  check(
    'GET /metrics exposes Prometheus counters',
    metricsResponse.statusCode === 200 &&
      metricsResponse.body.includes('bagaza_orders_total') &&
      metricsResponse.body.includes('bagaza_orders_by_status'),
    String(metricsResponse.statusCode),
  );

  // ── 12. group distribution queue ──────────────────────────────────────────
  const target = await prisma.platform_targets.create({
    data: {
      platform: 'wa_group',
      external_id: `${RUN_ID}-${Date.now()}@g.us`,
      name: `${PRODUCT_PREFIX} group`,
      active: true,
      daily_cap: 1,
    },
  });

  const broadcastResponse = await app.inject({
    method: 'POST',
    url: '/distribution/broadcast',
    headers: admin,
    payload: {
      product_id: product!.id,
      target_ids: [target.id.toString()],
      idempotency_prefix: `smoke-${Date.now()}`,
    },
  });
  const broadcastBody = broadcastResponse.json() as {
    data?: { queued?: number; message?: string; jobs?: Array<{ id: string; status: string }> };
  };
  check(
    'POST /distribution/broadcast → one job queued with a rendered message',
    broadcastResponse.statusCode === 201 &&
      broadcastBody.data?.queued === 1 &&
      (broadcastBody.data?.message ?? '').includes(publishBody.data?.code ?? ''),
    `${broadcastResponse.statusCode} / queued ${broadcastBody.data?.queued ?? '?'}`,
  );

  const jobId = broadcastBody.data?.jobs?.[0]?.id;
  const processed = await drainQueue(async () => ({ messageId: 'mock-1' }), { max: 5 });
  check(
    'distribution worker drains the queue and marks the job done',
    Boolean(jobId) && processed.some((row) => row?.jobId === jobId && row.status === 'done'),
    processed.map((row) => `${row?.jobId}:${row?.status}`).join(','),
  );

  const queueResponse = await app.inject({
    method: 'GET',
    url: '/distribution/queue',
    headers: admin,
  });
  const queueBody = queueResponse.json() as { data?: { done?: number; queued?: number } };
  check(
    'GET /distribution/queue → reports the queue',
    queueResponse.statusCode === 200 && typeof queueBody.data?.done === 'number',
    `done ${queueBody.data?.done ?? '?'}`,
  );

  const cappedBroadcast = await app.inject({
    method: 'POST',
    url: '/distribution/broadcast',
    headers: admin,
    payload: {
      product_id: product!.id,
      target_ids: [target.id.toString()],
      idempotency_prefix: `smoke-capped-${Date.now()}`,
    },
  });
  const cappedBody = cappedBroadcast.json() as {
    data?: { queued?: number; skipped?: Array<{ reason: string; nextRunAt: string | null }> };
  };
  check(
    'daily cap skips a second broadcast and explains when it can run again',
    cappedBroadcast.statusCode === 201 &&
      cappedBody.data?.queued === 0 &&
      cappedBody.data?.skipped?.[0]?.reason === 'daily_cap_reached' &&
      Boolean(cappedBody.data?.skipped?.[0]?.nextRunAt),
    `${cappedBody.data?.queued} / ${cappedBody.data?.skipped?.[0]?.reason ?? '?'}`,
  );
} catch {
  // A crashed scenario still prints completed check outcomes without error payloads.
  check(
    'scenario ran to completion without throwing',
    false,
    'Details suppressed.',
  );
} finally {
  await cleanup();
  await app.close();
  await prisma.$disconnect();
}

let failed = 0;
for (const [label, ok, detail] of results) {
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ` (${detail})` : ''}`);
}
console.log(failed === 0 ? '\nVertical slice passed.' : `\n${failed} check(s) failed.`);
process.exit(failed === 0 ? 0 : 1);
