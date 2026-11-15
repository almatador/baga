/* BAGAZA operations center — vanilla SPA served by the Fastify backend. */
(() => {
  'use strict';

  const TOKEN_KEY = 'bagaza_token';
  const USER_KEY = 'bagaza_user';

  const STATUS_LABELS = {
    draft: 'مسودة',
    needs_info: 'ناقص بيانات',
    awaiting_supplier: 'بانتظار المورد',
    awaiting_admin: 'بانتظار الاعتماد',
    confirmed: 'تم الاعتماد',
    preparing: 'قيد التحضير',
    ready: 'جاهز للتسليم',
    out_for_delivery: 'مع المندوب',
    delivered: 'تم التسليم',
    cancelled: 'ملغي',
    returned: 'مرتجع',
  };

  const PAYMENT_LABELS = {
    unpaid: 'غير مدفوع',
    cod_pending: 'تحصيل معلّق',
    paid: 'مدفوع',
    refunded: 'تم الاسترداد',
  };

  const STATUS_TONE = {
    awaiting_admin: 'warn',
    awaiting_supplier: 'warn',
    confirmed: 'info',
    preparing: 'info',
    ready: 'info',
    out_for_delivery: 'info',
    delivered: 'ok',
    cancelled: 'bad',
    returned: 'bad',
  };

  const state = {
    token: localStorage.getItem(TOKEN_KEY) || '',
    user: safeParse(localStorage.getItem(USER_KEY)) || null,
    view: 'dashboard',
    orders: { page: 1, limit: 20, status: '', q: '', total: 0 },
    products: { page: 1, limit: 20, q: '', total: 0 },
    notificationCount: 0,
    pollTimer: null,
  };

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

  function safeParse(value) {
    try {
      return value ? JSON.parse(value) : null;
    } catch {
      return null;
    }
  }

  function esc(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function money(value) {
    const number = Number(value ?? 0);
    return `${number.toLocaleString('ar-EG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ج.م`;
  }

  function dateTime(value) {
    if (!value) return '—';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '—';
    return date.toLocaleString('ar-EG', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  function statusChip(status) {
    const label = STATUS_LABELS[status] || status || '—';
    const tone = STATUS_TONE[status] || '';
    return `<span class="chip ${tone}">${esc(label)}</span>`;
  }

  function toast(message, bad = false) {
    const node = $('#toast');
    node.textContent = message;
    node.classList.remove('hidden');
    node.classList.toggle('bad', bad);
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => node.classList.add('hidden'), 3500);
  }

  // ── HTTP ────────────────────────────────────────────────────────────────
  async function api(path, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (state.token) headers.Authorization = `Bearer ${state.token}`;
    let payload = options.body;
    if (payload && !(payload instanceof FormData) && typeof payload !== 'string') {
      headers['content-type'] = 'application/json';
      payload = JSON.stringify(payload);
    }

    const response = await fetch(path, {
      method: options.method || 'GET',
      headers,
      body: payload,
    });

    if (response.status === 401) {
      logout(true);
      throw new Error('انتهت الجلسة، سجّل الدخول من جديد');
    }

    const contentType = response.headers.get('content-type') || '';
    const body = contentType.includes('application/json')
      ? await response.json()
      : await response.text();

    if (!response.ok) {
      const message =
        (body && body.error && body.error.message) ||
        (typeof body === 'string' ? body : '') ||
        `فشل الطلب (${response.status})`;
      throw new Error(message);
    }

    return body && body.data !== undefined ? body.data : body;
  }

  // ── Auth ────────────────────────────────────────────────────────────────
  async function login(loginName, password) {
    const headers = { 'content-type': 'application/json' };
    const response = await fetch('/auth/login', {
      method: 'POST',
      headers,
      body: JSON.stringify({ login: loginName, password }),
    });
    const body = await response.json();
    if (!response.ok) {
      throw new Error((body && body.error && body.error.message) || 'بيانات الدخول غير صحيحة');
    }
    state.token = body.data.accessToken;
    state.user = { login: loginName, roles: body.data.roles || [] };
    localStorage.setItem(TOKEN_KEY, state.token);
    localStorage.setItem(USER_KEY, JSON.stringify(state.user));
  }

  function logout(silent = false) {
    state.token = '';
    state.user = null;
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    stopPolling();
    $('#app').classList.add('hidden');
    $('#login').classList.remove('hidden');
    if (!silent) toast('تم تسجيل الخروج');
  }

  function showApp() {
    $('#login').classList.add('hidden');
    $('#app').classList.remove('hidden');
    $('#current-user').textContent = state.user?.login ? `@${state.user.login}` : '';
    setView('dashboard');
    startPolling();
  }

  // ── Navigation ──────────────────────────────────────────────────────────
  function setView(view) {
    state.view = view;
    $$('.nav-item').forEach((item) =>
      item.classList.toggle('active', item.dataset.view === view),
    );
    const titles = {
      dashboard: 'لوحة التحكم',
      orders: 'الطلبات',
      products: 'المنتجات',
      notifications: 'الإشعارات',
      finance: 'المالية',
      whatsapp: 'واتساب',
    };
    $('#page-title').textContent = titles[view] || 'BAGAZA';
    return loadView();
  }

  function loadView() {
    const view = $('#view');
    view.innerHTML = '<p class="empty">جارٍ التحميل…</p>';
    const loaders = {
      dashboard: renderDashboard,
      orders: renderOrders,
      products: renderProducts,
      notifications: renderNotifications,
      finance: renderFinance,
      whatsapp: renderWhatsapp,
    };
    return (loaders[state.view] || renderDashboard)()
      .catch((error) => {
        view.innerHTML = `<div class="panel"><p class="error">${esc(error.message)}</p></div>`;
      });
  }

  // ── Dashboard ───────────────────────────────────────────────────────────
  async function renderDashboard() {
    const summary = await api('/dashboard/summary');
    const pipeline = summary.pipeline || {};
    const today = summary.today || {};
    const cash = summary.money || {};

    const statusRows = Object.entries(summary.byStatus || {})
      .filter(([, count]) => count > 0)
      .map(
        ([status, count]) => `
          <tr>
            <td>${statusChip(status)}</td>
            <td>${esc(count)}</td>
          </tr>`,
      )
      .join('');

    const lowStock = (summary.lowStock || [])
      .map(
        (row) => `
          <tr>
            <td>${esc(row.sku)}</td>
            <td>${esc(row.color)}</td>
            <td><span class="chip ${row.available <= 0 ? 'bad' : 'warn'}">${esc(row.available)}</span></td>
          </tr>`,
      )
      .join('');

    $('#view').innerHTML = `
      <div class="cards">
        <div class="card"><span class="label">طلبات اليوم</span><span class="value">${esc(today.orders ?? 0)}</span></div>
        <div class="card"><span class="label">إيراد اليوم</span><span class="value">${money(today.revenue)}</span></div>
        <div class="card"><span class="label">عملاء جدد</span><span class="value">${esc(today.newCustomers ?? 0)}</span></div>
        <div class="card"><span class="label">بانتظار الاعتماد</span><span class="value">${esc(pipeline.awaitingAdmin ?? 0)}</span></div>
        <div class="card"><span class="label">توصيلات نشطة</span><span class="value">${esc(pipeline.activeDeliveries ?? 0)}</span></div>
        <div class="card"><span class="label">نقدية مع المناديب</span><span class="value">${money(cash.agentCash)}</span></div>
        <div class="card"><span class="label">مستحقات العملاء</span><span class="value">${money(cash.customerReceivables)}</span></div>
      </div>

      <div class="panel">
        <div class="panel-head"><h2>الطلبات حسب الحالة</h2></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>الحالة</th><th>العدد</th></tr></thead>
            <tbody>${statusRows || '<tr><td colspan="2" class="empty">لا توجد بيانات</td></tr>'}</tbody>
          </table>
        </div>
      </div>

      <div class="panel">
        <div class="panel-head"><h2>مخزون منخفض</h2></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>SKU</th><th>اللون</th><th>المتاح</th></tr></thead>
            <tbody>${lowStock || '<tr><td colspan="3" class="empty">كل المخزون في أمان</td></tr>'}</tbody>
          </table>
        </div>
      </div>`;
  }

  // ── Orders ──────────────────────────────────────────────────────────────
  async function renderOrders() {
    const query = new URLSearchParams({
      page: String(state.orders.page),
      limit: String(state.orders.limit),
      sortDir: 'desc',
    });
    if (state.orders.status) query.set('status', state.orders.status);
    if (state.orders.q) query.set('q', state.orders.q);

    const result = await api(`/orders?${query.toString()}`);
    state.orders.total = result.total || 0;

    const rows = (result.items || [])
      .map((order) => {
        const customer = order.customers || {};
        return `
          <tr>
            <td>${esc(order.order_number || order.id)}</td>
            <td>${esc(customer.name || '—')}<br /><span class="muted small">${esc(customer.phone || '')}</span></td>
            <td>${money(order.total_price)}</td>
            <td>${statusChip(order.status)}</td>
            <td><span class="chip ${order.payment_status === 'paid' ? 'ok' : order.payment_status === 'refunded' ? 'bad' : 'warn'}">${esc(PAYMENT_LABELS[order.payment_status] || order.payment_status)}</span></td>
            <td>${dateTime(order.created_at)}</td>
            <td><button class="btn small" data-action="order-detail" data-id="${order.id}">تفاصيل</button></td>
          </tr>`;
      })
      .join('');

    const statusOptions = Object.entries(STATUS_LABELS)
      .map(
        ([value, label]) =>
          `<option value="${value}" ${state.orders.status === value ? 'selected' : ''}>${label}</option>`,
      )
      .join('');

    $('#view').innerHTML = `
      <div class="panel">
        <div class="panel-head">
          <form class="filters" data-form="order-filter">
            <input name="q" placeholder="بحث بالكود / العميل" value="${esc(state.orders.q)}" />
            <select name="status">
              <option value="">كل الحالات</option>
              ${statusOptions}
            </select>
            <button class="btn small primary" type="submit">تصفية</button>
          </form>
          <span class="muted small">${esc(state.orders.total)} طلب</span>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr><th>الكود</th><th>العميل</th><th>الإجمالي</th><th>الحالة</th><th>الدفع</th><th>التاريخ</th><th></th></tr>
            </thead>
            <tbody>${rows || '<tr><td colspan="7" class="empty">لا توجد طلبات</td></tr>'}</tbody>
          </table>
        </div>
        <div class="filters">
          <button class="btn small" data-action="orders-page" data-page="${state.orders.page - 1}" ${state.orders.page <= 1 ? 'disabled' : ''}>السابق</button>
          <span class="muted small">صفحة ${esc(state.orders.page)}</span>
          <button class="btn small" data-action="orders-page" data-page="${state.orders.page + 1}" ${state.orders.page * state.orders.limit >= state.orders.total ? 'disabled' : ''}>التالي</button>
        </div>
      </div>`;
  }

  async function openOrder(id) {
    const order = await api(`/orders/${id}`);
    let agents = [];
    try {
      agents = await api('/deliveries/agents');
    } catch {
      agents = [];
    }
    let intents = [];
    try {
      intents = await api(`/payments/orders/${id}/intents`);
    } catch {
      intents = [];
    }
    let returns = [];
    try {
      returns = await api(`/orders/${id}/returns`);
    } catch {
      returns = [];
    }

    const customer = order.customers || {};
    const items = (order.order_items || [])
      .map((item) => {
        const product = item.product_variants?.products || {};
        return `<tr>
          <td>${esc(product.name || '—')}</td>
          <td>${esc(item.product_variants?.color || '')} ${esc(item.product_variants?.size || '')}</td>
          <td>${esc(item.quantity)}</td>
          <td>${money(item.unit_price)}</td>
          <td>${money(Number(item.unit_price) * item.quantity)}</td>
        </tr>`;
      })
      .join('');

    const address =
      order.address_snapshot && typeof order.address_snapshot === 'object'
        ? order.address_snapshot.address || ''
        : '';

    const history = (order.status_history || [])
      .slice(-12)
      .reverse()
      .map(
        (event) => `<div class="event">
          <span>${esc(event.field)}: ${esc(event.from_value ?? '—')} ← ${esc(event.to_value)}</span>
          <span class="muted small">${dateTime(event.created_at)}</span>
        </div>`,
      )
      .join('');

    const agentOptions = agents
      .map(
        (agent) =>
          `<option value="${agent.user_id}" ${order.deliveries?.agent_id === agent.user_id ? 'selected' : ''}>${esc(agent.users?.username || agent.user_id)} ${agent.zone ? `— ${esc(agent.zone)}` : ''}</option>`,
      )
      .join('');

    const actions = [];
    const status = order.status;
    if (status === 'awaiting_supplier') {
      actions.push('<button class="btn small warning" data-action="order-supplier">طلب تأكيد المورد</button>');
    }
    if (['awaiting_admin', 'awaiting_supplier'].includes(status)) {
      actions.push('<button class="btn small primary" data-action="order-approve">اعتماد</button>');
    }
    if (status === 'confirmed') actions.push('<button class="btn small" data-action="order-advance" data-status="preparing">بدء التحضير</button>');
    if (status === 'preparing') actions.push('<button class="btn small" data-action="order-advance" data-status="ready">جاهز للتسليم</button>');
    if (status === 'ready') {
      actions.push(`
        <select id="agent-select">${agentOptions || '<option value="">لا يوجد مناديب</option>'}</select>
        <button class="btn small" data-action="order-assign">تعيين مندوب</button>
        <button class="btn small info" data-action="order-dispatch">خرج مع المندوب</button>`);
    }
    if (status === 'delivered') {
      actions.push('<button class="btn small danger" data-action="order-return">تسجيل مرتجع</button>');
    }
    if (['awaiting_admin', 'awaiting_supplier', 'confirmed', 'preparing', 'ready', 'out_for_delivery'].includes(status)) {
      actions.push('<button class="btn small danger" data-action="order-cancel">إلغاء الطلب</button>');
    }

    const intentRows = intents
      .map(
        (intent) => `<tr>
          <td>${esc(intent.provider)}</td>
          <td>${money(intent.amount)}</td>
          <td><span class="chip ${intent.status === 'paid' ? 'ok' : intent.status === 'failed' ? 'bad' : 'warn'}">${esc(intent.status)}</span></td>
          <td>${dateTime(intent.created_at)}</td>
          <td>${intent.status === 'pending' ? `<button class="btn small" data-action="intent-paid" data-ref="${esc(intent.reference)}">تأكيد الدفع</button>` : ''}</td>
        </tr>`,
      )
      .join('');

    const returnRows = returns
      .map(
        (row) => `<tr><td>${dateTime(row.created_at)}</td><td>${esc(row.reason)}</td><td>${money(row.refund_amount)}</td><td>${row.restocked ? 'تم' : 'لا'}</td></tr>`,
      )
      .join('');

    $('#modal-body').innerHTML = `
      <h2>${esc(order.order_number || order.id)} ${statusChip(status)}</h2>
      <div class="detail-grid">
        <div class="item"><span>العميل</span><span>${esc(customer.name || '—')}</span></div>
        <div class="item"><span>الموبايل</span><span dir="ltr">${esc(customer.phone || '—')}</span></div>
        <div class="item"><span>الإجمالي</span><span>${money(order.total_price)}</span></div>
        <div class="item"><span>التكلفة</span><span>${money(order.cost_total)}</span></div>
        <div class="item"><span>الدفع</span><span>${esc(PAYMENT_LABELS[order.payment_status] || order.payment_status)} (${esc(order.payment_method)})</span></div>
        <div class="item"><span>حالة المورد</span><span>${esc(order.supplier_status)}</span></div>
        <div class="item"><span>المصدر</span><span>${esc(order.source)}</span></div>
        <div class="item"><span>تاريخ الإنشاء</span><span>${dateTime(order.created_at)}</span></div>
      </div>
      ${address ? `<div class="notice"><strong>العنوان:</strong> ${esc(address)}</div>` : ''}

      <div class="panel">
        <div class="panel-head"><h3>الأصناف</h3></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>المنتج</th><th>اللون / المقاس</th><th>الكمية</th><th>السعر</th><th>الإجمالي</th></tr></thead>
            <tbody>${items || '<tr><td colspan="5" class="empty">لا توجد أصناف</td></tr>'}</tbody>
          </table>
        </div>
      </div>

      <div class="row-actions">${actions.join('')}</div>

      <div class="panel">
        <div class="panel-head">
          <h3>مدفوعات مقدمة</h3>
          <form class="filters" data-form="intent-create">
            <select name="provider">
              <option value="instapay">InstaPay</option>
              <option value="vodafone_cash">فودافون كاش</option>
              <option value="fawry">فوري</option>
              <option value="manual">يدوي</option>
            </select>
            <input name="amount" placeholder="المبلغ" inputmode="decimal" />
            <button class="btn small primary" type="submit">إنشاء رابط دفع</button>
          </form>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>الوسيلة</th><th>المبلغ</th><th>الحالة</th><th>التاريخ</th><th></th></tr></thead>
            <tbody>${intentRows || '<tr><td colspan="5" class="empty">لا توجد مدفوعات مقدمة</td></tr>'}</tbody>
          </table>
        </div>
      </div>

      ${returnRows ? `<div class="panel"><div class="panel-head"><h3>المرتجعات</h3></div><div class="table-wrap"><table><thead><tr><th>التاريخ</th><th>السبب</th><th>المبلغ</th><th>أُعيد للمخزون</th></tr></thead><tbody>${returnRows}</tbody></table></div></div>` : ''}

      <div class="panel">
        <div class="panel-head"><h3>سجل الحالة</h3></div>
        <div class="history">${history || '<p class="empty">لا يوجد سجل</p>'}</div>
      </div>`;

    $('#modal').classList.remove('hidden');
    $('#modal').dataset.orderId = String(id);
  }

  // ── Products ────────────────────────────────────────────────────────────
  async function renderProducts() {
    const query = new URLSearchParams({
      page: String(state.products.page),
      limit: String(state.products.limit),
      sortDir: 'desc',
    });
    if (state.products.q) query.set('q', state.products.q);

    const result = await api(`/products?${query.toString()}`);
    state.products.total = result.total || 0;

    const rows = (result.items || [])
      .map((product) => {
        const images = product.product_images || [];
        return `<tr>
          <td>${esc(product.code || '—')}</td>
          <td>${esc(product.name)}</td>
          <td>${money(product.sell_price)}</td>
          <td>${esc(product.quantity)}</td>
          <td><span class="chip ${product.status === 'active' ? 'ok' : 'warn'}">${esc(product.status)}</span></td>
          <td>${images.length}</td>
          <td>
            <div class="row-actions">
              <button class="btn small" data-action="product-preview" data-id="${product.id}">معاينة النشر</button>
              <label class="btn small ghost" style="cursor:pointer">
                رفع صورة
                <input type="file" accept="image/png,image/jpeg,image/webp" data-action="product-upload" data-id="${product.id}" hidden />
              </label>
            </div>
          </td>
        </tr>`;
      })
      .join('');

    $('#view').innerHTML = `
      <div class="panel">
        <div class="panel-head">
          <form class="filters" data-form="product-filter">
            <input name="q" placeholder="بحث بالاسم" value="${esc(state.products.q)}" />
            <button class="btn small primary" type="submit">بحث</button>
          </form>
          <span class="muted small">${esc(state.products.total)} منتج</span>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>الكود</th><th>الاسم</th><th>السعر</th><th>الكمية</th><th>الحالة</th><th>صور</th><th></th></tr></thead>
            <tbody>${rows || '<tr><td colspan="7" class="empty">لا توجد منتجات</td></tr>'}</tbody>
          </table>
        </div>
        <div class="filters">
          <button class="btn small" data-action="products-page" data-page="${state.products.page - 1}" ${state.products.page <= 1 ? 'disabled' : ''}>السابق</button>
          <span class="muted small">صفحة ${esc(state.products.page)}</span>
          <button class="btn small" data-action="products-page" data-page="${state.products.page + 1}" ${state.products.page * state.products.limit >= state.products.total ? 'disabled' : ''}>التالي</button>
        </div>
      </div>`;
  }

  async function previewProduct(id) {
    const preview = await api(`/products/${id}/publish`, { method: 'POST', body: { dry_run: true } });
    $('#modal-body').innerHTML = `
      <h2>معاينة نشر ${esc(preview.code)}</h2>
      <div class="notice">${esc(preview.message)}</div>
      <div class="detail-grid">
        ${(preview.images || []).map((url) => `<div class="item"><img src="${esc(url)}" alt="" style="width:100%;border-radius:8px" /></div>`).join('') || '<p class="muted">لا توجد صور — ارفع صورة قبل النشر.</p>'}
      </div>
      <p class="muted small">هذه معاينة فقط. النشر الفعلي يتم من خلال التوزيع على جروبات واتساب.</p>`;
    $('#modal').classList.remove('hidden');
  }

  // ── Notifications ───────────────────────────────────────────────────────
  async function renderNotifications() {
    const result = await api('/notifications?limit=100');
    state.notificationCount = result.unread || 0;
    updateBadge();

    const items = (result.items || [])
      .map(
        (item) => `<div class="card" style="border-color:${item.read_at ? 'var(--border)' : 'rgba(56,189,248,0.45)'}">
          <div class="panel-head">
            <strong>${esc(item.title)}</strong>
            <span class="muted small">${dateTime(item.created_at)}</span>
          </div>
          <p class="muted">${esc(item.body || '')}</p>
          <div class="filters">
            <span class="chip ${item.read_at ? '' : 'info'}">${esc(item.type)}</span>
            ${item.read_at ? '' : `<button class="btn small" data-action="notif-read" data-id="${item.id}">تم القراءة</button>`}
          </div>
        </div>`,
      )
      .join('');

    $('#view').innerHTML = `
      <div class="panel">
        <div class="panel-head">
          <h2>الإشعارات</h2>
          <button class="btn small" data-action="notif-read-all">قراءة الكل</button>
        </div>
        <div style="display:grid;gap:12px">${items || '<p class="empty">لا توجد إشعارات</p>'}</div>
      </div>`;
  }

  function updateBadge() {
    const badge = $('#nav-badge');
    badge.textContent = String(state.notificationCount);
    badge.classList.toggle('hidden', state.notificationCount <= 0);
  }

  async function refreshUnread() {
    if (!state.token) return;
    try {
      const result = await api('/notifications/unread-count');
      state.notificationCount = result.unread || 0;
      updateBadge();
    } catch {
      /* polling must never break the UI */
    }
  }

  function startPolling() {
    stopPolling();
    refreshUnread();
    state.pollTimer = setInterval(refreshUnread, 30_000);
  }

  function stopPolling() {
    if (state.pollTimer) clearInterval(state.pollTimer);
    state.pollTimer = null;
  }

  // ── Finance ─────────────────────────────────────────────────────────────
  async function renderFinance() {
    const [balances, ledger] = await Promise.all([
      api('/finance/balances'),
      api('/finance/ledger?limit=25').catch(() => ({ items: [] })),
    ]);

    const accounts = (balances.accounts || [])
      .slice(0, 30)
      .map(
        (row) => `<tr><td dir="ltr">${esc(row.account)}</td><td>${money(row.balance)}</td></tr>`,
      )
      .join('');

    const entries = (ledger.items || [])
      .map(
        (entry) => `<tr>
          <td>${dateTime(entry.created_at)}</td>
          <td dir="ltr">${esc(entry.account)}</td>
          <td>${money(entry.debit)}</td>
          <td>${money(entry.credit)}</td>
          <td>${esc(entry.ref_type)}#${esc(entry.ref_id)}</td>
        </tr>`,
      )
      .join('');

    $('#view').innerHTML = `
      <div class="cards">
        <div class="card"><span class="label">مستحقات العملاء</span><span class="value">${money(balances.receivables)}</span></div>
        <div class="card"><span class="label">مستحقات الموردين</span><span class="value">${money(balances.payables)}</span></div>
        <div class="card"><span class="label">نقدية مع المناديب</span><span class="value">${money(balances.agentCash)}</span></div>
        <div class="card"><span class="label">أرصدة أخرى</span><span class="value">${money(balances.other)}</span></div>
      </div>

      <div class="panel">
        <div class="panel-head">
          <h2>تصدير البيانات</h2>
          <div class="filters">
            <button class="btn small" data-action="export" data-url="/finance/export/orders.csv">تصدير الطلبات</button>
            <button class="btn small" data-action="export" data-url="/finance/export/ledger.csv">تصدير القيود</button>
            <button class="btn small" data-action="export" data-url="/finance/export/returns.csv">تصدير المرتجعات</button>
          </div>
        </div>
      </div>

      <div class="panel">
        <div class="panel-head"><h2>أرصدة الحسابات</h2></div>
        <div class="table-wrap">
          <table><thead><tr><th>الحساب</th><th>الرصيد</th></tr></thead>
          <tbody>${accounts || '<tr><td colspan="2" class="empty">لا توجد أرصدة</td></tr>'}</tbody></table>
        </div>
      </div>

      <div class="panel">
        <div class="panel-head"><h2>آخر القيود</h2></div>
        <div class="table-wrap">
          <table><thead><tr><th>التاريخ</th><th>الحساب</th><th>مدين</th><th>دائن</th><th>المرجع</th></tr></thead>
          <tbody>${entries || '<tr><td colspan="5" class="empty">لا توجد قيود</td></tr>'}</tbody></table>
        </div>
      </div>`;
  }

  async function downloadCsv(url) {
    const response = await fetch(url, { headers: { Authorization: `Bearer ${state.token}` } });
    if (!response.ok) throw new Error('تعذر تصدير الملف');
    const blob = await response.blob();
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = url.split('/').pop() || 'export.csv';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(link.href);
  }

  // ── WhatsApp ────────────────────────────────────────────────────────────
  async function renderWhatsapp() {
    const events = await api('/whatsapp/events?limit=25').catch(() => ({ items: [] }));

    const rows = (events.items || [])
      .map((event) => {
        const payload = event.payload || {};
        return `<tr>
          <td>${dateTime(event.created_at)}</td>
          <td><span class="chip ${event.direction === 'in' ? 'info' : ''}">${esc(event.direction)}</span></td>
          <td dir="ltr">${esc(event.sender_jid)}</td>
          <td>${esc(String(payload.text || '').slice(0, 80))}</td>
          <td>${event.error ? `<span class="chip bad">${esc(String(event.error).slice(0, 40))}</span>` : event.processed_at ? '<span class="chip ok">تم</span>' : '<span class="chip warn">معلّق</span>'}</td>
        </tr>`;
      })
      .join('');

    $('#view').innerHTML = `
      <div class="panel">
        <div class="panel-head"><h2>محاكاة رسالة واتساب</h2></div>
        <form data-form="whatsapp-simulate" style="display:grid;gap:12px">
          <label>نص الرسالة
            <textarea name="text" rows="3" placeholder="مثال: عايزة BGZ-P1 أسود مقاس M" required></textarea>
          </label>
          <div class="filters">
            <label style="flex:1">رقم المرسل
              <input name="phone" value="201000000000" dir="ltr" />
            </label>
            <label style="align-self:end;display:flex;gap:8px;align-items:center">
              <input type="checkbox" name="is_group" style="width:auto" /> رسالة من جروب
            </label>
            <button class="btn primary" type="submit" style="align-self:end">إرسال</button>
          </div>
        </form>
        <div id="simulate-result"></div>
      </div>

      <div class="panel">
        <div class="panel-head"><h2>آخر أحداث واتساب</h2></div>
        <div class="table-wrap">
          <table><thead><tr><th>التاريخ</th><th>الاتجاه</th><th>المرسل</th><th>النص</th><th>الحالة</th></tr></thead>
          <tbody>${rows || '<tr><td colspan="5" class="empty">لا توجد أحداث</td></tr>'}</tbody></table>
        </div>
      </div>`;
  }

  // ── Actions ─────────────────────────────────────────────────────────────
  const modalOrderId = () => Number($('#modal').dataset.orderId || 0);

  async function handleAction(action, node) {
    switch (action) {
      case 'order-detail':
        return openOrder(Number(node.dataset.id));
      case 'orders-page':
        state.orders.page = Math.max(1, Number(node.dataset.page));
        return renderOrders();
      case 'products-page':
        state.products.page = Math.max(1, Number(node.dataset.page));
        return renderProducts();
      case 'order-approve': {
        await api(`/orders/${modalOrderId()}/approve`, { method: 'POST', body: {} });
        toast('تم اعتماد الطلب');
        return openOrder(modalOrderId()).then(loadView);
      }
      case 'order-cancel': {
        const reason = prompt('سبب الإلغاء:');
        if (!reason) return;
        await api(`/orders/${modalOrderId()}/cancel`, { method: 'POST', body: { reason } });
        toast('تم إلغاء الطلب');
        return openOrder(modalOrderId()).then(loadView);
      }
      case 'order-advance': {
        await api(`/orders/${modalOrderId()}`, {
          method: 'PATCH',
          body: { status: node.dataset.status },
        });
        toast('تم تحديث الحالة');
        return openOrder(modalOrderId()).then(loadView);
      }
      case 'order-assign': {
        const agentId = $('#agent-select')?.value;
        if (!agentId) return toast('اختر مندوبًا أولًا', true);
        await api(`/orders/${modalOrderId()}/assign`, {
          method: 'POST',
          body: { agent_id: agentId },
        });
        toast('تم تعيين المندوب');
        return openOrder(modalOrderId());
      }
      case 'order-dispatch': {
        await api(`/orders/${modalOrderId()}/dispatch`, { method: 'POST', body: {} });
        toast('الطلب خرج مع المندوب');
        return openOrder(modalOrderId()).then(loadView);
      }
      case 'order-supplier': {
        await api(`/orders/${modalOrderId()}/supplier-request`, {
          method: 'POST',
          body: {},
        });
        toast('تم إنشاء طلب تأكيد المورد');
        return openOrder(modalOrderId());
      }
      case 'order-return': {
        const reason = prompt('سبب المرتجع:');
        if (!reason) return;
        const restock = confirm('هل تريد إرجاع الأصناف إلى المخزون؟');
        await api(`/orders/${modalOrderId()}/return`, {
          method: 'POST',
          body: { reason, restock, refund_source: 'agent' },
        });
        toast('تم تسجيل المرتجع');
        return openOrder(modalOrderId()).then(loadView);
      }
      case 'intent-paid': {
        await api(`/payments/intents/${encodeURIComponent(node.dataset.ref)}/paid`, {
          method: 'POST',
          body: {},
        });
        toast('تم تأكيد الدفع');
        return openOrder(modalOrderId()).then(loadView);
      }
      case 'notif-read': {
        await api(`/notifications/${node.dataset.id}/read`, { method: 'POST', body: {} });
        return renderNotifications();
      }
      case 'notif-read-all': {
        await api('/notifications/read-all', { method: 'POST', body: {} });
        toast('تم تعليم كل الإشعارات كمقروءة');
        return renderNotifications();
      }
      case 'export':
        await downloadCsv(node.dataset.url);
        toast('تم تنزيل الملف');
        return;
      default:
        return;
    }
  }

  async function handleForm(form) {
    const kind = form.dataset.form;
    const data = Object.fromEntries(new FormData(form).entries());

    if (kind === 'order-filter') {
      state.orders.q = String(data.q || '').trim();
      state.orders.status = String(data.status || '');
      state.orders.page = 1;
      return renderOrders();
    }

    if (kind === 'product-filter') {
      state.products.q = String(data.q || '').trim();
      state.products.page = 1;
      return renderProducts();
    }

    if (kind === 'intent-create') {
      await api(`/payments/orders/${modalOrderId()}/intents`, {
        method: 'POST',
        body: {
          provider: data.provider,
          amount: data.amount ? String(data.amount) : null,
        },
      });
      toast('تم إنشاء طلب دفع');
      return openOrder(modalOrderId());
    }

    if (kind === 'whatsapp-simulate') {
      const phone = String(data.phone || '').replace(/\D/g, '');
      const isGroup = data.is_group === 'on';
      const jid = isGroup ? '120363000000000000@g.us' : `${phone}@s.whatsapp.net`;
      const result = await api('/whatsapp/simulate', {
        method: 'POST',
        body: {
          text: data.text,
          chat_jid: jid,
          sender_jid: `${phone}@s.whatsapp.net`,
          is_group: isGroup,
        },
      });
      const replies = (result.replies || []).map((reply) => esc(reply.text)).join('\n\n');
      $('#simulate-result').innerHTML = `
        <div class="notice"><strong>النتيجة:</strong> ${esc(result.result?.status || '—')}
${replies ? `\n\n${replies}` : ''}</div>`;
      toast('تمت المحاكاة');
      return;
    }
  }

  // ── Event wiring ────────────────────────────────────────────────────────
  document.addEventListener('click', async (event) => {
    const nav = event.target.closest('.nav-item');
    if (nav) {
      setView(nav.dataset.view);
      return;
    }

    const actionNode = event.target.closest('[data-action]');
    if (!actionNode) return;
    if (actionNode.tagName === 'INPUT') return; // file input is handled on change

    try {
      await handleAction(actionNode.dataset.action, actionNode);
    } catch (error) {
      toast(error.message, true);
    }
  });

  document.addEventListener('change', async (event) => {
    const input = event.target.closest('input[data-action="product-upload"]');
    if (!input || !input.files?.[0]) return;

    try {
      const form = new FormData();
      form.append('file', input.files[0]);
      await api(`/products/${input.dataset.id}/images/upload`, { method: 'POST', body: form });
      toast('تم رفع الصورة');
      await renderProducts();
    } catch (error) {
      toast(error.message, true);
    } finally {
      input.value = '';
    }
  });

  document.addEventListener('submit', async (event) => {
    const form = event.target.closest('[data-form]');
    if (!form) return;
    event.preventDefault();
    try {
      await handleForm(form);
    } catch (error) {
      toast(error.message, true);
    }
  });

  $('#login-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = event.target.querySelector('button[type="submit"]');
    button.disabled = true;
    $('#login-error').textContent = '';
    try {
      await login($('#login-username').value.trim(), $('#login-password').value);
      showApp();
    } catch (error) {
      $('#login-error').textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });

  $('#logout').addEventListener('click', () => logout());

  $('#refresh').addEventListener('click', () => loadView());

  $('#modal-close').addEventListener('click', () => $('#modal').classList.add('hidden'));

  $('#modal').addEventListener('click', (event) => {
    if (event.target === $('#modal')) $('#modal').classList.add('hidden');
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') $('#modal').classList.add('hidden');
  });

  // ── Boot ────────────────────────────────────────────────────────────────
  if (state.token) {
    api('/auth/me')
      .then((me) => {
        state.user = { login: me.username || state.user?.login, roles: me.roles || [] };
        localStorage.setItem(USER_KEY, JSON.stringify(state.user));
        showApp();
      })
      .catch(() => {
        logout(true);
      });
  }
})();
