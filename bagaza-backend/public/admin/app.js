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

  const RECORD_STATUS_LABELS = {
    active: 'نشط',
    inactive: 'غير نشط',
    disabled: 'معطّل',
    locked: 'مقفل',
    draft: 'مسودة',
    archived: 'مؤرشف',
    sent: 'تم الإرسال',
    pending: 'في الانتظار',
    failed: 'فشل',
    queued: 'في الطابور',
    done: 'منتهي',
    skipped: 'متخطى',
    connected: 'متصل',
    connecting: 'جارٍ الاتصال',
    disconnected: 'غير متصل',
  };

  const NOTIFICATION_TYPE_LABELS = {
    order_created: 'طلب جديد',
    order_returned: 'مرتجع',
    delivery_failed: 'تعذر توصيل',
    supplier_unavailable: 'المورد غير متاح',
    payment_received: 'دفعة مستلمة',
    intake_failed: 'فشل استقبال طلب',
    system: 'نظام',
  };

  const DELIVERY_LABELS = {
    assigned: 'مسند',
    picked_up: 'تم الاستلام',
    out_for_delivery: 'في الطريق',
    delivered: 'تم التسليم',
    failed: 'تعذر التسليم',
    cancelled: 'ملغي',
  };

  function recordStatus(status) {
    return RECORD_STATUS_LABELS[status] || status;
  }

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
    customers: { q: '' },
    suppliers: { q: '' },
    notificationCount: 0,
    pollTimer: null,
    permissions: [],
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
    const label =
      STATUS_LABELS[status] || DELIVERY_LABELS[status] || recordStatus(status) || '—';
    const tone = STATUS_TONE[status] || (status === 'delivered' || status === 'paid' ? 'ok' : '');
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

  async function showApp(me = null) {
    me = me || (await api('/auth/me'));
    state.permissions = me.permissions || [];
    state.user = { login: me.username || state.user?.login, roles: me.roles || [], permissions: state.permissions };
    localStorage.setItem(USER_KEY, JSON.stringify(state.user));
    $('#login').classList.add('hidden');
    $('#app').classList.remove('hidden');
    $('#current-user').textContent = state.user?.login ? `@${state.user.login}` : '';
    const viewPermissions = {
      dashboard: 'analytics.read', analytics: 'analytics.read', orders: 'orders.read',
      products: 'products.read', customers: 'customers.read', inventory: 'inventory.read',
      suppliers: 'suppliers.read', deliveries: 'deliveries.manage', agent: 'deliveries.read',
      whatsapp: 'whatsapp.read', distribution: 'distribution.read', finance: 'finance.read',
      notifications: 'notifications.read', users: 'users.manage',
    };
    const isAgent = (state.user.roles || []).some((role) =>
      ['delivery_agent', 'agent'].includes(role),
    );
    $$('.nav-item').forEach((item) => {
      const view = item.dataset.view;
      // The courier portal is personal; admins have the full deliveries screen.
      const allowed = can(viewPermissions[view]) && (view !== 'agent' || isAgent);
      item.classList.toggle('hidden', !allowed);
    });
    const firstView = $$('.nav-item').find((item) => !item.classList.contains('hidden'))?.dataset.view || 'dashboard';
    setView(can(viewPermissions.dashboard) ? 'dashboard' : firstView);
    startPolling();
  }

  function can(permission) {
    return state.permissions.includes(permission);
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
      customers: 'العملاء',
      inventory: 'المخزون',
      suppliers: 'الموردون',
      deliveries: 'التوصيل والمندوبون',
      distribution: 'التوزيع',
      analytics: 'التحليلات',
      users: 'المستخدمون',
      agent: 'مهامي كمندوب',
      notifications: 'الإشعارات',
      finance: 'المالية',
      whatsapp: 'واتساب',
    };
    $('#page-title').textContent = titles[view] || 'BAGAZA';
    return loadView();
  }

  let renderChain = Promise.resolve();
  let renderToken = 0;

  function loadView() {
    const view = $('#view');
    const name = state.view;
    const token = ++renderToken;
    view.innerHTML = '<p class="empty">جارٍ التحميل…</p>';
    const loaders = {
      dashboard: renderDashboard,
      orders: renderOrders,
      products: renderProducts,
      customers: renderCustomers,
      inventory: renderInventory,
      suppliers: renderSuppliers,
      deliveries: renderDeliveries,
      distribution: renderDistribution,
      analytics: renderAnalytics,
      users: renderUsers,
      agent: renderAgentPortal,
      notifications: renderNotifications,
      finance: renderFinance,
      whatsapp: renderWhatsapp,
    };

    // Render one view at a time and drop views the user has already left.
    // Without this, a slow request can overwrite the screen with stale HTML.
    const run = async () => {
      if (token !== renderToken) return;
      try {
        await (loaders[name] || renderDashboard)();
      } catch (error) {
        if (token === renderToken) {
          view.innerHTML = `<div class="panel"><p class="error">${esc(error.message)}</p></div>`;
        }
      }
    };

    renderChain = renderChain.then(run, run);
    return renderChain;
  }

  // ── Dashboard ───────────────────────────────────────────────────────────
  async function renderDashboard() {
    const [summary, trend, recent] = await Promise.all([
      api('/dashboard/summary'),
      api('/dashboard/trend?days=14').catch(() => null),
      api('/orders?page=1&limit=6&sortDir=desc').catch(() => ({ items: [] })),
    ]);

    const pipeline = summary.pipeline || {};
    const today = summary.today || {};
    const cash = summary.money || {};
    const points = trend?.points || [];

    const statuses = Object.entries(summary.byStatus || {}).filter(([, count]) => count > 0);
    const statusTotal = statuses.reduce((total, [, count]) => total + count, 0);
    const statusRows = statuses
      .map(
        ([status, count]) => `
          <tr>
            <td>${statusChip(status)}</td>
            <td><strong>${esc(count)}</strong></td>
            <td><div class="meter"><span style="width:${statusTotal ? Math.round((count / statusTotal) * 100) : 0}%"></span></div></td>
          </tr>`,
      )
      .join('');

    const lowStock = (summary.lowStock || [])
      .slice(0, 6)
      .map(
        (row) => `
          <tr>
            <td>${esc(row.sku)}<small class="table-sub">${esc(row.color)}</small></td>
            <td><span class="chip ${row.available <= 0 ? 'bad' : 'warn'}">${esc(row.available)}</span></td>
          </tr>`,
      )
      .join('');

    const recentRows = (recent.items || [])
      .map((order) => {
        const customer = order.customers || {};
        return `<tr>
          <td>${esc(order.order_number || order.id)}</td>
          <td>${esc(customer.name || '—')}<small class="table-sub">${esc(customer.phone || '')}</small></td>
          <td>${statusChip(order.status)}</td>
          <td><strong>${money(order.total_price)}</strong></td>
        </tr>`;
      })
      .join('');

    const cards = [
      ['طلبات اليوم', esc(today.orders ?? 0), 'منذ بداية اليوم', 'teal', '◫'],
      ['قيمة طلبات اليوم', money(today.revenue), 'قبل الإلغاء والمرتجعات', 'gold', '◈'],
      ['بانتظار الاعتماد', esc(pipeline.awaitingAdmin ?? 0), 'تحتاج قرارك الآن', 'amber', '◉'],
      ['توصيلات نشطة', esc(pipeline.activeDeliveries ?? 0), 'على الطريق أو مسندة', 'blue', '↗'],
    ]
      .map(
        ([label, value, hint, tone, icon]) => `
        <article class="metric-card ${tone}">
          <div class="metric-top"><span>${label}</span><i class="metric-icon">${icon}</i></div>
          <strong>${value}</strong>
          <small>${hint}</small>
        </article>`,
      )
      .join('');

    const flow = [
      ['بانتظار المورد', pipeline.awaitingSupplier ?? 0],
      ['بانتظار الاعتماد', pipeline.awaitingAdmin ?? 0],
      ['تم الاعتماد', summary.byStatus?.confirmed ?? 0],
      ['قيد التجهيز', summary.byStatus?.preparing ?? 0],
      ['جاهز', summary.byStatus?.ready ?? 0],
      ['مع المندوب', summary.byStatus?.out_for_delivery ?? 0],
    ]
      .map(
        ([label, count], index) => `
        <div class="flow-step ${count ? 'has-work' : ''}">
          <span class="flow-index">${index + 1}</span>
          <strong>${esc(count)}</strong>
          <span>${label}</span>
        </div>
        ${index < 5 ? '<span class="flow-arrow" aria-hidden="true">←</span>' : ''}`,
      )
      .join('');

    const quickActions = [
      ['orders', 'مراجعة الطلبات', 'طلبات اليوم ومسار الاعتماد', '▤'],
      ['products', 'إدارة المنتجات', 'الكتالوج والصور والنشر', '◇'],
      ['inventory', 'فحص المخزون', 'المتاح والمحجوز', '▦'],
      ['whatsapp', 'مركز واتساب', 'المحادثات والبوت', '◌'],
    ]
      .map(
        ([view, title, hint, icon]) => `
        <button class="quick-action" data-view="${view}">
          <span class="quick-icon">${icon}</span>
          <span>${title}</span>
          <small>${hint}</small>
          <b>←</b>
        </button>`,
      )
      .join('');

    $('#view').innerHTML = `
      <section class="welcome-row">
        <div>
          <span class="eyebrow">BAGAZA · ${dateTime(new Date())}</span>
          <h2>أهلًا بعودتك${state.user?.login ? `، ${esc(state.user.login)}` : ''} <span class="wave">✦</span></h2>
          <p class="muted">مركز العمليات لحظة بلحظة — طلبات، مخزون، وتحصيل.</p>
        </div>
        <div class="welcome-actions">
          <button class="btn ghost" data-view="analytics">التحليلات</button>
          <button class="btn primary" data-view="orders">افتح الطلبات <span aria-hidden="true">←</span></button>
        </div>
      </section>

      <section class="hero-grid">
        <article class="hero-panel">
          <div class="hero-head">
            <div>
              <span class="eyebrow">إيراد اليوم</span>
              <div class="hero-value">${money(today.revenue)}</div>
            </div>
            <span class="hero-badge">${esc(today.orders ?? 0)} طلب اليوم</span>
          </div>
          <div class="hero-sub">
            <span>آخر 14 يوم</span>
            <strong>${esc(trend?.totalOrders ?? 0)} طلب</strong>
            <span class="hero-dot"></span>
            <strong>${money(trend?.totalRevenue ?? 0)}</strong>
          </div>
          ${buildTrendChart(points)}
          <div class="chart-foot">
            <span><i class="legend-line"></i> عدد الطلبات اليومية</span>
            <span class="muted">${esc(points[0]?.date || '')} ← ${esc(points[points.length - 1]?.date || '')}</span>
          </div>
        </article>

        <aside class="hero-side">
          <article class="side-card">
            <span class="eyebrow">نبض التشغيل</span>
            <div class="pulse-row"><span>طلبات نشطة</span><strong>${esc(pipeline.totalActive ?? 0)}</strong></div>
            <div class="pulse-row"><span>عملاء جدد اليوم</span><strong>${esc(today.newCustomers ?? 0)}</strong></div>
            <div class="pulse-row"><span>نقدية لدى المندوبين</span><strong>${money(cash.agentCash)}</strong></div>
            <div class="pulse-row"><span>مستحقات العملاء</span><strong>${money(cash.customerReceivables)}</strong></div>
          </article>
          <article class="side-card accent-card">
            <span class="eyebrow">موقف يحتاجك</span>
            <strong>${esc(pipeline.awaitingAdmin ?? 0)} طلب بانتظار الاعتماد</strong>
            <p class="muted small">راجع الطلبات واعتمدها لتبدأ دورة التجهيز والتوصيل.</p>
            <button class="btn small primary" data-view="orders">اذهب للمراجعة ←</button>
          </article>
        </aside>
      </section>

      <section class="metric-grid">${cards}</section>

      <section class="panel flow-panel">
        <div class="panel-head">
          <div><span class="eyebrow">خط الإنتاج</span><h2>مسار الطلب من المورد للعميل</h2></div>
          <span class="subtle-count">${esc(pipeline.totalActive ?? 0)} طلب نشط</span>
        </div>
        <div class="flow">${flow}</div>
      </section>

      <section class="dashboard-grid">
        <article class="panel">
          <div class="panel-head">
            <div><span class="eyebrow">آخر الحركة</span><h2>أحدث الطلبات</h2></div>
            <button class="text-link" data-view="orders">كل الطلبات ←</button>
          </div>
          <div class="table-wrap">
            <table><thead><tr><th>الطلب</th><th>العميل</th><th>الحالة</th><th>القيمة</th></tr></thead>
            <tbody>${recentRows || '<tr><td colspan="4" class="empty">لا توجد طلبات بعد</td></tr>'}</tbody></table>
          </div>
        </article>
        <article class="panel">
          <div class="panel-head">
            <div><span class="eyebrow">تنبيه المخزون</span><h2>أصناف منخفضة</h2></div>
            <button class="text-link" data-view="inventory">المخزون ←</button>
          </div>
          <div class="table-wrap">
            <table><thead><tr><th>الصنف</th><th>المتاح</th></tr></thead>
            <tbody>${lowStock || '<tr><td colspan="2" class="empty">كل الأصناف في أمان</td></tr>'}</tbody></table>
          </div>
        </article>
      </section>

      <section class="panel quick-panel">
        <div class="panel-head"><div><span class="eyebrow">اختصارات</span><h2>إلى أين الآن؟</h2></div></div>
        <div class="quick-grid">${quickActions}</div>
      </section>`;
  }

  function buildTrendChart(points) {
    if (!points.length) {
      return '<div class="chart-empty">لا توجد حركة كافية لرسم الاتجاه بعد</div>';
    }

    const peak = Math.max(...points.map((point) => Number(point.orders) || 0));
    if (peak === 0) {
      return '<div class="chart-empty">لا توجد طلبات في هذه الفترة بعد — أول طلب سيظهر هنا فورًا.</div>';
    }

    const width = 760;
    const height = 220;
    const pad = 18;
    const bottom = height - 26;
    const max = Math.max(peak, 4);
    const step = points.length > 1 ? (width - pad * 2) / (points.length - 1) : 0;
    const coords = points.map((point, index) => ({
      x: pad + index * step,
      y: bottom - ((Number(point.orders) || 0) / max) * (bottom - pad),
      point,
    }));

    const line = coords
      .map((coord, index) => `${index ? 'L' : 'M'}${coord.x.toFixed(1)},${coord.y.toFixed(1)}`)
      .join(' ');
    const area = `${line} L${coords[coords.length - 1].x.toFixed(1)},${bottom} L${coords[0].x.toFixed(1)},${bottom} Z`;
    const grid = [0, 0.25, 0.5, 0.75, 1]
      .map((ratio) => {
        const y = pad + (bottom - pad) * ratio;
        return `<line x1="${pad}" y1="${y}" x2="${width - pad}" y2="${y}" class="trend-grid-line" />`;
      })
      .join('');
    const labelEvery = Math.max(1, Math.ceil(points.length / 7));
    const labels = coords
      .map((coord, index) => {
        if (index % labelEvery !== 0 && index !== coords.length - 1) return '';
        return `<text x="${coord.x}" y="${height - 6}" text-anchor="middle" class="trend-label">${esc(String(coord.point.date).slice(5).replace('-', '/'))}</text>`;
      })
      .join('');
    const dots = coords
      .map(
        (coord) =>
          `<circle cx="${coord.x}" cy="${coord.y}" r="${coord === coords[coords.length - 1] ? 4 : 2.4}" class="trend-dot"><title>${esc(coord.point.date)} · ${esc(coord.point.orders)} طلب · ${money(coord.point.revenue)}</title></circle>`,
      )
      .join('');

    return `<div class="trend-wrap">
      <svg class="trend-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="اتجاه الطلبات آخر ${points.length} يوم">
        <defs>
          <linearGradient id="trend-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#e2bd6a" stop-opacity=".38" />
            <stop offset="100%" stop-color="#e2bd6a" stop-opacity="0" />
          </linearGradient>
          <linearGradient id="trend-line" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stop-color="#37c99a" />
            <stop offset="100%" stop-color="#f2d48a" />
          </linearGradient>
        </defs>
        ${grid}
        <path d="${area}" fill="url(#trend-fill)" />
        <path d="${line}" fill="none" stroke="url(#trend-line)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" />
        ${dots}
        ${labels}
      </svg>
    </div>`;
  }

  async function renderCustomers() {
    const query = new URLSearchParams({ page: '1', limit: '50', sortDir: 'desc' });
    if (state.customers.q) query.set('q', state.customers.q);
    const result = await api(`/customers?${query}`);
    const rows = (result.items || []).map((customer) => `<tr><td><button class="text-link" data-action="customer-detail" data-id="${customer.id}">${esc(customer.name)}</button></td><td dir="ltr">${esc(customer.phone)}</td><td>${esc(customer.source || '—')}</td><td>${dateTime(customer.created_at)}</td><td>${can('customers.update') ? `<button class="btn small" data-action="customer-detail" data-id="${customer.id}">عرض وتعديل</button>` : '<span class="muted small">عرض فقط</span>'}</td></tr>`).join('');
    $('#view').innerHTML = `<section class="panel"><div class="panel-head"><div><span class="eyebrow">علاقات العملاء</span><h2>العملاء</h2></div><span class="subtle-count">${esc(result.total || 0)} عميل</span></div><form class="filters" data-form="customer-filter"><input name="q" placeholder="بحث بالاسم أو الهاتف" value="${esc(state.customers.q)}"/><button class="btn small primary">بحث</button></form><div class="table-wrap"><table><thead><tr><th>الاسم</th><th>الهاتف</th><th>المصدر</th><th>تاريخ الإنشاء</th><th>الإجراء</th></tr></thead><tbody>${rows || '<tr><td colspan="5" class="empty">لا توجد بيانات عملاء</td></tr>'}</tbody></table></div></section>`;
  }

  async function openCustomer(id) {
    const customer = await api(`/customers/${id}`);
    const orders = (customer.orders || []).map((order) => `<tr><td>${esc(order.order_number || order.id)}</td><td>${statusChip(order.status)}</td><td>${money(order.total_price)}</td><td>${dateTime(order.created_at)}</td></tr>`).join('');
    $('#modal-body').innerHTML = `<div class="form-heading"><span class="eyebrow">ملف العميل · ${esc(id)}</span><h2>${esc(customer.name)}</h2><p class="muted small">${esc(customer.phone)} · ${esc(customer.source || 'غير محدد')}</p></div><section class="panel"><div class="panel-head"><h3>سجل الطلبات</h3><span class="subtle-count">${(customer.orders || []).length} طلب</span></div><div class="table-wrap"><table><thead><tr><th>الطلب</th><th>الحالة</th><th>القيمة</th><th>التاريخ</th></tr></thead><tbody>${orders || '<tr><td colspan="4" class="empty">لا توجد طلبات</td></tr>'}</tbody></table></div></section>${can('customers.update') ? `<form class="form-grid" data-form="customer-update" data-id="${customer.id}"><label>الاسم<input name="name" required maxlength="100" value="${esc(customer.name)}"/></label><label>الهاتف<input name="phone" required maxlength="20" dir="ltr" value="${esc(customer.phone)}"/></label><label>المصدر<input name="source" maxlength="20" value="${esc(customer.source || '')}"/></label><label>العنوان<input name="address" maxlength="255" value="${esc(customer.address || '')}"/></label><div class="form-actions span-2"><button class="btn primary" type="submit">حفظ التعديلات</button></div></form>` : ''}`;
    $('#modal').classList.remove('hidden');
  }

  async function renderSuppliers() {
    const query = new URLSearchParams({ page: '1', limit: '50', sortDir: 'desc' });
    if (state.suppliers.q) query.set('q', state.suppliers.q);
    const result = await api(`/suppliers?${query}`);
    const rows = (result.items || []).map((supplier) => `<tr><td>${esc(String(supplier.id))}</td><td><button class="text-link" data-action="supplier-detail" data-id="${esc(String(supplier.id))}"><strong>${esc(supplier.name)}</strong></button></td><td>${esc(supplier.supplier_products?.length || 0)}</td><td><button class="btn small" data-action="supplier-detail" data-id="${esc(String(supplier.id))}">تفاصيل</button></td></tr>`).join('');
    $('#view').innerHTML = `<section class="panel"><div class="panel-head"><div><span class="eyebrow">سلسلة الإمداد</span><h2>الموردون</h2></div><div class="filters"><span class="subtle-count">${esc(result.total || 0)} مورد</span>${can('suppliers.manage') ? '<button class="btn small primary" data-action="supplier-create">إضافة مورد</button>' : ''}</div></div><p class="muted small">تأكيد التوفر للمورد يتم يدويًا من تفاصيل الطلب؛ لا يوجد تكامل مراسلة للمورد.</p><form class="filters" data-form="supplier-filter"><input name="q" placeholder="بحث باسم المورد" value="${esc(state.suppliers.q)}"/><button class="btn small">بحث</button></form><div class="table-wrap"><table><thead><tr><th>المعرف</th><th>المورد</th><th>منتجات مرتبطة</th><th></th></tr></thead><tbody>${rows || '<tr><td colspan="4" class="empty">لا توجد سجلات موردين</td></tr>'}</tbody></table></div><p class="muted small">يعتمد API الحالي على معرّف رقمي صريح للمورد، ولا يوفر تفعيلًا أو تعطيلًا أو ربط منتج بالمورد من هذا المسار.</p></section>`;
  }

  async function openSupplier(id) {
    const supplier = await api(`/suppliers/${encodeURIComponent(id)}`);
    const orders = (supplier.supplier_orders || []).map((order) => `<tr><td>${esc(order.id)}</td><td>${esc(order.status || '—')}</td><td>${money(order.total_cost)}</td><td>${money(order.remaining_amount)}</td></tr>`).join('');
    const payments = (supplier.supplier_payments || []).map((payment) => `<tr><td>${dateTime(payment.created_at)}</td><td>${money(payment.amount)}</td><td>${esc(payment.payment_method || '—')}</td></tr>`).join('');
    $('#modal-body').innerHTML = `<div class="form-heading"><span class="eyebrow">ملف المورد · ${esc(String(supplier.id))}</span><h2>${esc(supplier.name)}</h2></div><section class="panel"><h3>أوامر المورد</h3><div class="table-wrap"><table><thead><tr><th>المعرف</th><th>الحالة</th><th>التكلفة</th><th>المتبقي</th></tr></thead><tbody>${orders || '<tr><td colspan="4" class="empty">لا توجد أوامر</td></tr>'}</tbody></table></div></section><section class="panel"><h3>المدفوعات</h3><div class="table-wrap"><table><thead><tr><th>التاريخ</th><th>المبلغ</th><th>الوسيلة</th></tr></thead><tbody>${payments || '<tr><td colspan="3" class="empty">لا توجد مدفوعات</td></tr>'}</tbody></table></div></section>${can('suppliers.manage') ? `<form class="form-grid" data-form="supplier-update" data-id="${esc(String(supplier.id))}"><label class="span-2">اسم المورد<input name="name" required maxlength="100" value="${esc(supplier.name)}"/></label><div class="form-actions span-2"><button class="btn primary">حفظ الاسم</button></div></form>` : ''}`;
    $('#modal').classList.remove('hidden');
  }

  async function renderInventory() {
    const result = await api('/inventory/variants?page=1&limit=50&sortDir=desc');
    const rows = (result.items || []).map((variant) => `<tr><td><strong>${esc(variant.products?.name || '—')}</strong><small class="table-sub">${esc(variant.products?.code || '')}</small></td><td dir="ltr">${esc(variant.sku)}</td><td>${esc(variant.color)} ${esc(variant.size || '')}</td><td>${esc(variant.stock_qty)}</td><td>${esc(variant.reserved_qty)}</td><td><span class="chip ${(variant.available_qty ?? variant.stock_qty - variant.reserved_qty) <= 0 ? 'bad' : ''}">${esc(variant.available_qty ?? variant.stock_qty - variant.reserved_qty)}</span></td><td>${can('inventory.adjust') ? `<button class="btn small" data-action="stock-detail" data-id="${variant.id}">الحركات / تعديل</button>` : ''}</td></tr>`).join('');
    $('#view').innerHTML = `<section class="panel"><div class="panel-head"><div><span class="eyebrow">الكمية حسب المتغير</span><h2>المخزون</h2></div><span class="subtle-count">${esc(result.total || 0)} متغير</span></div><div class="table-wrap"><table><thead><tr><th>المنتج</th><th>SKU</th><th>اللون والمقاس</th><th>المخزون</th><th>محجوز</th><th>متاح</th><th></th></tr></thead><tbody>${rows || '<tr><td colspan="7" class="empty">لا توجد متغيرات</td></tr>'}</tbody></table></div><p class="muted small">الحجز والتحرير يتمان عبر دورة الطلب؛ لا يوجد تعديل يدوي للحجز.</p></section>`;
  }

  async function openStock(variantId) {
    const movements = await api(`/inventory/variants/${variantId}/movements?limit=50`);
    const rows = (movements.items || []).map((movement) => `<tr><td>${dateTime(movement.created_at)}</td><td>${esc(movement.movement)}</td><td>${esc(movement.quantity)}</td><td>${esc(movement.qty_before)} ← ${esc(movement.qty_after)}</td><td>${esc(movement.actor_type)} ${esc(movement.actor_id || '')}</td><td>${esc(movement.note || '—')}</td></tr>`).join('');
    $('#modal-body').innerHTML = `<div class="form-heading"><span class="eyebrow">المخزون · المتغير ${esc(variantId)}</span><h2>حركات المخزون</h2></div><div class="table-wrap"><table><thead><tr><th>التاريخ</th><th>النوع</th><th>الكمية</th><th>قبل ← بعد</th><th>المنفذ</th><th>السبب</th></tr></thead><tbody>${rows || '<tr><td colspan="6" class="empty">لا توجد حركات</td></tr>'}</tbody></table></div>${can('inventory.adjust') ? `<div class="form-grid"><form class="panel" data-form="stock-receive" data-id="${variantId}"><h3>استلام مخزون</h3><label>الكمية<input name="quantity" type="number" min="1" required/></label><label>ملاحظة<input name="note" maxlength="500"/></label><button class="btn primary">تسجيل الاستلام</button></form><form class="panel" data-form="stock-adjust" data-id="${variantId}"><h3>تسوية / تالف</h3><label>التغيير (+ / −)<input name="delta" type="number" step="1" required/></label><label>نوع الحركة<select name="movement"><option value="adjust">تسوية</option><option value="damage">تالف</option></select></label><label>السبب<input name="note" minlength="3" maxlength="500" required/></label><button class="btn">تسجيل الحركة</button></form></div>` : ''}`;
    $('#modal').classList.remove('hidden');
  }

  async function renderDeliveries() {
    const [deliveries, agents] = await Promise.all([api('/deliveries?page=1&limit=50&sortDir=desc'), api('/deliveries/agents')]);
    const rows = (deliveries.items || []).map((delivery) => `<tr><td><strong>${esc(delivery.orders?.order_number || delivery.order_id)}</strong></td><td>${esc(delivery.orders?.customers?.name || '—')}</td><td>${esc(delivery.delivery_agents?.users?.username || delivery.agent_id)}</td><td>${statusChip(delivery.status)}</td><td>${dateTime(delivery.assigned_at)}</td><td><button class="btn small" data-action="delivery-detail" data-id="${delivery.id}">تفاصيل</button></td></tr>`).join('');
    const agentRows = agents.map((agent) => `<tr><td>${esc(agent.users?.username || agent.user_id)}</td><td>${esc(agent.zone || '—')}</td><td>${esc(agent.activeDeliveries || 0)}</td><td><span class="chip ${agent.is_active ? 'ok' : 'bad'}">${agent.is_active ? 'نشط' : 'متوقف'}</span></td><td>${can('deliveries.manage') ? `<button class="btn small" data-action="agent-toggle" data-id="${agent.user_id}" data-active="${agent.is_active}">${agent.is_active ? 'إيقاف' : 'تفعيل'}</button>` : ''}</td></tr>`).join('');
    $('#view').innerHTML = `<section class="panel"><div class="panel-head"><div><span class="eyebrow">التنفيذ الميداني</span><h2>التوصيلات</h2></div><span class="subtle-count">${esc(deliveries.total || 0)} سجل</span></div><div class="table-wrap"><table><thead><tr><th>الطلب</th><th>العميل</th><th>المندوب</th><th>الحالة</th><th>تاريخ الإسناد</th><th></th></tr></thead><tbody>${rows || '<tr><td colspan="6" class="empty">لا توجد توصيلات</td></tr>'}</tbody></table></div></section><section class="panel"><div class="panel-head"><h2>المندوبون</h2><div class="filters"><span class="subtle-count">${agents.length} مندوب</span>${can('deliveries.manage') ? '<button class="btn small primary" data-action="agent-create">إضافة مندوب</button>' : ''}</div></div><div class="table-wrap"><table><thead><tr><th>المستخدم</th><th>المنطقة</th><th>توصيلات نشطة</th><th>الحالة</th><th></th></tr></thead><tbody>${agentRows || '<tr><td colspan="5" class="empty">لا يوجد مندوبون</td></tr>'}</tbody></table></div></section>`;
  }

  async function openDelivery(id) {
    const [delivery, agents] = await Promise.all([api(`/deliveries/${id}`), api('/deliveries/agents')]);
    const order = delivery.orders || {};
    const customer = order.customers || {};
    const agentOptions = agents.filter((agent) => agent.is_active).map((agent) => `<option value="${agent.user_id}" ${String(agent.user_id) === String(delivery.agent_id) ? 'selected' : ''}>${esc(agent.users?.username || agent.user_id)}${agent.zone ? ` · ${esc(agent.zone)}` : ''}</option>`).join('');
    $('#modal-body').innerHTML = `<div class="form-heading"><span class="eyebrow">توصيل · ${esc(order.order_number || order.id)}</span><h2>${statusChip(delivery.status)}</h2></div><div class="detail-grid"><div class="item"><span>العميل</span><span>${esc(customer.name || '—')}</span></div><div class="item"><span>الهاتف</span><span dir="ltr">${esc(customer.phone || '—')}</span></div><div class="item"><span>المندوب</span><span>${esc(delivery.delivery_agents?.phone || delivery.agent_id)}</span></div><div class="item"><span>المبلغ المحصل</span><span>${delivery.collected_amount == null ? 'غير مسجل' : money(delivery.collected_amount)}</span></div><div class="item"><span>سبب الفشل</span><span>${esc(delivery.failure_reason || '—')}</span></div><div class="item"><span>إثبات التسليم</span><span>${esc(delivery.proof_url || 'غير متوفر')}</span></div></div>${can('deliveries.manage') && delivery.status !== 'delivered' ? `<form class="form-grid" data-form="delivery-reassign" data-id="${delivery.id}"><label class="span-2">إعادة الإسناد إلى<select name="agent_id" required>${agentOptions}</select></label><div class="form-actions span-2"><button class="btn primary">حفظ الإسناد</button></div></form>` : ''}`;
    $('#modal').classList.remove('hidden');
  }

  async function openAgentCreate() {
    $('#modal-body').innerHTML = `<div class="form-heading"><span class="eyebrow">فريق التوصيل</span><h2>إضافة مندوب</h2></div><form class="form-grid" data-form="agent-create"><label>اسم المستخدم<input name="username" required minlength="3" maxlength="100" pattern="[A-Za-z0-9._-]+"/></label><label>كلمة مرور مؤقتة<input name="password" type="password" required minlength="10" maxlength="200" autocomplete="new-password"/></label><label>الهاتف<input name="phone" required minlength="8" maxlength="20" dir="ltr"/></label><label>المنطقة<input name="zone" maxlength="100"/></label><label>السعة اليومية<input name="daily_capacity" type="number" min="1" max="200" value="10"/></label><div class="form-actions span-2"><button class="btn primary">إنشاء حساب المندوب</button></div></form>`;
    $('#modal').classList.remove('hidden');
  }

  async function renderDistribution() {
    const queue = await api('/distribution/queue');
    const jobs = await api('/distribution/jobs?page=1&limit=50&sortDir=desc');
    const metrics = [['بالانتظار', queue.queued], ['قيد التنفيذ', queue.processing], ['تم النشر', queue.done], ['فشل', queue.failed]]
      .map(([label, value]) => `<article class="metric-card blue"><div class="metric-top"><span>${label}</span><i></i></div><strong>${esc(value ?? 0)}</strong></article>`).join('');
    const rows = (jobs.items || []).map((job) => `<tr><td>${esc(String(job.id))}</td><td>${esc(job.platform)}</td><td>${statusChip(job.status)}</td><td>${dateTime(job.run_at)}</td><td>${esc(job.attempts)}</td></tr>`).join('');
    $('#view').innerHTML = `<section class="metric-grid compact-metrics">${metrics}</section><section class="panel"><div class="panel-head"><div><span class="eyebrow">قائمة النشر</span><h2>مهام التوزيع</h2></div><span class="subtle-count">التشغيل الفعلي يتطلب عامل WhatsApp متصلًا</span></div><div class="table-wrap"><table><thead><tr><th>المهمة</th><th>القناة</th><th>الحالة</th><th>موعد التشغيل</th><th>محاولات</th></tr></thead><tbody>${rows || '<tr><td colspan="5" class="empty">لا توجد مهام نشر</td></tr>'}</tbody></table></div></section>`;
  }

  async function renderAnalytics() {
    const [summary, trend] = await Promise.all([
      api('/analytics/summary'),
      api('/dashboard/trend?days=30').catch(() => null),
    ]);
    const points = trend?.points || [];
    const tones = ['teal', 'gold', 'blue', 'amber'];
    const icons = ['◇', '◎', '▤', '◉', '▦', '◷', '↗', '◈'];
    const cards = [
      ['المنتجات', summary.products],
      ['العملاء', summary.customers],
      ['الطلبات', summary.orders],
      ['طلبات بانتظار الإجراء', summary.pendingOrders],
      ['مخزون الوحدات', summary.variantsInStock],
      ['وحدات محجوزة', summary.variantsReserved],
      ['متاح للبيع', summary.variantsAvailable],
      ['قيمة الطلبات المسجلة', money(summary.grossOrderValue)],
    ]
      .map(
        ([label, value], index) => `
        <article class="metric-card ${tones[index % tones.length]}">
          <div class="metric-top"><span>${label}</span><i class="metric-icon">${icons[index]}</i></div>
          <strong>${esc(value ?? 0)}</strong>
        </article>`,
      )
      .join('');

    $('#view').innerHTML = `
      <section class="welcome-row">
        <div>
          <span class="eyebrow">المصدر: /analytics/summary و /dashboard/trend</span>
          <h2>مؤشرات الأعمال</h2>
          <p class="muted">قيمة الطلبات ليست مرادفًا للنقد المحصل أو صافي الربح.</p>
        </div>
      </section>
      <section class="metric-grid">${cards}</section>
      <section class="panel">
        <div class="panel-head">
          <div><span class="eyebrow">آخر 30 يوم</span><h2>اتجاه الطلبات والإيراد</h2></div>
          <span class="subtle-count">${esc(trend?.totalOrders ?? 0)} طلب · ${money(trend?.totalRevenue ?? 0)}</span>
        </div>
        ${buildTrendChart(points)}
      </section>
      <section class="panel">
        <div class="panel-head"><div><span class="eyebrow">حدود التقرير</span><h2>ما لا يعرضه هذا الملخص</h2></div></div>
        <p class="muted small">العدادات من <code>/analytics/summary</code>، والسلسلة الزمنية من <code>/dashboard/trend</code>. لا يوجد بعد endpoint للربح الصافي أو المصروفات، لذلك لا نعرض رسومًا تقديرية لهذه المقاييس.</p>
        <div class="filters">
          <button class="btn" data-action="export" data-url="/finance/export/orders.csv">تصدير الطلبات CSV</button>
          <button class="btn" data-action="export" data-url="/finance/export/ledger.csv">تصدير دفتر القيود CSV</button>
        </div>
      </section>`;
  }

  async function renderUsers() {
    const [result, roles] = await Promise.all([api('/users?page=1&limit=50&sortDir=desc'), api('/users/roles')]);
    const rows = (result.items || []).map((user) => `<tr><td><strong>${esc(user.username)}</strong></td><td>${esc((user.roles || []).join('، '))}</td><td><span class="chip ${user.status === 'active' ? 'ok' : 'bad'}">${esc(recordStatus(user.status))}</span></td><td>${dateTime(user.last_login_at)}</td><td>${can('users.manage') ? `<button class="btn small" data-action="user-edit" data-username="${esc(user.username)}">تعديل</button>` : ''}</td></tr>`).join('');
    const roleRows = roles.map((role) => `<span class="role-pill">${esc(role.name)} <small>${esc(role._count?.user_roles || 0)}</small></span>`).join('');
    $('#view').innerHTML = `<section class="panel"><div class="panel-head"><div><span class="eyebrow">الوصول والصلاحيات</span><h2>المستخدمون</h2></div><div class="filters"><span class="subtle-count">${esc(result.total || 0)} مستخدم</span>${can('users.manage') ? '<button class="btn small primary" data-action="user-create">إضافة مستخدم</button>' : ''}</div></div><div class="role-list">${roleRows}</div><div class="table-wrap"><table><thead><tr><th>اسم المستخدم</th><th>الأدوار</th><th>الحالة</th><th>آخر دخول</th><th></th></tr></thead><tbody>${rows || '<tr><td colspan="5" class="empty">لا يوجد مستخدمون</td></tr>'}</tbody></table></div></section>`;
  }

  async function openUserCreate() {
    const roles = await api('/users/roles');
    const options = roles.map((role) => `<option value="${esc(role.name)}">${esc(role.name)} · ${esc(role.description || '')}</option>`).join('');
    $('#modal-body').innerHTML = `<div class="form-heading"><span class="eyebrow">إدارة الوصول</span><h2>إضافة مستخدم</h2></div><form class="form-grid" data-form="user-create"><label>اسم المستخدم<input name="username" required minlength="3" maxlength="100" pattern="[A-Za-z0-9._-]+"/></label><label>البريد الإلكتروني<input name="email" type="email" maxlength="255"/></label><label>كلمة مرور أولية<input name="password" type="password" required minlength="10" maxlength="200" autocomplete="new-password"/></label><label>الأدوار<select name="roles" multiple required size="${Math.min(Math.max(roles.length, 2), 5)}">${options}</select></label><div class="form-actions span-2"><button class="btn primary">إنشاء المستخدم</button></div></form>`;
    $('#modal').classList.remove('hidden');
  }

  async function openUserEdit(username) {
    const [result, roles] = await Promise.all([api(`/users?q=${encodeURIComponent(username)}&limit=100`), api('/users/roles')]);
    const user = (result.items || []).find((item) => item.username === username);
    if (!user) throw new Error('المستخدم غير موجود');
    const options = roles.map((role) => `<option value="${esc(role.name)}" ${(user.roles || []).includes(role.name) ? 'selected' : ''}>${esc(role.name)}</option>`).join('');
    $('#modal-body').innerHTML = `<div class="form-heading"><span class="eyebrow">المستخدم · ${esc(user.id)}</span><h2>${esc(user.username)}</h2></div><form class="form-grid" data-form="user-update" data-id="${esc(String(user.id))}"><label>البريد الإلكتروني<input name="email" type="email" value="${esc(user.email || '')}"/></label><label>الحالة<select name="status"><option value="active" ${user.status === 'active' ? 'selected' : ''}>نشط</option><option value="disabled" ${user.status === 'disabled' ? 'selected' : ''}>معطل</option><option value="locked" ${user.status === 'locked' ? 'selected' : ''}>مقفل</option></select></label><label>الأدوار<select name="roles" multiple required size="${Math.min(Math.max(roles.length, 2), 5)}">${options}</select></label><label>تغيير كلمة المرور (اختياري)<input name="password" type="password" minlength="10" maxlength="200" autocomplete="new-password"/></label><div class="form-actions span-2"><button class="btn primary">حفظ التغييرات</button></div></form>`;
    $('#modal').classList.remove('hidden');
  }

  async function renderAgentPortal() {
    let summary;
    let deliveries;
    try {
      [summary, deliveries] = await Promise.all([api('/agent/summary'), api('/agent/orders')]);
    } catch {
      $('#view').innerHTML =
        '<section class="panel empty">هذه الشاشة مخصصة لحسابات المناديب. سجّل الدخول بحساب مندوب لعرض المهام والتحصيل.</section>';
      return;
    }
    const cards = [['نشطة', summary.activeDeliveries], ['تم تسليمها اليوم', summary.deliveredToday], ['تعذر تسليمها اليوم', summary.failedToday], ['نقدية بحوزتي', money(summary.cashInHand)]]
      .map(([label, value]) => `<article class="metric-card teal"><div class="metric-top"><span>${label}</span><i></i></div><strong>${esc(value ?? 0)}</strong></article>`).join('');
    const rows = deliveries.map((delivery) => {
      const order = delivery.orders || {};
      const customer = order.customers || {};
      const address = order.address_snapshot && typeof order.address_snapshot === 'object' ? order.address_snapshot.address || '' : '';
      const items = (order.order_items || []).map((item) => `${item.product_variants?.products?.name || 'منتج'} × ${item.quantity}`).join('، ');
      const actions = delivery.status === 'assigned'
        ? `<button class="btn small primary" data-action="agent-pickup" data-id="${order.id}">بدء التوصيل</button>`
        : ['picked_up', 'out_for_delivery'].includes(delivery.status)
          ? `<button class="btn small primary" data-action="agent-delivered" data-id="${order.id}">تأكيد التسليم والتحصيل</button><button class="btn small danger" data-action="agent-failed" data-id="${order.id}">تعذر التسليم</button>`
          : '';
      return `<article class="panel agent-order"><div class="panel-head"><div><span class="eyebrow">${esc(order.order_number || order.id)}</span><h2>${esc(customer.name || 'عميل')}</h2></div>${statusChip(delivery.status)}</div><p dir="ltr">${esc(customer.phone || '—')}</p><p>${esc(address || 'لا يوجد عنوان محفوظ')}</p><p class="muted small">${esc(items || 'لا توجد تفاصيل أصناف')}</p><div class="panel-head"><strong>${money(order.total_price)}</strong><div class="row-actions">${actions}</div></div></article>`;
    }).join('');
    $('#view').innerHTML = `<section class="welcome-row"><div><span class="eyebrow">بوابة المندوب · هوية الجلسة</span><h2>${esc(summary.agent?.phone || state.user?.login || '')}</h2><p class="muted">تُحمّل هذه القائمة من API المقيد بالمندوب الحالي.</p></div></section><section class="metric-grid compact-metrics">${cards}</section><section class="agent-orders">${rows || '<div class="panel empty">لا توجد توصيلات مسندة إليك.</div>'}</section>`;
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
    if (status === 'awaiting_supplier' && can('orders.supplier')) {
      actions.push('<button class="btn small warning" data-action="order-supplier">طلب تأكيد المورد</button>');
    }
    if (['awaiting_admin', 'awaiting_supplier'].includes(status) && can('orders.approve')) {
      actions.push('<button class="btn small primary" data-action="order-approve">اعتماد</button>');
    }
    if (status === 'confirmed' && can('orders.update_status')) actions.push('<button class="btn small" data-action="order-advance" data-status="preparing">بدء التحضير</button>');
    if (status === 'preparing' && can('orders.update_status')) actions.push('<button class="btn small" data-action="order-advance" data-status="ready">جاهز للتسليم</button>');
    if (status === 'ready' && (can('orders.assign') || can('orders.update_status'))) {
      actions.push(`
        ${can('orders.assign') ? `<select id="agent-select">${agentOptions || '<option value="">لا يوجد مناديب</option>'}</select><button class="btn small" data-action="order-assign">تعيين مندوب</button>` : ''}
        ${can('orders.update_status') ? '<button class="btn small info" data-action="order-dispatch">خرج مع المندوب</button>' : ''}`);
    }
    if (status === 'delivered' && can('orders.return')) {
      actions.push('<button class="btn small danger" data-action="order-return">تسجيل مرتجع</button>');
    }
    if (['awaiting_admin', 'awaiting_supplier', 'confirmed', 'preparing', 'ready', 'out_for_delivery'].includes(status) && can('orders.cancel')) {
      actions.push('<button class="btn small danger" data-action="order-cancel">إلغاء الطلب</button>');
    }

    const intentRows = intents
      .map(
        (intent) => `<tr>
          <td>${esc(intent.provider)}</td>
          <td>${money(intent.amount)}</td>
          <td><span class="chip ${intent.status === 'paid' ? 'ok' : intent.status === 'failed' ? 'bad' : 'warn'}">${esc(recordStatus(intent.status))}</span></td>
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
          ${can('payments.manage') ? `<form class="filters" data-form="intent-create">
            <select name="provider">
              <option value="instapay">InstaPay</option>
              <option value="vodafone_cash">فودافون كاش</option>
              <option value="fawry">فوري</option>
              <option value="manual">يدوي</option>
            </select>
            <input name="amount" placeholder="المبلغ" inputmode="decimal" />
            <button class="btn small primary" type="submit">إنشاء رابط دفع</button>
          </form>` : ''}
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
          <td><span class="chip ${product.status === 'active' ? 'ok' : 'warn'}">${esc(recordStatus(product.status))}</span></td>
          <td>${images.length}</td>
          <td>
            <div class="row-actions">
              <button class="btn small" data-action="product-detail" data-id="${product.id}">تفاصيل</button>
              ${can('products.publish') ? `<button class="btn small" data-action="product-preview" data-id="${product.id}">معاينة النشر</button>` : ''}
              ${can('products.images.manage') ? `<label class="btn small ghost" style="cursor:pointer">
                رفع صورة
                <input type="file" accept="image/png,image/jpeg,image/webp" data-action="product-upload" data-id="${product.id}" hidden />
              </label>` : ''}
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
          <div class="filters"><span class="muted small">${esc(state.products.total)} منتج</span><button class="btn small primary" data-action="product-create">إضافة منتج</button></div>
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

  async function openProduct(id) {
    const [product, variants] = await Promise.all([api(`/products/${id}`), api(`/products/${id}/variants`)]);
    const variantRows = variants.map((variant) => `<tr><td>${esc(variant.sku)}</td><td>${esc(variant.color)}</td><td>${esc(variant.size || '—')}</td><td>${esc(variant.stock_qty)}</td><td>${money(variant.buy_price)}</td><td>${money(variant.sell_price)}</td></tr>`).join('');
    const images = (product.product_images || []).map((image) => `<div class="image-tile"><img src="${esc(image.url)}" alt="${esc(image.color || product.name)}"/><span>${esc(image.color || 'الصورة الأصلية')}</span>${can('products.images.manage') ? `<button class="btn small danger" data-action="product-image-delete" data-id="${product.id}" data-image-id="${image.id}">حذف الصورة</button>` : ''}</div>`).join('');
    $('#modal-body').innerHTML = `<div class="form-heading"><span class="eyebrow">المنتج · ${esc(product.code || product.id)}</span><h2>${esc(product.name)}</h2></div><div class="image-gallery">${images || '<p class="empty">لا توجد صور بعد.</p>'}</div><section class="panel"><div class="panel-head"><h3>المتغيرات</h3><span class="subtle-count">${variants.length} متغير</span></div><div class="table-wrap"><table><thead><tr><th>SKU</th><th>اللون</th><th>المقاس</th><th>المخزون</th><th>الشراء</th><th>البيع</th></tr></thead><tbody>${variantRows || '<tr><td colspan="6" class="empty">لا توجد متغيرات</td></tr>'}</tbody></table></div></section>${can('products.update') ? `<form class="form-grid" data-form="product-update" data-id="${product.id}"><label>اسم المنتج<input name="name" required value="${esc(product.name)}"/></label><label>كود المنتج<input name="code" maxlength="64" dir="ltr" placeholder="BGZ-P12" value="${esc(product.code || '')}"/></label><label>المقاس الأساسي<input name="size" required value="${esc(product.size || '')}"/></label><label>سعر الشراء<input name="buy_price" type="number" min="0" step="0.01" required value="${esc(product.buy_price)}"/></label><label>سعر البيع<input name="sell_price" type="number" min="0" step="0.01" required value="${esc(product.sell_price)}"/></label><label>معرّف المورد<input name="supplier_id" type="number" min="1" value="${esc(product.supplier_id || '')}"/></label><label>الوصف<input name="description" value="${esc(product.description || '')}"/></label><div class="form-actions span-2"><button class="btn primary">حفظ المنتج</button></div></form><form class="form-grid" data-form="variant-create" data-id="${product.id}"><h3 class="span-2">إضافة متغير</h3><label>اللون<input name="color" required maxlength="50"/></label><label>المقاس<input name="size" maxlength="50"/></label><label>الكمية الأولية<input name="stock_qty" type="number" min="0" value="0"/></label><label>SKU اختياري<input name="sku" maxlength="64"/></label><div class="form-actions span-2"><button class="btn">إضافة المتغير</button></div></form>` : ''}`;
    $('#modal').classList.remove('hidden');
    $('#modal').dataset.productId = String(id);
  }

  async function openSupplierCreate() {
    $('#modal-body').innerHTML = `<div class="form-heading"><span class="eyebrow">سلسلة الإمداد</span><h2>إضافة مورد</h2><p class="muted small">النموذج الحالي يتطلب معرّفًا رقميًا صريحًا؛ يتم التحقق من التعارض بواسطة الخادم.</p></div><form class="form-grid" data-form="supplier-create"><label>المعرّف الرقمي<input name="id" type="number" min="1" required/></label><label>اسم المورد<input name="name" maxlength="100" required/></label><div class="form-actions span-2"><button class="btn primary">حفظ المورد</button></div></form>`;
    $('#modal').classList.remove('hidden');
  }

  async function openProductCreate() {
    const categories = await api('/categories?limit=100');
    const options = (categories.items || []).map((category) => `<option value="${esc(category.id)}">${esc(category.name)}</option>`).join('');
    $('#modal-body').innerHTML = `<div class="form-heading"><span class="eyebrow">الكتالوج</span><h2>إضافة منتج</h2><p class="muted small">كود المنتج هو ما يكتبه العميل على واتساب. يمكن إضافة المتغيرات والصور بعد الحفظ.</p></div><form data-form="product-create" class="form-grid"><label>اسم المنتج<input name="name" required maxlength="255" /></label><label>كود المنتج<input name="code" required maxlength="64" dir="ltr" placeholder="BGZ-P12" pattern="[A-Za-z0-9_-]+" /></label><label>المقاس الأساسي<input name="size" required maxlength="50" /></label><label>سعر الشراء<input name="buy_price" type="number" min="0" step="0.01" required /></label><label>سعر البيع<input name="sell_price" type="number" min="0" step="0.01" required /></label><label>الكمية الأولية<input name="quantity" type="number" min="0" step="1" value="0" /></label><label>الفئة<select name="category_id"><option value="">بدون فئة</option>${options}</select></label><label class="span-2">الوصف<textarea name="description" rows="3"></textarea></label><div class="form-actions span-2"><button class="btn" type="button" data-action="modal-close">إلغاء</button><button class="btn primary" type="submit">حفظ المنتج</button></div></form>`;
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
            <span class="chip ${item.read_at ? '' : 'info'}">${esc(NOTIFICATION_TYPE_LABELS[item.type] || item.type)}</span>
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
    const [events, messages, sessions] = await Promise.all([
      api('/whatsapp/events?limit=25').catch(() => ({ items: [] })),
      api('/whatsapp/messages?limit=25&sortDir=desc').catch(() => ({ items: [] })),
      api('/whatsapp/sessions').catch(() => []),
    ]);

    const rows = (events.items || [])
      .map((event) => {
        const payload = event.payload || {};
        return `<tr>
          <td>${dateTime(event.created_at)}</td>
          <td><span class="chip ${event.direction === 'in' ? 'info' : ''}">${event.direction === 'in' ? 'وارد' : 'صادر'}</span></td>
          <td dir="ltr">${esc(event.sender_jid)}</td>
          <td>${esc(String(payload.text || '').slice(0, 80))}</td>
          <td>${event.error ? `<span class="chip bad">${esc(String(event.error).slice(0, 40))}</span>` : event.processed_at ? '<span class="chip ok">تم</span>' : '<span class="chip warn">معلّق</span>'}</td>
        </tr>`;
      })
      .join('');

    const outboxRows = (messages.items || [])
      .map((message) => {
        const tone = message.status === 'sent' ? 'ok' : message.status === 'failed' ? 'bad' : 'warn';
        return `<tr>
          <td>${dateTime(message.created_at)}</td>
          <td dir="ltr">${esc(message.phone || '—')}</td>
          <td>${esc(String(message.message || '').slice(0, 90))}</td>
          <td><span class="chip ${tone}">${esc(recordStatus(message.status))}</span></td>
        </tr>`;
      })
      .join('');

    const sessionRows = sessions
      .map((session) => {
        const tone = session.status === 'connected' ? 'ok' : session.status === 'connecting' ? 'warn' : 'bad';
        return `<tr><td>${esc(session.label)}</td><td dir="ltr">${esc(session.phone_number || '—')}</td><td><span class="chip ${tone}">${esc(recordStatus(session.status))}</span></td><td>${session.last_connected_at ? dateTime(session.last_connected_at) : '—'}</td></tr>`;
      })
      .join('');

    $('#view').innerHTML = `
      <section class="metric-grid compact-metrics">
        <article class="metric-card teal"><div class="metric-top"><span>رسائل صادرة</span><i class="metric-icon">◌</i></div><strong>${esc(messages.total ?? (messages.items || []).length)}</strong></article>
        <article class="metric-card gold"><div class="metric-top"><span>في الانتظار</span><i class="metric-icon">◷</i></div><strong>${esc((messages.items || []).filter((item) => item.status === 'pending').length)}</strong></article>
        <article class="metric-card blue"><div class="metric-top"><span>جلسات واتساب</span><i class="metric-icon">⇄</i></div><strong>${esc(sessions.length)}</strong></article>
        <article class="metric-card amber"><div class="metric-top"><span>أحداث واردة</span><i class="metric-icon">↓</i></div><strong>${esc(events.total ?? (events.items || []).length)}</strong></article>
      </section>

      <section class="dashboard-grid">
        <div class="panel">
          <div class="panel-head"><div><span class="eyebrow">اختبار البوت</span><h2>محاكاة رسالة عميل</h2></div><span class="chip info">نفس مسار الإنتاج</span></div>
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
          <div class="panel-head"><div><span class="eyebrow">رد سريع</span><h2>إرسال رسالة للعميل</h2></div></div>
          <form data-form="whatsapp-message" class="form-grid">
            <label class="span-2">رقم العميل<input name="phone" dir="ltr" placeholder="+201012345678" required /></label>
            <label class="span-2">نص الرسالة<textarea name="message" rows="4" required maxlength="2000"></textarea></label>
            <div class="form-actions span-2"><button class="btn primary" type="submit">ضعها في قائمة الإرسال</button></div>
          </form>
          <p class="muted small">تُرسل الرسالة من عامل واتساب عند اتصاله. لا يتم الإرسال إن لم تكن هناك جلسة متصلة.</p>
        </div>
      </section>

      <div class="panel">
        <div class="panel-head"><div><span class="eyebrow">صندوق الصادر</span><h2>آخر رسائل العملاء</h2></div><span class="subtle-count">مرتبة من الأحدث</span></div>
        <div class="table-wrap">
          <table><thead><tr><th>التاريخ</th><th>الهاتف</th><th>النص</th><th>الحالة</th></tr></thead>
          <tbody>${outboxRows || '<tr><td colspan="4" class="empty">لا توجد رسائل صادرة</td></tr>'}</tbody></table>
        </div>
      </div>

      <div class="panel">
        <div class="panel-head"><div><span class="eyebrow">جلسات الربط</span><h2>حالة واتساب</h2></div></div>
        <div class="table-wrap">
          <table><thead><tr><th>الجلسة</th><th>الرقم</th><th>الحالة</th><th>آخر اتصال</th></tr></thead>
          <tbody>${sessionRows || '<tr><td colspan="4" class="empty">لا توجد جلسات — شغّل عامل واتساب لمسح QR</td></tr>'}</tbody></table>
        </div>
      </div>

      <div class="panel">
        <div class="panel-head"><div><span class="eyebrow">السجل</span><h2>آخر أحداث واتساب</h2></div></div>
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
      case 'agent-pickup':
        await api(`/agent/orders/${node.dataset.id}/pickup`, { method: 'POST', body: {} });
        toast('بدأت التوصيل');
        return renderAgentPortal();
      case 'agent-delivered': {
        const amount = prompt('أدخل المبلغ المحصل (اتركه فارغًا إذا لم يوجد تحصيل):');
        if (amount === null) return;
        const proof = prompt('رابط إثبات التسليم (اختياري):') || null;
        await api(`/agent/orders/${node.dataset.id}/delivered`, { method: 'POST', body: { collected_amount: amount || null, proof_url: proof } });
        toast('تم تأكيد التسليم');
        return renderAgentPortal();
      }
      case 'agent-failed': {
        const reason = prompt('اكتب سبب تعذر التسليم:');
        if (!reason || reason.trim().length < 3) return;
        await api(`/agent/orders/${node.dataset.id}/failed`, { method: 'POST', body: { reason: reason.trim() } });
        toast('تم تسجيل تعذر التسليم');
        return renderAgentPortal();
      }
      case 'customer-detail':
        return openCustomer(Number(node.dataset.id));
      case 'supplier-detail':
        return openSupplier(node.dataset.id);
      case 'supplier-create':
        return openSupplierCreate();
      case 'stock-detail':
        return openStock(Number(node.dataset.id));
      case 'delivery-detail':
        return openDelivery(Number(node.dataset.id));
      case 'agent-create':
        return openAgentCreate();
      case 'user-create':
        return openUserCreate();
      case 'user-edit':
        return openUserEdit(node.dataset.username);
      case 'agent-toggle': {
        const active = node.dataset.active !== 'true';
        if (!confirm(active ? 'تفعيل حساب المندوب؟' : 'إيقاف حساب المندوب؟')) return;
        await api(`/deliveries/agents/${node.dataset.id}`, { method: 'PATCH', body: { is_active: active } });
        toast(active ? 'تم تفعيل المندوب' : 'تم إيقاف المندوب');
        return renderDeliveries();
      }
      case 'product-detail':
        return openProduct(Number(node.dataset.id));
      case 'product-image-delete': {
        if (!confirm('حذف هذه الصورة من المنتج؟')) return;
        await api(`/products/${node.dataset.id}/images/${node.dataset.imageId}`, { method: 'DELETE' });
        toast('تم حذف الصورة');
        return openProduct(Number(node.dataset.id));
      }
      case 'product-preview':
        return previewProduct(Number(node.dataset.id));
      case 'product-create':
        return openProductCreate();
      case 'modal-close':
        $('#modal').classList.add('hidden');
        return;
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

    if (kind === 'customer-filter') {
      state.customers.q = String(data.q || '').trim();
      return renderCustomers();
    }

    if (kind === 'customer-update') {
      await api(`/customers/${form.dataset.id}`, { method: 'PATCH', body: { name: data.name, phone: data.phone, source: data.source || undefined, address: data.address || null } });
      toast('تم تحديث بيانات العميل');
      await openCustomer(Number(form.dataset.id));
      return renderCustomers();
    }

    if (kind === 'supplier-filter') {
      state.suppliers.q = String(data.q || '').trim();
      return renderSuppliers();
    }

    if (kind === 'supplier-create') {
      await api('/suppliers', { method: 'POST', body: { id: String(data.id), name: String(data.name).trim() } });
      $('#modal').classList.add('hidden');
      toast('تمت إضافة المورد');
      return renderSuppliers();
    }

    if (kind === 'supplier-update') {
      await api(`/suppliers/${encodeURIComponent(form.dataset.id)}`, { method: 'PATCH', body: { name: String(data.name).trim() } });
      toast('تم تحديث المورد');
      await openSupplier(form.dataset.id);
      return renderSuppliers();
    }

    if (kind === 'product-create') {
      const payload = {
        name: String(data.name || '').trim(),
        code: String(data.code || '').trim().toUpperCase() || null,
        size: String(data.size || '').trim(),
        buy_price: String(data.buy_price || '0'),
        sell_price: String(data.sell_price || '0'),
        quantity: Number(data.quantity || 0),
        description: String(data.description || '').trim() || null,
        category_id: data.category_id ? Number(data.category_id) : null,
      };
      await api('/products', { method: 'POST', body: payload });
      $('#modal').classList.add('hidden');
      toast('تمت إضافة المنتج');
      return renderProducts();
    }

    if (kind === 'product-update') {
      await api(`/products/${form.dataset.id}`, { method: 'PATCH', body: {
        name: String(data.name).trim(),
        code: String(data.code || '').trim().toUpperCase() || null,
        size: String(data.size).trim(),
        buy_price: String(data.buy_price), sell_price: String(data.sell_price),
        supplier_id: data.supplier_id ? String(data.supplier_id) : null,
        description: String(data.description || '').trim() || null,
      } });
      toast('تم تحديث المنتج');
      await openProduct(Number(form.dataset.id));
      return renderProducts();
    }

    if (kind === 'variant-create') {
      await api(`/products/${form.dataset.id}/variants`, { method: 'POST', body: {
        color: String(data.color).trim(), size: String(data.size || '').trim(),
        stock_qty: Number(data.stock_qty || 0), sku: String(data.sku || '').trim() || undefined,
      } });
      toast('تمت إضافة المتغير');
      await openProduct(Number(form.dataset.id));
      return renderProducts();
    }

    if (kind === 'stock-receive') {
      await api(`/inventory/variants/${form.dataset.id}/receive`, { method: 'POST', body: { quantity: Number(data.quantity), note: String(data.note || '').trim() || undefined } });
      toast('تم تسجيل استلام المخزون');
      await openStock(Number(form.dataset.id));
      return renderInventory();
    }

    if (kind === 'stock-adjust') {
      await api(`/inventory/variants/${form.dataset.id}/adjust`, { method: 'POST', body: { delta: Number(data.delta), movement: data.movement, note: String(data.note).trim() } });
      toast('تم تسجيل حركة المخزون');
      await openStock(Number(form.dataset.id));
      return renderInventory();
    }

    if (kind === 'delivery-reassign') {
      await api(`/deliveries/${form.dataset.id}/reassign`, { method: 'POST', body: { agent_id: String(data.agent_id) } });
      toast('تم تحديث إسناد التوصيل');
      await openDelivery(Number(form.dataset.id));
      return renderDeliveries();
    }

    if (kind === 'agent-create') {
      await api('/deliveries/agents', { method: 'POST', body: { username: data.username, password: data.password, phone: data.phone, zone: data.zone || null, daily_capacity: Number(data.daily_capacity || 10) } });
      $('#modal').classList.add('hidden');
      toast('تم إنشاء حساب المندوب');
      return renderDeliveries();
    }

    if (kind === 'user-create') {
      const roles = new FormData(form).getAll('roles').map(String);
      await api('/users', { method: 'POST', body: { username: data.username, email: data.email || null, password: data.password, roles } });
      $('#modal').classList.add('hidden');
      toast('تم إنشاء المستخدم');
      return renderUsers();
    }

    if (kind === 'user-update') {
      const roles = new FormData(form).getAll('roles').map(String);
      const body = { email: data.email || null, status: data.status, roles };
      if (data.password) body.password = data.password;
      await api(`/users/${form.dataset.id}`, { method: 'PATCH', body });
      toast('تم تحديث صلاحيات المستخدم');
      $('#modal').classList.add('hidden');
      return renderUsers();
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

    if (kind === 'whatsapp-message') {
      const phone = String(data.phone || '').trim().replace(/[^\d+]/g, '');
      await api('/whatsapp/messages', {
        method: 'POST',
        body: { phone, message: String(data.message || '').trim() },
      });
      toast('تمت إضافة الرسالة إلى قائمة الإرسال');
      return renderWhatsapp();
    }
  }

  // ── Event wiring ────────────────────────────────────────────────────────
  document.addEventListener('click', async (event) => {
    const nav = event.target.closest('[data-view]');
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
      await showApp();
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
        showApp(me);
      })
      .catch(() => {
        logout(true);
      });
  }
})();
