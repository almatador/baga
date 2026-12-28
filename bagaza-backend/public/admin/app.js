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
    accepted: 'قُبل لدى المزود',
    pending: 'في الانتظار',
    failed: 'فشل',
    queued: 'في الطابور',
    sending: 'جارٍ الإرسال',
    delivered: 'تم التسليم',
    read: 'تمت القراءة',
    received: 'تم الاستلام',
    unknown: 'نتيجة غير معروفة',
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
    renderTarget: '',
    orders: {
      page: 1,
      limit: 20,
      status: '',
      payment_status: '',
      supplier_status: '',
      q: '',
      total: 0,
    },
    products: { page: 1, limit: 20, q: '', status: '', total: 0 },
    customers: { q: '', total: 0 },
    suppliers: { q: '', status: 'all', total: 0 },
    inventory: { q: '', low_stock: false, total: 0 },
    deliveries: { status: '', total: 0 },
    users: { q: '', status: '', role: '', total: 0 },
    settings: { conversation: [], whatsapp: null, overview: null },
    whatsapp: {
      threadId: null,
      q: '',
      filter: 'all',
      tab: 'inbox',
      customerQuery: '',
      customerCandidates: null,
    },
    whatsappConnection: { status: null, sdkPromise: null, pending: null, result: null },
    audit: { page: 1, limit: 25, action: '', entity_type: '', q: '', from: '', to: '', total: 0 },
    analytics: { days: 30, from: '', to: '', report: null },
    ai: { productId: null, imageUrl: null, tool: 'square', status: null, products: [], jobs: [], preview: null },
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

  /**
   * Drops DOM writes from a screen the user already left. Renderers keep using
   * `$('#view').innerHTML`, so one guard covers every workspace without
   * touching each render function.
   */
  function installViewGuard() {
    const view = $('#view');
    if (!view) return;
    const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
    if (!descriptor?.get || !descriptor?.set) return;
    Object.defineProperty(view, 'innerHTML', {
      configurable: true,
      get() {
        return descriptor.get.call(this);
      },
      set(value) {
        if (state.renderTarget && state.renderTarget !== state.view) return;
        descriptor.set.call(this, value);
      },
    });
  }

  /**
   * Formats a Decimal string without ever passing through a JS float, so
   * 1234.505 cannot drift and large totals keep every digit.
   */
  function money(value) {
    const raw = String(value ?? '0').trim();
    const negative = raw.startsWith('-');
    const [whole = '0', fraction = ''] = raw.replace(/[^\d.]/g, '').split('.');
    const grouped = (whole || '0').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return `${negative ? '-' : ''}${grouped}.${(fraction + '00').slice(0, 2)} ج.م`;
  }

  function centsOf(value) {
    const raw = String(value ?? '0').trim();
    const negative = raw.startsWith('-');
    const [whole = '0', fraction = ''] = raw.replace(/[^\d.]/g, '').split('.');
    const cents = BigInt(whole || '0') * 100n + BigInt((fraction + '00').slice(0, 2));
    return negative ? -cents : cents;
  }

  function moneyFromCents(cents) {
    const negative = cents < 0n;
    const absolute = negative ? -cents : cents;
    return money(`${negative ? '-' : ''}${absolute / 100n}.${String(absolute % 100n).padStart(2, '0')}`);
  }

  function moneySum(values) {
    return moneyFromCents((values || []).reduce((sum, value) => sum + centsOf(value), 0n));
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

  const WA_SCHEMA_PENDING_AR = 'ترقية قاعدة البيانات المقترحة (006) غير مطبقة بعد؛ هذه الميزة غير متاحة حتى مراجعة الترقية وتطبيقها.';

  function apiErrorMessage(error, fallback = 'تعذّر تنفيذ العملية. حاول مرة أخرى.') {
    const code = String(error?.code || '');
    const status = Number(error?.status) || 0;
    const raw = typeof error?.message === 'string' ? error.message : '';

    if (code === 'SCHEMA_NOT_READY' || /database schema has not been upgraded/i.test(raw)) {
      return WA_SCHEMA_PENDING_AR;
    }
    if (code === 'META_NOT_CONFIGURED') {
      return 'مزامنة القوالب مع Meta تحتاج ضبط WHATSAPP_META_ACCESS_TOKEN و WHATSAPP_META_WABA_ID أولًا.';
    }
    if (code === 'DATABASE_UNAVAILABLE') {
      return 'قاعدة البيانات غير متاحة مؤقتًا. حاول مرة أخرى بعد لحظات.';
    }
    if (code === 'META_SYNC_FAILED') {
      return 'فشلت مزامنة القوالب مع Meta. حاول مرة أخرى بعد قليل.';
    }
    if (code === 'NETWORK_ERROR' || (status === 0 && /failed to fetch|networkerror|load failed|fetch failed/i.test(raw))) {
      return 'تعذّر الاتصال بالخادم. تحقق من الاتصال ثم حاول مرة أخرى.';
    }
    if (/max_user_connections|too many connections|connection_limit|timed out fetching a new connection|pool timed out|can't reach database server/i.test(raw)) {
      return 'تعذّر إكمال الطلب مؤقتًا بسبب ضغط على اتصالات قاعدة البيانات. حاول مرة أخرى بعد لحظات.';
    }
    if (/Free-form attachments.*24 hours/i.test(raw)) {
      return 'لا يمكن إرسال مرفق حر بعد انتهاء نافذة الـ24 ساعة؛ استخدم قالبًا معتمدًا.';
    }
    if (/Free-form (?:text|messages).*24 hours/i.test(raw)) {
      return 'انتهت نافذة الـ24 ساعة للمحادثة؛ لا يمكن إرسال نص حر الآن. استخدم قالبًا معتمدًا.';
    }
    if (/selected customer phone does not exactly match/i.test(raw)) {
      return 'رقم هاتف العميل لا يطابق رقم المحادثة.';
    }
    if (/already exists\. Link the existing customer/i.test(raw)) {
      return 'يوجد عميل مسجّل بنفس رقم الهاتف؛ اربط العميل الموجود بدلًا من إنشاء عميل جديد.';
    }
    if (/already linked to (?:a customer|another customer)/i.test(raw)) {
      return 'المحادثة مرتبطة بعميل بالفعل.';
    }
    if (/linked to a customer by another operator/i.test(raw)) {
      return 'تم ربط المحادثة بعميل بواسطة مستخدم آخر؛ حدّث الصفحة وحاول مرة أخرى.';
    }
    if (/Link a verified customer/i.test(raw)) {
      return 'اربط عميلًا موثّقًا بالمحادثة قبل إنشاء الطلب.';
    }
    if (/Only dead WhatsApp events/i.test(raw)) {
      return 'يمكن إعادة معالجة الأحداث الميتة (dead) فقط.';
    }
    if (/Only failed outbound WhatsApp messages|not eligible for retry/i.test(raw)) {
      return 'يمكن إعادة معالجة الرسائل الصادرة الفاشلة فقط.';
    }
    if (/idempotency key/i.test(raw)) {
      return 'تم استخدام مفتاح التكرار هذا لرسالة مختلفة من قبل.';
    }
    if (/internal server error/i.test(raw)) {
      return 'حدث خطأ مؤقت في الخادم أو ضغط على اتصالات قاعدة البيانات. حاول مرة أخرى بعد لحظات.';
    }
    if (/[\u0600-\u06FF]/.test(raw)) {
      return raw;
    }
    if (code === 'FORBIDDEN' || status === 403) return 'لا تملك صلاحية تنفيذ هذه العملية.';
    if (code === 'NOT_FOUND' || status === 404) return 'العنصر المطلوب غير موجود.';
    if (code === 'VALIDATION_ERROR' || code === 'BAD_REQUEST' || status === 400) {
      return 'بيانات الطلب غير صحيحة. راجع الحقول وحاول مرة أخرى.';
    }
    if (code === 'CONFLICT' || status === 409) {
      return 'تعذّر تنفيذ العملية بسبب تعارض في البيانات. حدّث الصفحة وحاول مرة أخرى.';
    }
    if (status === 503) return 'الخدمة غير متاحة مؤقتًا. حاول مرة أخرى بعد لحظات.';
    if (status >= 500) {
      return 'حدث خطأ مؤقت في الخادم أو ضغط على اتصالات قاعدة البيانات. حاول مرة أخرى بعد لحظات.';
    }
    if (status === 401) return 'انتهت الجلسة، سجّل الدخول من جديد.';
    return fallback;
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

    let response;
    try {
      response = await fetch(path, {
        method: options.method || 'GET',
        headers,
        body: payload,
      });
    } catch {
      const error = new Error('تعذّر الاتصال بالخادم. تحقق من الاتصال ثم حاول مرة أخرى.');
      error.code = 'NETWORK_ERROR';
      error.status = 0;
      throw error;
    }

    if (response.status === 401) {
      logout(true);
      throw new Error('انتهت الجلسة، سجّل الدخول من جديد');
    }

    const contentType = response.headers.get('content-type') || '';
    const body = contentType.includes('application/json')
      ? await response.json()
      : await response.text();

    if (!response.ok) {
      const rawMessage =
        (body && body.error && body.error.message) ||
        (typeof body === 'string' ? body : '') ||
        `فشل الطلب (${response.status})`;
      const error = new Error(rawMessage);
      error.code = body?.error?.code || '';
      error.status = response.status;
      error.details = body?.error?.details;
      error.rawMessage = rawMessage;
      error.message = apiErrorMessage(error);
      throw error;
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
      products: 'products.read', ai: 'products.read', customers: 'customers.read', inventory: 'inventory.read',
      suppliers: 'suppliers.read', deliveries: 'deliveries.manage', agent: 'deliveries.read',
      whatsapp: 'whatsapp.read', distribution: 'distribution.read', finance: 'finance.read',
      notifications: 'notifications.read', users: 'users.manage',
      settings: 'settings.read', audit: 'settings.read',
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
    try {
      await setView(can(viewPermissions.dashboard) ? 'dashboard' : firstView);
    } finally {
      // Start unread-count polling after the first view settles so the initial
      // dashboard load does not compete for the small MySQL connection budget.
      startPolling();
    }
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
      ai: 'استوديو المنتجات بالذكاء الاصطناعي',
      customers: 'العملاء',
      inventory: 'المخزون',
      suppliers: 'الموردون',
      deliveries: 'التوصيل والمندوبون',
      distribution: 'مركز الأتمتة',
      analytics: 'التحليلات',
      users: 'المستخدمون',
      agent: 'مهامي كمندوب',
      notifications: 'الإشعارات',
      finance: 'المالية',
      whatsapp: 'واتساب',
      settings: 'إعدادات النظام',
      audit: 'سجل التدقيق',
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
    state.renderTarget = name;
    view.innerHTML = '<p class="empty">جارٍ التحميل…</p>';
    const loaders = {
      dashboard: renderDashboard,
      orders: renderOrders,
      products: renderProducts,
      ai: renderAiStudio,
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
      whatsapp: renderWhatsappControlCenter,
      settings: renderSettings,
      audit: renderAuditLogs,
    };

    // Render one view at a time and drop views the user has already left.
    // Without this, a slow request can overwrite the screen with stale HTML.
    const run = async () => {
      if (token !== renderToken) return;
      try {
        await (loaders[name] || renderDashboard)();
      } catch (error) {
        if (token === renderToken) {
          view.innerHTML = `<div class="panel"><p class="error">${esc(apiErrorMessage(error))}</p></div>`;
        }
      }
    };

    renderChain = renderChain.then(run, run);
    return renderChain;
  }

  // ── Dashboard ───────────────────────────────────────────────────────────
  async function renderDashboard() {
    // Keep the landing page sequential: /summary already fans out several
    // queries, and the shared MySQL user allows very few connections.
    const summary = await api('/dashboard/summary');
    const trend = await api('/dashboard/trend?days=14').catch(() => null);
    const recent = await api('/orders?page=1&limit=6&sortDir=desc').catch(() => ({ items: [] }));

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
    const orders = (customer.orders || []).map((order) => {
      const payment = (order.payment_intents || []).map((intent) => `${esc(intent.provider)}: ${esc(intent.status)} (${money(intent.amount)})`).join('<br/>') || 'لا توجد دفعات مسجلة';
      return `<tr><td>${esc(order.order_number || order.id)}</td><td>${statusChip(order.status)}</td><td>${money(order.total_price)}</td><td>${esc(payment)}</td><td>${dateTime(order.created_at)}</td></tr>`;
    }).join('');
    $('#modal-body').innerHTML = `<div class="form-heading"><span class="eyebrow">ملف العميل · ${esc(id)}</span><h2>${esc(customer.name)}</h2><p class="muted small">${esc(customer.phone)} · ${esc(customer.source || 'غير محدد')}</p></div><section class="panel"><div class="panel-head"><h3>سجل الطلبات والمدفوعات</h3><span class="subtle-count">${(customer.orders || []).length} طلب</span></div><div class="table-wrap"><table><thead><tr><th>الطلب</th><th>الحالة</th><th>القيمة</th><th>الدفعات</th><th>التاريخ</th></tr></thead><tbody>${orders || '<tr><td colspan="5" class="empty">لا توجد طلبات</td></tr>'}</tbody></table></div></section>${can('customers.update') ? `<form class="form-grid" data-form="customer-update" data-id="${customer.id}"><label>الاسم<input name="name" required maxlength="100" value="${esc(customer.name)}"/></label><label>الهاتف<input name="phone" required maxlength="20" dir="ltr" value="${esc(customer.phone)}"/></label><label>المصدر<input name="source" maxlength="20" value="${esc(customer.source || '')}"/></label><label>العنوان<input name="address" maxlength="255" value="${esc(customer.address || '')}"/></label><div class="form-actions span-2"><button class="btn primary" type="submit">حفظ التعديلات</button></div></form>` : ''}`;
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
    const debts = (supplier.supplier_debts || []).map((debt) => `<tr><td>${dateTime(debt.created_at)}</td><td>${money(debt.amount)}</td><td>${esc(debt.status || '—')}</td><td>${esc(debt.description || '—')}</td></tr>`).join('');
    const confirmations = (supplier.confirmations || []).map((confirmation) => `<tr><td>${dateTime(confirmation.requested_at)}</td><td>${esc(confirmation.orders?.order_number || confirmation.order_id)}</td><td>${esc(confirmation.response || 'بانتظار الرد')}</td><td>${confirmation.confirmed_price == null ? '—' : money(confirmation.confirmed_price)}</td><td>${esc(confirmation.confirmed_qty ?? '—')}</td></tr>`).join('');
    $('#modal-body').innerHTML = `<div class="form-heading"><span class="eyebrow">ملف المورد · ${esc(String(supplier.id))}</span><h2>${esc(supplier.name)}</h2></div><section class="panel"><h3>أوامر المورد</h3><div class="table-wrap"><table><thead><tr><th>المعرف</th><th>الحالة</th><th>التكلفة</th><th>المتبقي</th></tr></thead><tbody>${orders || '<tr><td colspan="4" class="empty">لا توجد أوامر</td></tr>'}</tbody></table></div></section><section class="panel"><h3>المدفوعات</h3><div class="table-wrap"><table><thead><tr><th>التاريخ</th><th>المبلغ</th><th>الوسيلة</th></tr></thead><tbody>${payments || '<tr><td colspan="3" class="empty">لا توجد مدفوعات</td></tr>'}</tbody></table></div></section><section class="panel"><h3>الديون والمستحقات</h3><div class="table-wrap"><table><thead><tr><th>التاريخ</th><th>المبلغ</th><th>الحالة</th><th>الوصف</th></tr></thead><tbody>${debts || '<tr><td colspan="4" class="empty">لا توجد ديون مسجلة</td></tr>'}</tbody></table></div></section><section class="panel"><h3>تأكيدات المورد للطلبات</h3><div class="table-wrap"><table><thead><tr><th>تاريخ الطلب</th><th>الطلب</th><th>الرد</th><th>السعر المؤكد</th><th>الكمية</th></tr></thead><tbody>${confirmations || '<tr><td colspan="5" class="empty">لا توجد تأكيدات</td></tr>'}</tbody></table></div></section>${can('suppliers.manage') ? `<form class="form-grid" data-form="supplier-update" data-id="${esc(String(supplier.id))}"><label class="span-2">اسم المورد<input name="name" required maxlength="100" value="${esc(supplier.name)}"/></label><div class="form-actions span-2"><button class="btn primary">حفظ الاسم</button></div></form>` : ''}`;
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

  async function openAgentEdit(agent) {
    $('#modal-body').innerHTML = `<div class="form-heading"><span class="eyebrow">فريق التوصيل · ${esc(agent.username)}</span><h2>تعديل ملف المندوب</h2></div><form class="form-grid" data-form="agent-update" data-id="${esc(agent.id)}"><label>الهاتف<input name="phone" required minlength="8" maxlength="20" dir="ltr" value="${esc(agent.phone || '')}"/></label><label>المنطقة<input name="zone" maxlength="100" value="${esc(agent.zone || '')}"/></label><label>السعة اليومية<input name="daily_capacity" type="number" min="1" max="200" value="${esc(agent.daily_capacity || 10)}"/></label><div class="form-actions span-2"><button class="btn primary">حفظ الملف</button></div></form>`;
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

  // ── WhatsApp Control Center ─────────────────────────────────────────────
  const WA_FILTER_LABELS = {
    all: 'الكل',
    unread: 'غير مقروء',
    linked: 'مرتبط بعميل',
    unlinked: 'غير مرتبط',
    open: 'مفتوح',
    closed: 'مغلق',
  };
  const WA_MESSAGE_STATUS_LABELS = {
    queued: 'في الطابور',
    sending: 'جارٍ الإرسال',
    accepted: 'مقبولة',
    sent: 'تم الإرسال',
    delivered: 'تم التسليم',
    read: 'تمت القراءة',
    failed: 'فشل',
  };
  const WA_TEMPLATE_STATUS_LABELS = { Approved: 'Approved · معتمد', Pending: 'Pending · قيد المراجعة', Rejected: 'Rejected · مرفوض' };
  const WA_TEMPLATE_STATUS_TONE = { Approved: 'ok', Pending: 'warn', Rejected: 'bad' };
  const WA_ORDER_STATUS_LABELS = {
    order_confirmation: 'تأكيد الطلب',
    shipped: 'تم الشحن',
    out_for_delivery: 'مع المندوب',
    delivered: 'تم التسليم',
    cancelled: 'ملغي',
    postponed: 'مؤجل',
  };
  const WA_DAY_LABELS = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
  const WA_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'audio/ogg', 'audio/mpeg', 'audio/mp4', 'video/mp4', 'application/pdf'];
  const WA_MATCH_TYPE_LABELS = { contains: 'يحتوي على', exact: 'مطابق تمامًا', starts_with: 'يبدأ بـ' };
  const WA_REPLY_TYPE_LABELS = { text: 'نص حر', template: 'قالب' };
  const WA_WORKER_STATUS_LABELS = { alive: 'نبض مسجَّل حديثًا', stale: 'نبض قديم', not_tracked: 'غير متتبَّع' };
  let waCountdownTimer = null;

  async function waApiCall(run) {
    try {
      return await run();
    } catch (error) {
      const friendly = new Error(apiErrorMessage(error));
      friendly.code = error?.code || '';
      friendly.status = error?.status;
      friendly.details = error?.details;
      friendly.rawMessage = error?.rawMessage || error?.message || '';
      throw friendly;
    }
  }

  function whatsAppSchemaPendingHtml() {
    return `
      <section class="panel wa-schema-pending" role="status">
        <span class="eyebrow">DATABASE UPGRADE PENDING</span>
        <h3>ترقية قاعدة البيانات الخاصة بصندوق واتساب (المقترح 004) غير مطبقة بعد</h3>
        <p>لم يتم تعديل قاعدة البيانات الحالية. صندوق المحادثات والإرسال لن يعمل قبل مراجعة الترقية وتطبيقها على بيئة اختبار معتمدة.</p>
        <p class="muted small">يمكنك مراجعة حالة الربط الرسمي عبر Meta من صفحة الإعدادات. الإرسال الحي ما زال معطّلًا.</p>
        <div class="wa-connection-actions">
          <button class="btn primary" data-view="settings">فتح إعدادات ربط واتساب الرسمي</button>
        </div>
      </section>`;
  }

  function formatWaRemaining(totalSeconds) {
    const safe = Math.max(0, Math.floor(Number(totalSeconds) || 0));
    const hours = String(Math.floor(safe / 3600)).padStart(2, '0');
    const minutes = String(Math.floor((safe % 3600) / 60)).padStart(2, '0');
    const seconds = String(safe % 60).padStart(2, '0');
    return `${hours}:${minutes}:${seconds}`;
  }

  function startWaCountdownTicker() {
    if (waCountdownTimer) clearInterval(waCountdownTimer);
    const tick = () => {
      const nodes = $$('[data-wa-expires-at]');
      if (!nodes.length) {
        if (waCountdownTimer) clearInterval(waCountdownTimer);
        waCountdownTimer = null;
        return;
      }
      for (const node of nodes) {
        const expiresAt = Date.parse(node.dataset.waExpiresAt || '');
        if (!Number.isFinite(expiresAt)) continue;
        node.textContent = formatWaRemaining((expiresAt - Date.now()) / 1000);
      }
    };
    tick();
    waCountdownTimer = setInterval(tick, 1000);
  }

  function waMessageStatusLabel(status) {
    return WA_MESSAGE_STATUS_LABELS[status] || recordStatus(status) || '—';
  }

  function waMessageStatusTone(status) {
    if (status === 'delivered' || status === 'read') return 'ok';
    if (status === 'failed') return 'bad';
    if (status === 'accepted' || status === 'sent') return 'info';
    return 'warn';
  }

  function waTemplateStatusChip(status) {
    return `<span class="chip ${WA_TEMPLATE_STATUS_TONE[status] || ''}">${esc(WA_TEMPLATE_STATUS_LABELS[status] || status || '—')}</span>`;
  }

  async function renderWhatsappControlCenter() {
    if (!can('whatsapp.read')) {
      $('#view').innerHTML = '<section class="panel empty">لا تملك صلاحية عرض مركز تحكم واتساب.</section>';
      return;
    }
    const tab = state.whatsapp.tab || 'inbox';
    let body = '';
    try {
      if (tab === 'templates') body = await buildWhatsAppTemplatesTab();
      else if (tab === 'automation') body = await buildWhatsAppAutomationTab();
      else if (tab === 'health') body = await buildWhatsAppHealthTab();
      else body = await buildWhatsAppInboxTab();
    } catch (error) {
      if (error?.code !== 'SCHEMA_NOT_READY') throw error;
      body = whatsAppSchemaPendingHtml();
    }
    const tabs = [
      ['inbox', 'المحادثات المباشرة'],
      ['templates', 'القوالب'],
      ['automation', 'الأتمتة'],
      ['health', 'الإعدادات والصحة'],
    ].map(([key, label]) =>
      `<button type="button" class="wa-tab ${tab === key ? 'active' : ''}" data-action="whatsapp-tab" data-tab="${key}">${label}</button>`,
    ).join('');
    $('#view').innerHTML = `
      <section class="welcome-row">
        <div><span class="eyebrow">WHATSAPP CONTROL CENTER</span><h2>مركز تحكم واتساب</h2><p class="muted">المحادثات، القوالب، الأتمتة، والصحة في مكان واحد. الإرسال الحي معطّل افتراضيًا.</p></div>
        <button class="btn ghost" data-action="whatsapp-refresh">↻ تحديث</button>
      </section>
      <div class="wa-tabs" role="tablist">${tabs}</div>
      ${body}`;
    if (tab === 'inbox') startWaCountdownTicker();
  }

  async function renderWhatsapp() {
    return renderWhatsappControlCenter();
  }

  async function buildWhatsAppInboxTab() {
    const filter = WA_FILTER_LABELS[state.whatsapp.filter] ? state.whatsapp.filter : 'all';
    state.whatsapp.filter = filter;
    const query = new URLSearchParams({ page: '1', limit: '50', sortDir: 'desc' });
    if (state.whatsapp.q) query.set('q', state.whatsapp.q);
    if (filter !== 'all') query.set('filter', filter);

    // Sequential reads avoid a burst of concurrent Prisma queries against the
    // small shared connection pool on first paint.
    const threadsResult = await api(`/whatsapp/threads?${query.toString()}`);
    const quickRepliesResult = await api('/whatsapp/quick-replies?page=1&limit=100').catch((error) => {
      if (error?.code === 'SCHEMA_NOT_READY') return { unavailable: true, items: [] };
      throw error;
    });
    const templates = await api('/whatsapp/templates').catch(() => []);

    const threads = threadsResult.items || [];
    if (!threads.some((item) => Number(item.id) === Number(state.whatsapp.threadId))) {
      state.whatsapp.threadId = threads[0]?.id ?? null;
    }

    let active = null;
    if (state.whatsapp.threadId) {
      active = await api(`/whatsapp/threads/${state.whatsapp.threadId}`);
      if (active.unread_count) {
        await api(`/whatsapp/threads/${state.whatsapp.threadId}/read`, { method: 'POST', body: {} });
        active.unread_count = 0;
        const selected = threads.find((item) => Number(item.id) === Number(active.id));
        if (selected) selected.unread_count = 0;
      }
    }

    // Order items are only rendered for an active conversation linked to a
    // customer; skip that request when the order form cannot be used.
    const orderOptions = active?.customer_id && can('orders.create') && can('products.read')
      ? await api('/whatsapp/order-options').catch(() => [])
      : [];

    const quickReplies = quickRepliesResult.items || [];
    const quickRepliesUnavailable = Boolean(quickRepliesResult.unavailable);
    const activeQuickReplies = quickReplies.filter((item) => item.is_active !== false);
    const canManage = can('whatsapp.manage');

    const threadRows = threads.map((thread) => {
      const selected = Number(thread.id) === Number(active?.id);
      const closed = thread.status === 'closed';
      return `<button class="wa-thread ${selected ? 'active' : ''}" type="button" data-action="whatsapp-open-thread" data-id="${esc(thread.id)}">
        <span class="wa-thread-top"><strong>${esc(thread.customers?.name || thread.display_name || 'محادثة جديدة')}</strong><span>${closed ? '<span class="chip muted">مغلق</span>' : ''}${thread.unread_count ? `<span class="chip warn">${esc(thread.unread_count)}</span>` : ''}</span></span>
        <span class="wa-thread-phone" dir="ltr">${esc(thread.phone || '—')}</span>
        <span class="wa-thread-time">${thread.last_message_at ? dateTime(thread.last_message_at) : '—'}</span>
      </button>`;
    }).join('');

    const messages = (active?.messages || []).map((message) => {
      const isInbound = message.direction === 'inbound';
      const canRetry = message.status === 'failed' && message.direction === 'outbound' && can('whatsapp.send');
      const receipts = [
        message.accepted_at ? `قُبلت ${dateTime(message.accepted_at)}` : '',
        message.delivered_at ? `سُلّمت ${dateTime(message.delivered_at)}` : '',
        message.read_at ? `قُرئت ${dateTime(message.read_at)}` : '',
        message.failed_at ? `فشلت ${dateTime(message.failed_at)}` : '',
      ].filter(Boolean).join(' · ');
      const failure = message.status === 'failed'
        ? `<div class="wa-failure">سبب الفشل: ${esc(message.error_message || message.error_code || 'غير معروف')}${message.error_code ? ` · الرمز: ${esc(message.error_code)}` : ''}</div>`
        : '';
      return `<article class="wa-message ${isInbound ? 'incoming' : 'outgoing'}">
        <div class="wa-message-body">${esc(message.message || 'محتوى الرسالة غير متاح')}</div>
        <div class="wa-message-meta">
          <span>${dateTime(message.created_at)}</span>
          <span class="chip ${waMessageStatusTone(message.status)}">${esc(waMessageStatusLabel(message.status))}</span>
          ${canRetry ? `<button class="btn small" type="button" data-action="whatsapp-reprocess-message" data-id="${esc(message.id)}">إعادة المحاولة</button>` : ''}
        </div>
        ${receipts ? `<div class="wa-message-receipt">${esc(receipts)}</div>` : ''}
        ${failure}
      </article>`;
    }).join('');

    const sw = active?.service_window;
    let serviceBanner = '';
    let withinWindow = true;
    if (active) {
      if (sw?.state === 'open' && sw.expires_at) {
        withinWindow = true;
        serviceBanner = `<div class="wa-service-banner">
          <span>نافذة خدمة العميل مفتوحة — متبقٍ <strong data-wa-expires-at="${esc(sw.expires_at)}">${formatWaRemaining(sw.remaining_seconds)}</strong></span>
          <span class="muted small">نص حر متاح خلال 24 ساعة من آخر رسالة واردة.</span>
        </div>`;
      } else if (sw?.state === 'expired') {
        withinWindow = false;
        serviceBanner = `<div class="wa-service-banner bad">
          <strong>انتهت نافذة الـ24 ساعة.</strong>
          <span>لا يمكن إرسال نص حر الآن — استخدم قالبًا معتمدًا فقط.</span>
        </div>`;
      } else if (sw?.state === 'no_inbound') {
        withinWindow = false;
        serviceBanner = `<div class="wa-service-banner warn">
          <strong>لا توجد رسالة واردة حديثة.</strong>
          <span>ابدأ بقالب معتمد قبل إرسال نص حر.</span>
        </div>`;
      }
    }

    const linkedOrders = (active?.linked_orders || []).map((order) => `
      <li><a href="#" data-action="whatsapp-open-order" data-id="${esc(order.id)}">${esc(order.order_number || order.id)}</a> ${statusChip(order.status)}</li>
    `).join('');
    const customer = active?.customers || null;
    const summary = active?.customer_summary;

    let customerPanel = '';
    if (active) {
      if (!customer) {
        const candidates = Array.isArray(state.whatsapp.customerCandidates) ? state.whatsapp.customerCandidates : null;
        const candidatesHtml = candidates === null
          ? ''
          : (candidates.length
            ? `<ul class="wa-candidate-list">${candidates.map((candidate) => `<li>
                <div class="wa-candidate-head">
                  <div><strong>${esc(candidate.name)}</strong><div class="muted small" dir="ltr">${esc(candidate.phone)}</div></div>
                  <div class="wa-candidate-head">
                    ${candidate.phone_matches_thread ? '<span class="chip ok">هاتف مطابق</span>' : ''}
                    ${can('customers.update') ? `<button class="btn small" type="button" data-action="whatsapp-link-candidate" data-id="${esc(candidate.id)}">ربط</button>` : ''}
                  </div>
                </div>
              </li>`).join('')}</ul>`
            : '<p class="muted small">لا توجد نتائج مطابقة.</p>');
        customerPanel = `<div class="wa-side-card">
          <h4>ربط العميل</h4>
          <p class="muted small">هذه المحادثة غير مرتبطة بعميل.</p>
          ${can('customers.create') ? `<form class="form-grid" data-form="whatsapp-customer-create">
            <label class="span-2">إنشاء عميل من المحادثة — الاسم<input name="name" value="${esc(active.display_name || '')}" maxlength="100" required /></label>
            <label class="span-2">الهاتف<input name="phone" value="${esc(active.phone || '')}" dir="ltr" maxlength="30" required /></label>
            <div class="form-actions span-2"><button class="btn primary small" type="submit">إنشاء عميل من المحادثة</button></div>
          </form>` : '<p class="muted small">إنشاء عميل جديد يتطلب صلاحية العملاء.</p>'}
          ${can('customers.read') ? `<form class="filters" data-form="whatsapp-customer-search">
            <input name="q" value="${esc(state.whatsapp.customerQuery || '')}" placeholder="بحث بالاسم أو الهاتف" maxlength="100" required />
            <button class="btn small" type="submit">بحث</button>
          </form>
          <strong class="small">ربط بعميل موجود</strong>
          ${candidatesHtml}` : ''}
        </div>`;
      } else {
        const totalSpent = summary?.total_spent != null ? money(summary.total_spent) : '—';
        const ordersCount = summary?.orders_count != null ? summary.orders_count : (summary?.available === false ? '—' : '0');
        const recentOrders = summary?.recent_orders || [];
        const recentHtml = recentOrders.length
          ? `<ul class="wa-wa-list">${recentOrders.map((order) => `<li>
              <div class="wa-candidate-head">
                <a href="#" data-action="whatsapp-open-order" data-id="${esc(order.id)}">${esc(order.order_number || order.id)}</a>
                ${statusChip(order.status)}
              </div>
              <span class="muted small">${money(order.total_price ?? '0')} · ${dateTime(order.created_at)}</span>
            </li>`).join('')}</ul>`
          : (linkedOrders
            ? `<ul class="wa-wa-list">${linkedOrders}</ul>`
            : '<p class="muted small">لا توجد طلبات لهذا العميل بعد.</p>');
        customerPanel = `<div class="wa-side-card">
          <h4>بيانات العميل</h4>
          <div><strong>${esc(customer.name)}</strong><div class="muted small" dir="ltr">${esc(customer.phone)}</div></div>
          <div class="wa-count-grid">
            <div class="wa-count-card"><span>إجمالي الإنفاق</span><strong>${esc(totalSpent)}</strong></div>
            <div class="wa-count-card"><span>عدد الطلبات</span><strong>${esc(ordersCount)}</strong></div>
          </div>
          <strong class="small">أحدث الطلبات</strong>
          ${recentHtml}
          ${summary?.available === false ? '<span class="chip warn">ملخص الطلبات غير متاح مؤقتًا</span>' : ''}
        </div>`;
      }
    }

    const notes = active?.internal_notes;
    const notesAvailable = notes?.available !== false;
    const notesItems = notes?.items || [];
    const notesPanel = active ? `<div class="wa-side-card">
      <h4>ملاحظات داخلية</h4>
      <p class="muted small">ملاحظات للفريق فقط؛ لا تُرسل للعميل ولا تدخل صندوق الإرسال.</p>
      ${!notesAvailable ? '<span class="chip warn">تتطلب ترقية قاعدة البيانات (006)</span>' : `
        <ul class="wa-note-list">${notesItems.length
          ? notesItems.map((note) => `<li>
              <div>${esc(note.body)}</div>
              <div class="wa-candidate-head">
                <span class="muted small">${esc(note.author_name || (note.author_id ? `#${note.author_id}` : 'فريق'))} · ${dateTime(note.created_at)}</span>
                ${canManage ? `<button class="btn small" type="button" data-action="whatsapp-note-delete" data-note="${esc(note.id)}">حذف</button>` : ''}
              </div>
            </li>`).join('')
          : '<li class="muted small">لا توجد ملاحظات بعد.</li>'}</ul>
        ${canManage ? `<form class="form-grid" data-form="whatsapp-note-create">
          <label class="span-2">ملاحظة جديدة<textarea name="body" rows="2" maxlength="2000" required></textarea></label>
          <div class="form-actions span-2"><button class="btn small" type="submit">إضافة ملاحظة داخلية</button></div>
        </form>` : ''}`}
    </div>` : '';

    const templateOptions = (templates || []).map((item) =>
      `<option value="${esc(item.name)}" data-language="${esc(item.language)}">${esc(item.name)} · ${esc(item.language)}</option>`,
    ).join('');
    const variantOptions = (orderOptions || []).filter((item) => Number(item.available_qty) > 0).map((item) =>
      `<option value="${esc(item.id)}">${esc(item.product_name)} · ${esc(item.color)} ${esc(item.size || '')} · ${esc(item.sku)} · متاح ${esc(item.available_qty)}</option>`,
    ).join('');
    const orderRowHtml = `<div class="wa-order-item" data-wa-order-item>
      <label>الصنف<select name="variant_id" required>${variantOptions || '<option value="">لا توجد أصناف متاحة</option>'}</select></label>
      <label>الكمية<input name="quantity" type="number" min="1" max="999" value="1" required /></label>
      <button type="button" class="btn small ghost" data-action="whatsapp-order-item-remove">حذف</button>
    </div>`;

    const quickReplyUse = activeQuickReplies.map((item) =>
      `<button type="button" class="btn small" data-action="whatsapp-quick-use" data-body="${esc(item.body)}" title="${esc(item.category || '')}">${esc(item.title)}</button>`,
    ).join('');

    const quickReplyManage = active ? `<details class="wa-panel-details">
      <summary>الردود السريعة (${quickReplies.length})</summary>
      ${quickRepliesUnavailable ? `<p class="muted small">${esc(WA_SCHEMA_PENDING_AR)}</p>` : `
        <p class="muted small">الردود السريعة تُدرج النص في نموذج الرسالة ولا تُرسل تلقائيًا.</p>
        ${quickReplies.length ? `<ul class="wa-wa-list">${quickReplies.map((item) => `<li>
          <div class="wa-candidate-head"><strong>${esc(item.title)}</strong><span>${item.is_active === false ? '<span class="chip muted">معطّل</span>' : '<span class="chip ok">نشط</span>'}<span class="chip">${esc(item.category || 'general')}</span></span></div>
          <span class="muted small">${esc(item.body)}</span>
          ${canManage ? `<div class="wa-candidate-head">
            <button class="btn small" type="button" data-action="whatsapp-quick-edit" data-id="${esc(item.id)}" data-title="${esc(item.title)}" data-body="${esc(item.body)}" data-category="${esc(item.category || 'general')}">تعديل</button>
            <button class="btn small" type="button" data-action="whatsapp-quick-delete" data-id="${esc(item.id)}" data-title="${esc(item.title)}">حذف</button>
          </div>` : ''}
        </li>`).join('')}</ul>` : '<p class="muted small">لا توجد ردود سريعة بعد.</p>'}
        ${canManage ? `<form class="form-grid" data-form="whatsapp-quick-create">
          <label>العنوان<input name="title" maxlength="120" required placeholder="مثال: الشحن" /></label>
          <label>التصنيف<input name="category" maxlength="40" value="general" /></label>
          <label class="span-2">النص<textarea name="body" rows="2" maxlength="4096" required></textarea></label>
          <div class="form-actions span-2"><button class="btn small" type="submit">إضافة رد سريع</button></div>
        </form>` : ''}`}
    </details>` : '';

    return `
      <section class="wa-inbox-grid" dir="rtl">
        <aside class="panel wa-thread-panel">
          <form class="filters" data-form="whatsapp-search">
            <input name="q" value="${esc(state.whatsapp.q)}" placeholder="بحث بالاسم أو الرقم" aria-label="بحث في المحادثات" />
            <button class="btn" type="submit">بحث</button>
          </form>
          <div class="wa-filter-row">${Object.entries(WA_FILTER_LABELS).map(([key, label]) =>
            `<button type="button" class="chip ${filter === key ? 'active' : ''}" data-action="whatsapp-filter" data-filter="${key}">${label}</button>`,
          ).join('')}</div>
          <div class="wa-thread-list">${threadRows || '<p class="empty">لا توجد محادثات مطابقة.</p>'}</div>
        </aside>
        <section class="panel wa-conversation">
          ${active ? `
            <header class="wa-conversation-head">
              <div><span class="eyebrow">المحادثة #${esc(active.id)}</span><h3>${esc(customer?.name || active.display_name || 'عميل غير مرتبط')}</h3><span dir="ltr">${esc(active.phone || '—')}</span></div>
              <div class="wa-conversation-actions">
                <span class="chip ${active.status === 'closed' ? '' : 'ok'}">${active.status === 'closed' ? 'مغلقة' : 'مفتوحة'}</span>
                <span class="chip ${active.unread_count ? 'warn' : 'ok'}">${active.unread_count ? 'غير مقروءة' : 'مقروءة'}</span>
                ${canManage ? `<button class="btn small" type="button" data-action="whatsapp-toggle-status" data-status="${active.status === 'closed' ? 'open' : 'closed'}">${active.status === 'closed' ? 'إعادة فتح المحادثة' : 'إغلاق المحادثة'}</button>` : ''}
              </div>
            </header>
            ${serviceBanner}
            <div class="wa-conversation-body">
              <div class="wa-conversation-main">
                <div class="wa-message-history">${messages || '<p class="empty">لا توجد رسائل في هذه المحادثة.</p>'}</div>
                <form class="form-grid wa-send-form" data-form="whatsapp-send">
                  <input type="hidden" name="idempotency_key" value="${crypto.randomUUID()}" />
                  ${activeQuickReplies.length ? `<div class="span-2"><span class="muted small">ردود سريعة:</span><div class="wa-filter-row">${quickReplyUse}</div></div>` : ''}
                  <label class="span-2">رسالة نصية (داخل نافذة خدمة العميل 24 ساعة)
                    <textarea id="wa-message-input" name="message" rows="3" maxlength="4096" required ${withinWindow ? '' : 'disabled'}></textarea>
                  </label>
                  <div class="form-actions span-2"><button class="btn primary" type="submit" ${withinWindow ? '' : 'disabled'}>إضافة إلى صندوق الإرسال</button></div>
                </form>
                ${templateOptions ? `<form class="form-grid wa-template-form" data-form="whatsapp-template">
                  <input type="hidden" name="idempotency_key" value="${crypto.randomUUID()}" />
                  <label>قالب معتمد<select name="name" required>${templateOptions}</select></label>
                  <label class="span-2">مكوّنات القالب (JSON اختياري)<textarea name="components" rows="2" placeholder='[{"type":"body","parameters":[{"type":"text","text":"..."}]}]'></textarea></label>
                  <div class="form-actions span-2"><button class="btn" type="submit">إرسال القالب المعتمد</button></div>
                </form>` : '<p class="muted small">لا توجد قوالب معتمدة في قائمة البيئة (WHATSAPP_APPROVED_TEMPLATES).</p>'}
                ${can('orders.create') && can('products.read') ? `<details class="wa-order-create"><summary>إنشاء أوردر سريع من المحادثة</summary>
                  ${customer ? `<form class="form-grid" data-form="whatsapp-order">
                    <input type="hidden" name="idempotency_key" value="${crypto.randomUUID()}" />
                    <div class="span-2">
                      <strong class="small">الأصناف</strong>
                      <div id="wa-order-items">${orderRowHtml}</div>
                      <button type="button" class="btn small" data-action="whatsapp-order-item-add">+ إضافة صنف</button>
                    </div>
                    <label class="span-2">عنوان التوصيل<input name="address" maxlength="500" /></label>
                    <label class="span-2">ملاحظة للطلب<input name="note" maxlength="1000" /></label>
                    <label class="wa-check span-2"><input type="checkbox" name="cod_confirmed" required /> تأكيد العميل على الدفع عند الاستلام (COD)</label>
                    <div class="form-actions span-2"><button class="btn primary" type="submit">إنشاء أوردر سريع من المحادثة</button></div>
                  </form>` : '<p class="muted small">اربط عميلًا أو أنشئ عميلًا من المحادثة أولًا.</p>'}
                </details>` : ''}
                ${can('whatsapp.send') ? `<details class="wa-panel-details">
                  <summary>مرفق / صورة — فحص سياسة الوسائط</summary>
                  <p class="muted small">يتم فحص نوع MIME والحجم وفق media-policy فقط. لا يتم رفع الملف أو إرساله فعليًا في هذه المرحلة.</p>
                  <form class="form-grid" data-form="whatsapp-attachment">
                    <label>نوع MIME<input name="mime_type" list="wa-mime-list" required placeholder="image/jpeg" dir="ltr" /></label>
                    <label>الحجم (بايت)<input name="size_bytes" type="number" min="1" max="16777216" required /></label>
                    <label class="span-2">تعليق (اختياري)<input name="caption" maxlength="1000" /></label>
                    <label class="span-2">اختيار ملف لقراءة نوعه وحجمه فقط (اختياري)<input type="file" data-wa-attachment-file /></label>
                    <div class="form-actions span-2"><button class="btn small" type="submit">فحص المرفق وفق السياسة</button></div>
                  </form>
                  <datalist id="wa-mime-list">${WA_MIME_TYPES.map((mime) => `<option value="${mime}"></option>`).join('')}</datalist>
                </details>` : ''}
                ${quickReplyManage}
              </div>
              <aside class="wa-conversation-side">
                ${customerPanel}
                ${notesPanel}
              </aside>
            </div>
          ` : '<div class="empty wa-empty">اختر محادثة لعرض التفاصيل والرسائل.</div>'}
        </section>
      </section>
      <p class="muted small">الإرسال الفعلي معطّل افتراضيًا. «مقبولة» تعني قبول المزود للطلب فقط وليست تأكيد تسليم.</p>`;
  }

  async function buildWhatsAppTemplatesTab() {
    const catalog = await api('/whatsapp/templates/list');
    const threadsResult = await api('/whatsapp/threads?page=1&limit=100&sortDir=desc').catch(() => ({ items: [] }));
    const items = catalog.items || [];
    const mappings = catalog.mappings || [];
    const threads = threadsResult.items || [];
    const canManage = can('whatsapp.manage');
    const canSend = can('whatsapp.send');
    const schemaReady = catalog.schema_ready !== false;
    const mappingReady = catalog.mapping_schema_ready !== false;
    const approvedTemplates = items.filter((item) => item.status === 'Approved');

    const templateRows = items.length
      ? items.map((template) => `<tr>
          <td><strong dir="ltr">${esc(template.name)}</strong><small class="table-sub" dir="ltr">${esc(template.language)}</small></td>
          <td>${waTemplateStatusChip(template.status)}</td>
          <td>${esc(template.category || '—')}</td>
          <td>${esc(template.source === 'env' ? 'البيئة' : template.source === 'meta' ? 'Meta' : 'محلي')}</td>
          <td>${template.send_ready ? '<span class="chip ok">جاهز للإرسال</span>' : `<span class="chip warn">${template.status === 'Approved' ? 'غير مدرج في قائمة البيئة' : 'غير معتمد'}</span>`}</td>
          <td class="muted small">${template.last_synced_at ? dateTime(template.last_synced_at) : '—'}</td>
          <td>${template.id && template.source === 'local' && canManage ? `<button class="btn small" type="button" data-action="whatsapp-template-delete" data-id="${esc(template.id)}" data-name="${esc(template.name)}">حذف</button>` : ''}</td>
        </tr>`).join('')
      : '<tr><td colspan="7" class="empty">لا توجد قوالب مسجلة بعد.</td></tr>';

    const mappingRows = mappings.map((mapping) => {
      const options = items.filter((item) => item.id !== null && item.status === 'Approved');
      return `<div class="wa-bh-row" style="grid-template-columns: 150px 1fr;">
        <strong>${esc(WA_ORDER_STATUS_LABELS[mapping.status_key] || mapping.status_key)}</strong>
        <select data-wa-map-key="${esc(mapping.status_key)}" ${canManage ? '' : 'disabled'}>
          <option value="">بدون قالب (النص الافتراضي)</option>
          ${options.map((item) => `<option value="${esc(item.id)}" ${Number(item.id) === Number(mapping.template_id) ? 'selected' : ''}>${esc(item.name)} · ${esc(item.language)}${item.send_ready ? ' · جاهز' : ' · خارج قائمة البيئة'}</option>`).join('')}
        </select>
      </div>`;
    }).join('');

    const threadOptions = threads.length
      ? threads.map((thread) => `<option value="${esc(thread.id)}">${esc(thread.customers?.name || thread.display_name || thread.phone || `#${thread.id}`)} · ${esc(thread.phone || '')}</option>`).join('')
      : '<option value="">لا توجد محادثات متاحة</option>';
    const approvedOptions = approvedTemplates.length
      ? approvedTemplates.map((template) => `<option value="${esc(template.name)}" data-language="${esc(template.language)}">${esc(template.name)} · ${esc(template.language)}${template.send_ready ? ' · جاهز' : ' · خارج قائمة البيئة'}</option>`).join('')
      : '<option value="">لا توجد قوالب معتمدة</option>';

    return `
      <div class="wa-stack">
        ${!schemaReady || !mappingReady ? `<section class="panel wa-schema-pending" role="status">
          <span class="eyebrow">006 MIGRATION REQUIRED</span>
          <h3>جداول القوالب وربط الحالات تحتاج ترقية قاعدة البيانات (006)</h3>
          <p class="muted small">القوالب المعتمدة من البيئة تظهر للقراءة فقط. الحفظ المحلي والمزامنة وربط الحالات معطّلة حتى تطبيق الترقية المقترحة.</p>
        </section>` : ''}
        <section class="panel">
          <div class="panel-head">
            <div><span class="eyebrow">MESSAGE TEMPLATES</span><h3>القوالب</h3></div>
            <div class="wa-conversation-actions">
              <span class="chip ${catalog.sync_configured ? 'ok' : 'warn'}">مزامنة Meta: ${catalog.sync_configured ? 'مهيأة' : 'غير مهيأة'}</span>
              <span class="chip ${catalog.live_send_enabled ? 'warn' : 'ok'}">الإرسال الحي: ${catalog.live_send_enabled ? 'مفعّل' : 'معطّل'}</span>
              ${canManage ? `<button class="btn small" type="button" data-action="whatsapp-template-sync" ${schemaReady ? '' : 'disabled'}>↻ مزامنة من Meta</button>` : ''}
            </div>
          </div>
          <p class="muted small">حالات القوالب: Approved / Pending / Rejected. القالب «جاهز للإرسال» فقط عندما يكون معتمدًا ومدرجًا في قائمة البيئة WHATSAPP_APPROVED_TEMPLATES.</p>
          <div class="table-wrap">
            <table>
              <thead><tr><th>القالب</th><th>الحالة</th><th>التصنيف</th><th>المصدر</th><th>الإرسال</th><th>آخر مزامنة</th><th></th></tr></thead>
              <tbody>${templateRows}</tbody>
            </table>
          </div>
          ${canManage ? `<details class="wa-panel-details">
            <summary>إضافة قالب محلي (ربط سريع بالحالات)</summary>
            <p class="muted small">القالب المحلي يساعد على تجهيز الربط؛ الإرسال الفعلي يتطلب إدراجه في قائمة البيئة.</p>
            <form class="form-grid" data-form="whatsapp-template-local">
              <label>الاسم<input name="name" required pattern="[a-z0-9_]{1,512}" dir="ltr" placeholder="order_confirmation" /></label>
              <label>اللغة<input name="language" required pattern="[a-z]{2,3}_[A-Z]{2,4}" dir="ltr" placeholder="ar_EG" /></label>
              <label>التصنيف<input name="category" maxlength="40" placeholder="UTILITY" /></label>
              <label>الحالة<select name="status"><option value="Approved">Approved</option><option value="Pending">Pending</option><option value="Rejected">Rejected</option></select></label>
              <div class="form-actions span-2"><button class="btn" type="submit">حفظ القالب المحلي</button></div>
            </form>
          </details>` : ''}
        </section>
        <section class="panel">
          <div class="panel-head"><div><span class="eyebrow">STATUS MAPPING</span><h3>ربط حالات الطلب بالقوالب</h3></div></div>
          ${mappingReady ? `
            <p class="muted small">عند تغيير حالة الطلب تُستخدم القوالب المعتمدة المدرجة في قائمة البيئة تلقائيًا (وإلا يبقى النص الافتراضي).</p>
            <form data-form="whatsapp-status-mappings">
              <div class="wa-stack">${mappingRows}</div>
              <div class="form-actions" style="margin-top:10px"><button class="btn primary" type="submit" ${canManage ? '' : 'disabled'}>حفظ الربط</button></div>
            </form>`
            : `<p class="muted small">${esc(WA_SCHEMA_PENDING_AR)}</p>`}
        </section>
        ${canSend ? `<section class="panel">
          <div class="panel-head"><div><span class="eyebrow">TEST SEND</span><h3>إرسال تجريبي لقالب</h3></div></div>
          <p class="muted small">${catalog.live_send_enabled
            ? 'WHATSAPP_LIVE_SEND_ENABLED=true: سيتم إضافة القالب المعتمد إلى طابور الإرسال فقط (لا اتصال مباشر بـ Meta).'
            : 'WHATSAPP_LIVE_SEND_ENABLED غير مفعّل: لن تتم إضافة أي رسالة إلى الطابور.'}</p>
          <form class="form-grid" data-form="whatsapp-template-test-send">
            <label>المحادثة<select name="thread_id" required>${threadOptions}</select></label>
            <label>القالب المعتمد<select name="template" required>${approvedOptions}</select></label>
            <div class="form-actions span-2"><button class="btn" type="submit">إرسال تجريبي (وفق حالة الإرسال الحي)</button></div>
          </form>
        </section>` : ''}
      </div>`;
  }

  async function buildWhatsAppAutomationTab() {
    let data;
    try {
      data = await api('/whatsapp/automation');
    } catch (error) {
      if (error?.code === 'SCHEMA_NOT_READY') {
        return `<section class="panel wa-schema-pending" role="status">
          <span class="eyebrow">006 MIGRATION REQUIRED</span>
          <h3>جداول الأتمتة غير جاهزة</h3>
          <p>${esc(WA_SCHEMA_PENDING_AR)}</p>
        </section>`;
      }
      throw error;
    }
    const settings = data.settings || {};
    const triggers = data.keyword_triggers || [];
    const canManage = can('whatsapp.manage');
    const hours = Array.isArray(settings.business_hours) && settings.business_hours.length
      ? settings.business_hours
      : WA_DAY_LABELS.map((_, day) => ({ day, enabled: true, open: '10:00', close: '22:00' }));

    const hoursRows = WA_DAY_LABELS.map((label, day) => {
      const slot = hours.find((item) => Number(item.day) === day) || { day, enabled: false, open: '10:00', close: '22:00' };
      return `<div class="wa-bh-row">
        <span>${label}</span>
        <label class="wa-check"><input type="checkbox" name="bh_enabled_${day}" ${slot.enabled ? 'checked' : ''} /> مفتوح</label>
        <input type="time" name="bh_open_${day}" value="${esc(slot.open)}" />
        <input type="time" name="bh_close_${day}" value="${esc(slot.close)}" />
      </div>`;
    }).join('');

    const triggerFields = (trigger = {}) => `
      <label>الكلمة المفتاحية<input name="keyword" maxlength="100" required value="${esc(trigger.keyword || '')}" placeholder="شحن" /></label>
      <label>طريقة المطابقة<select name="match_type">
        ${Object.entries(WA_MATCH_TYPE_LABELS).map(([key, label]) => `<option value="${key}" ${(trigger.match_type || 'contains') === key ? 'selected' : ''}>${label}</option>`).join('')}
      </select></label>
      <label>نوع الرد<select name="reply_type">
        ${Object.entries(WA_REPLY_TYPE_LABELS).map(([key, label]) => `<option value="${key}" ${(trigger.reply_type || 'text') === key ? 'selected' : ''}>${label}</option>`).join('')}
      </select></label>
      <label>الأولوية<input name="priority" type="number" min="-1000" max="1000" value="${esc(trigger.priority ?? 0)}" /></label>
      <label class="span-2">نص الرد (عند نوع الرد «نص حر»)<textarea name="reply_text" rows="2" maxlength="4096">${esc(trigger.reply_text || '')}</textarea></label>
      <label>اسم القالب (عند نوع الرد «قالب»)<input name="template_name" maxlength="512" dir="ltr" value="${esc(trigger.template_name || '')}" placeholder="shipping_update" /></label>
      <label>لغة القالب<input name="template_language" maxlength="16" dir="ltr" value="${esc(trigger.template_language || '')}" placeholder="ar_EG" /></label>
      <label class="wa-check"><input type="checkbox" name="is_active" ${trigger.is_active === false ? '' : 'checked'} /> نشط</label>`;

    const triggerRows = triggers.length
      ? triggers.map((trigger) => `<li>
          <details>
            <summary>
              <strong>${esc(trigger.keyword)}</strong>
              <span class="chip">${esc(WA_MATCH_TYPE_LABELS[trigger.match_type] || trigger.match_type)}</span>
              <span class="chip">${esc(WA_REPLY_TYPE_LABELS[trigger.reply_type] || trigger.reply_type)}</span>
              <span class="chip ${trigger.is_active ? 'ok' : 'muted'}">${trigger.is_active ? 'نشط' : 'معطّل'}</span>
              <span class="muted small">أولوية ${esc(trigger.priority)}</span>
            </summary>
            ${canManage ? `<form class="form-grid" data-form="whatsapp-trigger-update" data-id="${esc(trigger.id)}">
              ${triggerFields(trigger)}
              <div class="form-actions span-2"><button class="btn primary small" type="submit">حفظ التعديلات</button></div>
            </form>` : `<p class="muted small">الرد: ${esc(trigger.reply_type === 'template' ? `${trigger.template_name || ''} (${trigger.template_language || ''})` : (trigger.reply_text || '—'))}</p>`}
          </details>
          ${canManage ? `<div class="wa-candidate-head">
            <button class="btn small" type="button" data-action="whatsapp-trigger-toggle" data-id="${esc(trigger.id)}" data-active="${trigger.is_active ? 'true' : 'false'}">${trigger.is_active ? 'تعطيل' : 'تفعيل'}</button>
            <button class="btn small" type="button" data-action="whatsapp-trigger-delete" data-id="${esc(trigger.id)}" data-keyword="${esc(trigger.keyword)}">حذف</button>
          </div>` : ''}
        </li>`).join('')
      : '<li class="muted small">لا توجد مشغّلات كلمات مفتاحية بعد.</li>';

    return `
      <div class="wa-stack">
        <section class="panel">
          <div class="panel-head"><div><span class="eyebrow">AUTOMATION</span><h3>الترحيب وساعات العمل وإشعارات الطلبات</h3></div></div>
          <form class="form-grid" data-form="whatsapp-automation-settings">
            <fieldset class="span-2 wa-plain-fieldset" ${canManage ? '' : 'disabled'}>
              <label class="wa-check"><input type="checkbox" name="welcome_enabled" ${settings.welcome_enabled ? 'checked' : ''} /> تفعيل رسالة الترحيب</label>
              <label>نص رسالة الترحيب<textarea name="welcome_message" rows="2" maxlength="4096">${esc(settings.welcome_message || '')}</textarea></label>
              <label class="wa-check"><input type="checkbox" name="out_of_hours_enabled" ${settings.out_of_hours_enabled ? 'checked' : ''} /> تفعيل رسالة خارج ساعات العمل</label>
              <label>نص خارج ساعات العمل<textarea name="out_of_hours_message" rows="2" maxlength="4096">${esc(settings.out_of_hours_message || '')}</textarea></label>
              <label>المنطقة الزمنية<input name="timezone" value="${esc(settings.timezone || 'Africa/Cairo')}" dir="ltr" maxlength="64" required /></label>
              <label class="wa-check"><input type="checkbox" name="order_status_notifications_enabled" ${settings.order_status_notifications_enabled !== false ? 'checked' : ''} /> إرسال إشعارات حالة الطلب تلقائيًا عبر واتساب</label>
              <fieldset class="wa-plain-fieldset">
                <legend>ساعات العمل</legend>
                ${hoursRows}
              </fieldset>
            </fieldset>
            <div class="form-actions span-2"><button class="btn primary" type="submit" ${canManage ? '' : 'disabled'}>حفظ إعدادات الأتمتة</button></div>
          </form>
        </section>
        <section class="panel">
          <div class="panel-head"><div><span class="eyebrow">KEYWORD TRIGGERS</span><h3>مشغّلات الكلمات المفتاحية</h3></div></div>
          <p class="muted small">أمثلة: «شحن»، «سعر»، «أوردر». تُطابق الكلمات مع تطبيع عربي مبسط (همزات/تشكيل/أرقام عربية).</p>
          <ul class="wa-wa-list">${triggerRows}</ul>
          ${canManage ? `<details class="wa-panel-details" style="margin-top:12px">
            <summary>إضافة مشغّل كلمة مفتاحية</summary>
            <form class="form-grid" data-form="whatsapp-trigger-create">
              ${triggerFields()}
              <div class="form-actions span-2"><button class="btn primary small" type="submit">إنشاء المشغّل</button></div>
            </form>
          </details>` : ''}
        </section>
      </div>`;
  }

  async function buildWhatsAppHealthTab() {
    const health = await api('/whatsapp/health');
    const envRows = (health.env || []).map((item) => `<li>
      <span dir="ltr">${esc(item.key)}</span>
      <span class="chip ${item.status === 'configured' ? 'ok' : 'warn'}">${item.status === 'configured' ? 'configured' : 'missing'}</span>
    </li>`).join('');
    const webhook = health.webhook || {};
    const lastEvent = webhook.last_event;
    const worker = health.worker || {};
    const workerStatus = worker.status || 'not_tracked';
    const events = health.events || {};
    const outbound = health.outbound || {};
    const deadEvents = health.errors?.dead_events || [];
    const failedMessages = health.errors?.failed_messages || [];
    const countCard = (label, value) => `<div class="wa-count-card"><span>${esc(label)}</span><strong>${esc(value ?? 0)}</strong></div>`;

    const deadEventRows = deadEvents.length
      ? deadEvents.map((event) => `<tr>
          <td dir="ltr">${esc(event.id)}</td>
          <td>${esc(event.event_type)}<small class="table-sub">${esc(event.direction || '')}</small></td>
          <td>${esc(event.attempts ?? 0)}</td>
          <td class="muted small">${esc(event.error || '—')}</td>
          <td class="muted small">${dateTime(event.created_at)}</td>
          <td>${can('whatsapp.manage') ? `<button class="btn small" type="button" data-action="whatsapp-reprocess-event" data-id="${esc(event.id)}">إعادة معالجة الحدث</button>` : ''}</td>
        </tr>`).join('')
      : '<tr><td colspan="6" class="empty">لا توجد أحداث dead.</td></tr>';

    const failedMessageRows = failedMessages.length
      ? failedMessages.map((message) => `<tr>
          <td dir="ltr">${esc(message.id)}</td>
          <td dir="ltr">${esc(message.thread_id ?? '—')}</td>
          <td>${esc(message.message_type || '—')}<small class="table-sub" dir="ltr">${esc(message.phone_last4 ? `••••${message.phone_last4}` : '')}</small></td>
          <td class="muted small">${esc(message.error_code || '—')}<small class="table-sub">${esc(message.error_message || '')}</small></td>
          <td>${esc(message.attempts ?? 0)}</td>
          <td class="muted small">${dateTime(message.failed_at || message.created_at)}</td>
          <td>${can('whatsapp.send') ? `<button class="btn small" type="button" data-action="whatsapp-reprocess-message" data-id="${esc(message.id)}">إعادة معالجة الرسالة</button>` : ''}</td>
        </tr>`).join('')
      : '<tr><td colspan="7" class="empty">لا توجد رسائل فاشلة.</td></tr>';

    return `
      <div class="wa-stack">
        <section class="panel">
          <div class="panel-head">
            <div><span class="eyebrow">ENVIRONMENT · PRESENCE ONLY</span><h3>متغيرات البيئة</h3></div>
            <div class="wa-conversation-actions">
              <span class="chip ${health.flags?.live_send_enabled ? 'warn' : 'ok'}">WHATSAPP_LIVE_SEND_ENABLED: ${health.flags?.live_send_enabled ? 'مفعّل' : 'معطّل'}</span>
              <span class="chip ${health.flags?.meta_enabled ? 'ok' : 'warn'}">WHATSAPP_META_ENABLED: ${health.flags?.meta_enabled ? 'مفعّل' : 'معطّل'}</span>
            </div>
          </div>
          <p class="muted small">تظهر الحالة فقط (configured / missing) دون أي قيم أو أسرار.</p>
          <ul class="wa-config-list">${envRows || '<li class="muted small">غير متاح</li>'}</ul>
        </section>
        <section class="panel">
          <div class="panel-head"><div><span class="eyebrow">WEBHOOK & WORKER</span><h3>حالة الاستقبال والعامل</h3></div></div>
          <div class="wa-count-grid">
            <div class="wa-count-card">
              <span>Webhook</span>
              <strong><span class="chip ${webhook.configured ? 'ok' : 'warn'}">${webhook.configured ? 'مُهيأ' : 'غير مُهيأ'}</span></strong>
              <small class="muted">آخر POST: ${webhook.last_post_at ? dateTime(webhook.last_post_at) : 'لا يوجد'}${lastEvent ? ` · ${esc(lastEvent.event_type)} · ${esc(lastEvent.status)}` : ''}</small>
            </div>
            <div class="wa-count-card">
              <span>bagaza-worker</span>
              <strong><span class="chip ${workerStatus === 'alive' ? 'ok' : 'warn'}">${esc(WA_WORKER_STATUS_LABELS[workerStatus] || workerStatus)}</span></strong>
              <small class="muted">${worker.last_seen_at ? `آخر نبض: ${dateTime(worker.last_seen_at)}` : 'لا يوجد نبض مسجَّل (heartbeat غير متتبَّع).'} ${workerStatus === 'not_tracked' ? 'الحالة لا تؤكد تشغيل العامل فعليًا.' : ''}</small>
              ${worker.failed_cycles !== undefined ? `<small class="muted">دورات فاشلة: ${esc(worker.failed_cycles)}</small>` : ''}
            </div>
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><div><span class="eyebrow">QUEUES</span><h3>عدادات الأحداث والإرسال</h3></div></div>
          ${events.available === false ? `<div class="wa-service-banner warn">جداول أحداث واتساب (004) غير جاهزة — العدادت غير متاحة.</div>` : ''}
          <h4>الأحداث الواردة</h4>
          <div class="wa-count-grid">
            ${countCard('pending', events.pending)}
            ${countCard('processing', events.processing)}
            ${countCard('processed', events.processed)}
            ${countCard('retry', events.retry)}
            ${countCard('dead', events.dead)}
          </div>
          <h4 style="margin-top:12px">الرسائل الصادرة</h4>
          <div class="wa-count-grid">
            ${countCard('queued', outbound.queued)}
            ${countCard('failed', outbound.failed)}
            ${countCard('sending', outbound.sending)}
            ${countCard('accepted', outbound.accepted)}
            ${countCard('delivered', outbound.delivered)}
            ${countCard('read', outbound.read)}
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><div><span class="eyebrow">ERROR REPROCESSING</span><h3>الأخطاء وإعادة المعالجة</h3></div></div>
          <p class="muted small">إعادة المعالجة تعيد العنصر إلى الطابور فقط (pending / queued) ليعالجه worker؛ لا يتم إرسال أي رسالة مباشرة.</p>
          <h4>أحداث dead</h4>
          <div class="table-wrap">
            <table>
              <thead><tr><th>#</th><th>النوع</th><th>المحاولات</th><th>الخطأ</th><th>الوقت</th><th></th></tr></thead>
              <tbody>${deadEventRows}</tbody>
            </table>
          </div>
          <h4 style="margin-top:14px">رسائل فاشلة</h4>
          <div class="table-wrap">
            <table>
              <thead><tr><th>#</th><th>المحادثة</th><th>النوع</th><th>سبب الفشل</th><th>المحاولات</th><th>الوقت</th><th></th></tr></thead>
              <tbody>${failedMessageRows}</tbody>
            </table>
          </div>
        </section>
      </div>`;
  }

  function whatsAppTriggerPayloadFromForm(form) {
    const fd = new FormData(form);
    const replyType = String(fd.get('reply_type') || 'text');
    const payload = {
      keyword: String(fd.get('keyword') || '').trim(),
      match_type: String(fd.get('match_type') || 'contains'),
      reply_type: replyType,
      priority: Number(fd.get('priority') || 0),
      is_active: Boolean(form.querySelector('[name="is_active"]')?.checked),
    };
    if (replyType === 'template') {
      payload.template_name = String(fd.get('template_name') || '').trim() || null;
      payload.template_language = String(fd.get('template_language') || '').trim() || null;
      payload.reply_text = null;
    } else {
      payload.reply_text = String(fd.get('reply_text') || '').trim() || null;
      payload.template_name = null;
      payload.template_language = null;
    }
    return payload;
  }

  // ══════════════════════════════════════════════════════════════════════
  // PHASE 3 — operations workspaces
  // ══════════════════════════════════════════════════════════════════════

  const SUPPLIER_STATUS_LABELS = {
    not_required: 'غير مطلوب',
    pending: 'بانتظار رد المورد',
    available: 'متوفر',
    available_low_qty: 'متوفر بكمية قليلة',
    unavailable: 'غير متوفر',
    price_changed: 'السعر تغيّر',
    timeout: 'انتهت مهلة الرد',
  };

  const ORDER_SOURCE_LABELS = {
    group: 'جروب واتساب',
    dm: 'محادثة مباشرة',
    manual: 'إدخال يدوي',
  };

  const AVAILABILITY_LABELS = {
    stock: 'من المخزون',
    supplier: 'حسب توفر المورد',
  };

  const AI_OPERATION_LABELS = {
    remove_background: 'إزالة الخلفية',
    studio_background: 'خلفية استوديو',
    relight: 'إضاءة احترافية',
    cleanup: 'تنظيف الصورة',
  };

  const AI_JOB_STATUS_LABELS = {
    queued: 'في الطابور',
    processing: 'قيد المعالجة',
    succeeded: 'جاهز',
    failed: 'فشل',
  };

  const SETTLEMENT_METHOD_LABELS = {
    cash: 'نقدي',
    bank_transfer: 'تحويل بنكي',
    wallet: 'محفظة إلكترونية',
  };

  const PRODUCT_STATUS_LABELS = {
    active: 'نشط',
    draft: 'مسودة',
    archived: 'مؤرشف',
    published: 'منشور',
  };

  function labelOf(map, value) {
    return map[value] || value || '—';
  }

  function deltaPercent(current, previous) {
    const left = Number(current);
    const right = Number(previous);
    if (!Number.isFinite(left) || !Number.isFinite(right) || right === 0) return null;
    return Number((((left - right) / Math.abs(right)) * 100).toFixed(1));
  }

  function deltaChip(value, invert = false) {
    if (value === null || value === undefined || Number.isNaN(Number(value))) {
      return '<span class="chip">لا مقارنة</span>';
    }
    const positive = Number(value) >= 0;
    const good = invert ? !positive : positive;
    return `<span class="chip ${good ? 'ok' : 'bad'}">${positive ? '↑' : '↓'} ${Math.abs(Number(value)).toFixed(1)}%</span>`;
  }

  function pctText(value) {
    return value === null || value === undefined ? 'غير متاح' : `${Number(value).toFixed(1)}%`;
  }

  function metricCard(label, value, hint = '', tone = 'teal', icon = '◇') {
    return `<article class="metric-card ${tone}">
      <div class="metric-top"><span>${label}</span><i class="metric-icon">${icon}</i></div>
      <strong>${value}</strong>
      <small>${hint}</small>
    </article>`;
  }

  function emptyRow(colspan, text) {
    return `<tr><td colspan="${colspan}" class="empty">${text}</td></tr>`;
  }

  function productTitle(product) {
    if (!product) return 'منتج';
    const code = product.code ? ` · ${product.code}` : '';
    return `${product.name || 'منتج'}${code}`;
  }

  function barList(rows, emptyText = 'لا توجد بيانات كافية') {
    if (!rows || !rows.length) return `<p class="empty">${emptyText}</p>`;
    const max = Math.max(...rows.map((row) => Number(row.revenue) || 0), 1);
    return `<div class="bar-list">${rows
      .map((row) => {
        const width = Math.max(2, (Number(row.revenue) || 0) / max * 100);
        return `<div class="bar-row">
          <div class="bar-head"><span>${esc(row.name)}${row.color ? ` · ${esc(row.color)}` : ''}</span><strong>${money(row.revenue)}</strong></div>
          <div class="bar-track"><span style="width:${width}%"></span></div>
          <small class="muted">${esc(row.quantity)} وحدة · هامش ${money(row.margin)}${row.margin_pct == null ? '' : ` · ${esc(row.margin_pct)}%`}</small>
        </div>`;
      })
      .join('')}</div>`;
  }

  // ── AI Product Studio ──────────────────────────────────────────────────
  function loadImageForCanvas(url) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.crossOrigin = 'anonymous';
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('تعذر تحميل الصورة داخل المتصفح للرسم المحلي'));
      image.src = url;
    });
  }

  async function drawAiPreview() {
    const canvas = $('#ai-canvas');
    if (!canvas || !state.ai.imageUrl) return;
    const hint = $('#ai-canvas-hint');
    state.ai.preview = null;
    try {
      const image = await loadImageForCanvas(state.ai.imageUrl);
      const tool = state.ai.tool;
      const context = canvas.getContext('2d');
      let width = 900;
      let height = 900;

      if (tool === 'resize') {
        const scale = Math.min(1, 1200 / Math.max(image.width, image.height));
        width = Math.max(1, Math.round(image.width * scale));
        height = Math.max(1, Math.round(image.height * scale));
      } else if (tool === 'watermark') {
        const scale = Math.min(1, 1200 / Math.max(image.width, image.height));
        width = Math.max(1, Math.round(image.width * scale));
        height = Math.max(1, Math.round(image.height * scale));
      }

      canvas.width = width;
      canvas.height = height;
      context.clearRect(0, 0, width, height);

      if (tool === 'square') {
        const side = Math.min(image.width, image.height);
        const sx = (image.width - side) / 2;
        const sy = (image.height - side) / 2;
        context.drawImage(image, sx, sy, side, side, 0, 0, width, height);
      } else if (tool === 'social') {
        canvas.width = 1080;
        canvas.height = 1080;
        context.fillStyle = '#0b1713';
        context.fillRect(0, 0, 1080, 1080);
        context.fillStyle = '#e2bd6a';
        context.fillRect(0, 0, 1080, 10);
        const product = state.ai.products.find((row) => Number(row.id) === Number(state.ai.productId));
        const scale = Math.min(900 / image.width, 760 / image.height);
        const drawWidth = image.width * scale;
        const drawHeight = image.height * scale;
        context.drawImage(image, (1080 - drawWidth) / 2, 110 + (760 - drawHeight) / 2, drawWidth, drawHeight);
        context.fillStyle = '#f6f0e3';
        context.font = 'bold 44px Cairo, sans-serif';
        context.textAlign = 'center';
        context.fillText('BAGAZA', 540, 950);
        context.font = '28px Cairo, sans-serif';
        context.fillStyle = '#c8d4cd';
        context.fillText(String(product?.name || '').slice(0, 42), 540, 1000);
        context.fillStyle = '#e2bd6a';
        context.font = 'bold 30px Cairo, sans-serif';
        context.fillText(product ? money(product.sell_price) : '', 540, 1045);
      } else {
        context.drawImage(image, 0, 0, width, height);
        if (tool === 'watermark') {
          const gradient = context.createLinearGradient(0, height - 170, 0, height);
          gradient.addColorStop(0, 'rgba(4, 12, 9, 0)');
          gradient.addColorStop(1, 'rgba(4, 12, 9, .72)');
          context.fillStyle = gradient;
          context.fillRect(0, height - 170, width, 170);
          context.fillStyle = '#f2d48a';
          context.font = `bold ${Math.max(28, Math.round(width * 0.055))}px Cairo, sans-serif`;
          context.fillText('BAGAZA', Math.round(width * 0.04), height - Math.round(width * 0.04));
        }
      }

      state.ai.preview = canvas.toDataURL('image/png');
      if (hint) {
        hint.textContent = 'المعاينة محلية بالكامل. الحفظ يضيف صورة جديدة إلى المعرض ولا يستبدل الأصل.';
        hint.classList.remove('error');
      }
    } catch (error) {
      if (hint) {
        hint.textContent = error.message;
        hint.classList.add('error');
      }
    }
  }

  async function renderAiStudio() {
    const [status, productsResult, jobsResult] = await Promise.all([
      api('/ai/status'),
      api('/products?page=1&limit=100&sortDir=desc'),
      api('/ai/jobs').catch(() => ({ items: [] })),
    ]);

    state.ai.status = status;
    state.ai.products = productsResult.items || [];
    state.ai.jobs = jobsResult.items || [];

    if (!state.ai.products.length) {
      $('#view').innerHTML = `<section class="panel empty">
        <h2>لا توجد منتجات بعد</h2>
        <p class="muted">أضف منتجًا وصورة أولًا، ثم ارجع إلى الاستوديو.</p>
        <button class="btn primary" data-view="products">إدارة المنتجات ←</button>
      </section>`;
      return;
    }

    const selected =
      state.ai.products.find((product) => Number(product.id) === Number(state.ai.productId)) ||
      state.ai.products[0];
    state.ai.productId = selected.id;
    const gallery = selected.product_images || [];
    if (!state.ai.imageUrl || !gallery.some((image) => image.url === state.ai.imageUrl)) {
      state.ai.imageUrl = gallery[0]?.url || null;
    }
    const selectedImage = state.ai.imageUrl;

    const productOptions = state.ai.products
      .map(
        (product) =>
          `<option value="${esc(product.id)}" ${Number(product.id) === Number(selected.id) ? 'selected' : ''}>${esc(product.name)}${product.code ? ` — ${esc(product.code)}` : ''}</option>`,
      )
      .join('');

    const galleryButtons = gallery.length
      ? gallery
          .map(
            (image) => `<button type="button" class="image-pick ${image.url === selectedImage ? 'active' : ''}" data-action="ai-select-image" data-url="${esc(image.url)}">
              <img src="${esc(image.url)}" alt="" />
              <span>${esc(image.color || 'صورة المنتج')}</span>
            </button>`,
          )
          .join('')
      : '<p class="empty">لا توجد صور لهذا المنتج. ارفع صورة من شاشة المنتجات أولًا.</p>';

    const configured = Boolean(status.configured);
    const capabilities = (status.capabilities || []).length
      ? status.capabilities
      : Object.keys(AI_OPERATION_LABELS);
    const operationButtons = Object.entries(AI_OPERATION_LABELS)
      .map(
        ([operation, label]) =>
          `<button type="button" class="btn small ${configured ? '' : 'ghost'}" data-action="ai-run" data-operation="${operation}" ${configured && selectedImage ? '' : 'disabled'} title="${configured ? '' : 'يتطلب مزوّد صور خارجيًا'}" ${capabilities.includes(operation) ? '' : 'hidden'}>${label}</button>`,
      )
      .join('');

    const jobRows = state.ai.jobs
      .map((job) => {
        const product = state.ai.products.find((row) => Number(row.id) === Number(job.product_id));
        const tone = job.status === 'succeeded' ? 'ok' : job.status === 'failed' ? 'bad' : 'warn';
        const actions = [];
        if (job.status === 'queued' || job.status === 'processing') {
          actions.push(`<button class="btn small" data-action="ai-poll" data-id="${esc(job.id)}">تحديث</button>`);
        }
        if (job.status === 'succeeded') {
          actions.push(
            job.applied_image_id
              ? '<span class="chip ok">أُضيفت للمعرض</span>'
              : `<button class="btn small primary" data-action="ai-apply" data-id="${esc(job.id)}">إضافة كصورة جديدة</button>`,
          );
        }
        return `<tr>
          <td dir="ltr">${esc(String(job.id).slice(0, 8))}</td>
          <td>${esc(product?.name || `#${job.product_id}`)}</td>
          <td>${esc(labelOf(AI_OPERATION_LABELS, job.operation))}</td>
          <td><span class="chip ${tone}">${esc(labelOf(AI_JOB_STATUS_LABELS, job.status))}</span></td>
          <td>${dateTime(job.created_at)}</td>
          <td>${actions.join('') || '—'}</td>
        </tr>`;
      })
      .join('');

    const localTools = [
      ['square', 'قص مربع للكتالوج'],
      ['resize', 'تصغير ذكي إلى 1200px'],
      ['watermark', 'علامة BAGAZA المائية'],
      ['social', 'قالب سوشيال 1080×1080'],
    ]
      .map(
        ([tool, label]) =>
          `<button type="button" class="tool-btn ${state.ai.tool === tool ? 'active' : ''}" data-action="ai-local-tool" data-tool="${tool}">${label}</button>`,
      )
      .join('');

    $('#view').innerHTML = `
      <section class="welcome-row">
        <div>
          <span class="eyebrow">AI PRODUCT STUDIO</span>
          <h2>استوديو صور المنتجات</h2>
          <p class="muted">أدوات الرسم المحلية تعمل دائمًا. عمليات الخلفية والإضاءة تعمل فقط عند ضبط مزوّد خارجي.</p>
        </div>
        <div class="welcome-actions">
          <button class="btn ghost" data-view="products">المنتجات ←</button>
        </div>
      </section>

      <section class="panel ${configured ? '' : 'info-banner'}">
        <div class="panel-head">
          <div>
            <span class="eyebrow">حالة المزوّد</span>
            <h2>${configured ? `متصل · ${esc(status.provider)}` : 'غير مهيأ على هذا الخادم'}</h2>
          </div>
          <span class="chip ${configured ? 'ok' : 'warn'}">${configured ? 'AI متاح' : 'AI متوقف'}</span>
        </div>
        <p class="muted small">${esc(status.jobStorageNote || '')}</p>
        ${configured ? '' : `<p class="muted small">المطلوب: <code dir="ltr">AI_IMAGE_ENDPOINT</code> و<code dir="ltr">AI_IMAGE_API_KEY</code>. بدونها لا يتم إرسال أي صورة إلى مزوّد وهمي.</p>`}
        <p class="muted small">الصور المضافة إلى معرض المنتج دائمة، ولا يحذفها انتهاء صلاحية مهام الذكاء الاصطناعي.</p>
      </section>

      <section class="panel">
        <div class="panel-head">
          <div><span class="eyebrow">اختيار المنتج والصورة</span><h2>${esc(productTitle(selected))}</h2></div>
          <form class="filters" data-form="ai-select">
            <select name="product_id">${productOptions}</select>
            <button class="btn small primary" type="submit">عرض</button>
          </form>
        </div>
        <div class="image-gallery">${galleryButtons}</div>
        ${selectedImage ? `<div class="ai-selected"><img src="${esc(selectedImage)}" alt=""/><div><span class="eyebrow">الصورة المصدر</span><p class="muted small" dir="ltr">${esc(selectedImage)}</p><span class="chip ok">لن تُستبدل أو تُحذف تلقائيًا</span></div></div>` : '<p class="empty">اختر صورة من المعرض لبدء المعالجة.</p>'}
      </section>

      <section class="dashboard-grid">
        <article class="panel">
          <div class="panel-head">
            <div><span class="eyebrow">مزوّد خارجي</span><h2>تعديل بالذكاء الاصطناعي</h2></div>
          </div>
          <p class="muted small">تُرسل الصورة المحددة إلى المزوّد بعد الضغط. النتيجة تُضاف كصورة جديدة فقط عند تأكيدك.</p>
          <div class="row-actions">${operationButtons}</div>
          ${configured ? '' : '<p class="notice small">العمليات معطّلة لأن الخادم لا يملك مزوّدًا حقيقيًا. لن ندّعي أن التعديل يعمل.</p>'}
          <div class="table-wrap">
            <table><thead><tr><th>المهمة</th><th>المنتج</th><th>العملية</th><th>الحالة</th><th>التاريخ</th><th>إجراء</th></tr></thead>
            <tbody>${jobRows || emptyRow(6, 'لا توجد مهام AI بعد')}</tbody></table>
          </div>
        </article>

        <article class="panel">
          <div class="panel-head">
            <div><span class="eyebrow">أدوات محلية</span><h2>قص وتجهيز بدون مزوّد</h2></div>
            <span class="chip info">Canvas</span>
          </div>
          <div class="tool-row">${localTools}</div>
          <div class="ai-canvas-wrap"><canvas id="ai-canvas" width="900" height="900" aria-label="معاينة الأداة المحلية"></canvas></div>
          <p id="ai-canvas-hint" class="muted small">اختر صورة وأداة لعرض المعاينة.</p>
          <div class="row-actions">
            <button class="btn primary" data-action="ai-save-local" ${selectedImage ? '' : 'disabled'}>حفظ كصورة جديدة في المعرض</button>
            <a class="btn ghost" href="${esc(selectedImage || '#')}" target="_blank" rel="noopener" ${selectedImage ? '' : 'aria-disabled="true"'}>فتح الأصل</a>
          </div>
        </article>
      </section>`;

    await drawAiPreview();
  }

  // ── Automation Center ──────────────────────────────────────────────────
  renderDistribution = async function renderAutomationCenter() {
    const [queue, jobs, sessions, messages, unread] = await Promise.all([
      api('/distribution/queue'),
      api('/distribution/jobs?page=1&limit=50&sortDir=desc'),
      api('/whatsapp/sessions').catch(() => []),
      api('/whatsapp/messages?limit=100&sortDir=desc').catch(() => ({ items: [], total: 0 })),
      api('/notifications/unread-count').catch(() => ({ unread: 0 })),
    ]);

    const outbox = messages.items || [];
    const pendingMessages = outbox.filter((message) => message.status === 'pending').length;
    const failedMessages = outbox.filter((message) => message.status === 'failed').length;
    const connectedSessions = sessions.filter((session) => session.status === 'connected').length;

    const jobsRows = (jobs.items || [])
      .map(
        (job) => `<tr>
          <td dir="ltr">${esc(String(job.id))}</td>
          <td>${esc(job.platform)}</td>
          <td>${esc(job.job_type)}</td>
          <td><span class="chip ${job.status === 'sent' || job.status === 'done' ? 'ok' : job.status === 'failed' ? 'bad' : 'warn'}">${esc(recordStatus(job.status))}</span></td>
          <td>${dateTime(job.run_at)}</td>
          <td>${esc(job.attempts)} / ${esc(job.max_attempts ?? '—')}</td>
        </tr>`,
      )
      .join('');

    const sessionRows = sessions
      .map(
        (session) => `<tr><td>${esc(session.label)}</td><td dir="ltr">${esc(session.phone_number || '—')}</td><td><span class="chip ${session.status === 'connected' ? 'ok' : 'bad'}">${esc(recordStatus(session.status))}</span></td><td>${session.last_connected_at ? dateTime(session.last_connected_at) : '—'}</td></tr>`,
      )
      .join('');

    const workflows = [
      ['نشر المنتجات للمجموعات', queue.queued + queue.processing > 0 ? 'نشط' : 'خامل', `${esc(queue.queued ?? 0)} في الانتظار · ${esc(queue.processing ?? 0)} قيد التنفيذ`, 'distribution'],
      ['إشعارات حالة الطلب للعملاء', 'نشط', 'تُوضع في صندوق whatsapp_messages عند كل تغيير حالة', 'whatsapp'],
      ['رسائل العملاء الصادرة', pendingMessages ? 'نشط' : 'خامل', `${esc(pendingMessages)} معلّقة · ${esc(failedMessages)} فشلت من آخر ${esc(outbox.length)}`, 'whatsapp'],
      ['إشعارات لوحة الإدارة', unread.unread ? 'نشط' : 'خامل', `${esc(unread.unread ?? 0)} غير مقروء`, 'notifications'],
    ]
      .map(
        ([title, stateLabel, hint, view]) => `<article class="workflow-card">
          <div><span class="chip ${stateLabel === 'نشط' ? 'ok' : ''}">${stateLabel}</span><h3>${title}</h3><p class="muted small">${hint}</p></div>
          <button class="text-link" data-view="${view}">فتح ←</button>
        </article>`,
      )
      .join('');

    $('#view').innerHTML = `
      <section class="welcome-row">
        <div>
          <span class="eyebrow">AUTOMATION CENTER</span>
          <h2>مركز الأتمتة</h2>
          <p class="muted">حالة القوائم والعمال الفعليين فقط — لا توجد قواعد وهمية.</p>
        </div>
        <div class="welcome-actions"><button class="btn ghost" data-action="automation-refresh">↻ تحديث الحالة</button></div>
      </section>

      <section class="notice">
        <strong>حدود حقيقية:</strong> لا يوجد في الخادم جدول أو محرك لقواعد الأتمتة (Triggers/Rules). ما يظهر هنا هو التوزيع وصندوق الرسائل وإشعارات النظام الموجودة فعلًا. إنشاء قاعدة جديدة يتطلب تصميمًا ومخططًا جديدين، ولم نضف أزرارًا لذلك.
      </section>

      <section class="metric-grid compact-metrics">
        ${metricCard('مهام بالانتظار', esc(queue.queued ?? 0), '', 'amber', '◷')}
        ${metricCard('مهام قيد التنفيذ', esc(queue.processing ?? 0), '', 'blue', '↻')}
        ${metricCard('رسائل معلّقة', esc(pendingMessages), '', 'gold', '◌')}
        ${metricCard('جلسات متصلة', `${esc(connectedSessions)} / ${esc(sessions.length)}`, '', 'teal', '⇄')}
      </section>

      <section class="workflow-grid">${workflows}</section>

      <section class="dashboard-grid">
        <article class="panel">
          <div class="panel-head"><div><span class="eyebrow">قائمة النشر</span><h2>مهام التوزيع</h2></div><span class="subtle-count">${esc(jobs.total ?? 0)} مهمة</span></div>
          <div class="table-wrap">
            <table><thead><tr><th>المهمة</th><th>القناة</th><th>النوع</th><th>الحالة</th><th>موعد التشغيل</th><th>المحاولات</th></tr></thead>
            <tbody>${jobsRows || emptyRow(6, 'لا توجد مهام نشر')}</tbody></table>
          </div>
        </article>
        <article class="panel">
          <div class="panel-head"><div><span class="eyebrow">العامل</span><h2>جلسات واتساب</h2></div></div>
          <div class="table-wrap">
            <table><thead><tr><th>الجلسة</th><th>الرقم</th><th>الحالة</th><th>آخر اتصال</th></tr></thead>
            <tbody>${sessionRows || emptyRow(4, 'لا توجد جلسات — شغّل عامل واتساب لمسح QR')}</tbody></table>
          </div>
          <p class="muted small">التوزيع الفعلي يتطلب عامل WhatsApp متصلًا وBaileys مثبتًا. في وضع mock تُحاكى الرسائل فقط.</p>
        </article>
      </section>`;
  };

  // ── Advanced Analytics ─────────────────────────────────────────────────

  function analyticsParams() {
    const params = new URLSearchParams();
    if (state.analytics.from && state.analytics.to) {
      params.set('from', state.analytics.from);
      params.set('to', state.analytics.to);
    } else {
      params.set('days', String(state.analytics.days || 30));
    }
    return params;
  }

  renderAnalytics = async function renderAnalyticsWorkspace() {
    const params = analyticsParams();
    const [report, catalog, trend] = await Promise.all([
      api(`/analytics/workspace?${params.toString()}`),
      api('/analytics/summary').catch(() => null),
      state.analytics.from && state.analytics.to
        ? Promise.resolve(null)
        : api(`/dashboard/trend?days=${Math.min(state.analytics.days || 30, 90)}`).catch(() => null),
    ]);
    state.analytics.report = report;

    const current = report.current;
    const previous = report.previous;
    const deltas = report.deltas || {};
    const range = report.range || {};

    const comparisonRows = [
      ['الطلبات', current.orders, previous.orders, deltas.orders, false],
      ['قيمة الطلبات (إيراد)', money(current.revenue), money(previous.revenue), deltas.revenue, false],
      ['تكلفة البضاعة', money(current.cost), money(previous.cost), deltaPercent(current.cost, previous.cost), true],
      ['الربح الإجمالي', money(current.grossProfit), money(previous.grossProfit), deltaPercent(current.grossProfit, previous.grossProfit), false],
      ['المصروفات', money(current.expenses), money(previous.expenses), deltaPercent(current.expenses, previous.expenses), true],
      ['صافي الربح التقديري', money(current.netProfit), money(previous.netProfit), deltas.netProfit, false],
      ['متوسط قيمة الطلب', money(current.aov), money(previous.aov), deltas.aov, false],
      ['طلبات مسلّمة', current.deliveredOrders, previous.deliveredOrders, deltas.delivered, false],
      ['معدل الإلغاء', pctText(current.cancellationRate), pctText(previous.cancellationRate), deltas.cancellationRate, true],
      ['معدل المرتجع', pctText(current.returnRate), pctText(previous.returnRate), deltaPercent(current.returnRate, previous.returnRate), true],
      ['نجاح التوصيل', pctText(current.deliverySuccessRate), pctText(previous.deliverySuccessRate), deltaPercent(current.deliverySuccessRate, previous.deliverySuccessRate), false],
      ['تحصيل عند التسليم', money(current.collectedOnDelivery), money(previous.collectedOnDelivery), deltaPercent(current.collectedOnDelivery, previous.collectedOnDelivery), false],
      ['تحويل واتساب → طلب', pctText(current.conversion?.rate), pctText(previous.conversion?.rate), deltaPercent(current.conversion?.rate, previous.conversion?.rate), false],
    ]
      .map(
        ([label, left, right, delta, invert]) => `<tr>
          <td>${label}</td>
          <td><strong>${left}</strong></td>
          <td class="muted">${right}</td>
          <td>${deltaChip(delta, invert)}</td>
        </tr>`,
      )
      .join('');

    const supplierRows = (current.supplierPerformance || [])
      .map(
        (row) => `<tr>
          <td>${esc(row.name)}</td>
          <td>${esc(row.orders)}</td>
          <td>${money(row.total_cost)}</td>
          <td>${money(row.paid)}</td>
          <td>${money(row.remaining)}</td>
        </tr>`,
      )
      .join('');

    const groupRows = (current.whatsappGroups || [])
      .map(
        (row) => `<tr><td>${esc(row.name)}</td><td>${esc(row.orders)}</td><td>${money(row.revenue)}</td></tr>`,
      )
      .join('');

    const agentRows = (current.deliveryAgentPerformance || [])
      .map((row) => `<tr><td>${esc(row.name)}</td><td>${esc(row.delivered)}</td><td>${esc(row.failed)}</td><td>${money(row.collected)}</td></tr>`)
      .join('');

    const deliveryRows = Object.entries(current.deliveries || {})
      .map(
        ([status, count]) =>
          `<tr><td>${statusChip(status)}</td><td><strong>${esc(count)}</strong></td></tr>`,
      )
      .join('');

    const intentRows = (current.paymentIntents?.byStatus || [])
      .map(
        (row) =>
          `<tr><td>${esc(recordStatus(row.status))}</td><td>${esc(row.count)}</td><td>${money(row.amount)}</td></tr>`,
      )
      .join('');

    const daysOptions = [7, 30, 90, 180]
      .map(
        (days) =>
          `<option value="${days}" ${Number(state.analytics.days) === days ? 'selected' : ''}>آخر ${days} يوم</option>`,
      )
      .join('');

    $('#view').innerHTML = `
      <section class="welcome-row">
        <div>
          <span class="eyebrow">ANALYTICS WORKSPACE · ${esc(String(range.from || '').slice(0, 10))} ← ${esc(String(range.to || '').slice(0, 10))}</span>
          <h2>تحليلات الأعمال</h2>
          <p class="muted">أرقام فعلية من قاعدة البيانات مع مقارنة بالفترة السابقة. المقاييس بلا مصدر تظهر «غير متاح».</p>
        </div>
        <div class="welcome-actions">
          <button class="btn" data-action="export" data-url="/analytics/workspace/export.csv?${params.toString()}">تصدير CSV</button>
        </div>
      </section>

      <section class="panel">
        <form class="filters analytics-filters" data-form="analytics-filter">
          <select name="days">${daysOptions}</select>
          <label class="inline-date">من <input type="date" name="from" value="${esc(state.analytics.from)}" /></label>
          <label class="inline-date">إلى <input type="date" name="to" value="${esc(state.analytics.to)}" /></label>
          <button class="btn small primary" type="submit">تحديث الفترة</button>
          <span class="muted small">الفترة السابقة: ${esc(String(range.previousFrom || '').slice(0, 10))} ← ${esc(String(range.previousTo || '').slice(0, 10))}</span>
        </form>
      </section>

      <section class="metric-grid">
        ${metricCard('إيراد الفترة', money(current.revenue), `${deltaChip(deltas.revenue)} مقارنة بالسابق`, 'gold', '◈')}
        ${metricCard('صافي الربح التقديري', money(current.netProfit), `${deltaChip(deltas.netProfit)} بعد المصروفات`, 'teal', '↗')}
        ${metricCard('الطلبات', esc(current.orders), `${deltaChip(deltas.orders)} نشطة ${esc(current.activeOrders)}`, 'blue', '▤')}
        ${metricCard('متوسط قيمة الطلب', money(current.aov), `${deltaChip(deltas.aov)} على الطلبات النشطة`, 'violet', '◎')}
        ${metricCard('طلبات مسلّمة', esc(current.deliveredOrders), `${deltaChip(deltas.delivered)} من ${esc(current.orders)} طلب`, 'teal', '✓')}
        ${metricCard('معدل الإلغاء', pctText(current.cancellationRate), `${deltaChip(deltas.cancellationRate, true)} أقل أفضل`, 'amber', '⊘')}
        ${metricCard('نجاح التوصيل', pctText(current.deliverySuccessRate), `${esc(current.deliveryFinished)} محاولة منتهية`, 'blue', '↗')}
        ${metricCard('تحصيل عند التسليم', money(current.collectedOnDelivery), `${esc(current.settlements?.count ?? 0)} تسوية · ${money(current.settlements?.amount)}`, 'gold', '＄')}
      </section>

      <section class="dashboard-grid">
        <article class="panel">
          <div class="panel-head"><div><span class="eyebrow">الأكثر مبيعًا</span><h2>المنتجات والمقاسات</h2></div><span class="subtle-count">إيراد وهامش فعليان</span></div>
          ${barList(current.topProducts, 'لا توجد مبيعات في هذه الفترة')}
        </article>
        <article class="panel">
          <div class="panel-head"><div><span class="eyebrow">مقارنة</span><h2>الفترة الحالية ← السابقة</h2></div></div>
          <div class="table-wrap">
            <table><thead><tr><th>المؤشر</th><th>الحالية</th><th>السابقة</th><th>التغير</th></tr></thead>
            <tbody>${comparisonRows}</tbody></table>
          </div>
        </article>
      </section>

      ${trend ? `<section class="panel"><div class="panel-head"><div><span class="eyebrow">آخر ${esc(state.analytics.days)} يوم</span><h2>اتجاه الطلبات</h2></div><span class="subtle-count">${esc(trend.totalOrders ?? 0)} طلب · ${money(trend.totalRevenue)}</span></div>${buildTrendChart(trend.points || [])}</section>` : ''}

      <section class="dashboard-grid">
        <article class="panel">
          <div class="panel-head"><div><span class="eyebrow">سلسلة الإمداد</span><h2>أداء الموردين</h2></div></div>
          <div class="table-wrap">
            <table><thead><tr><th>المورد</th><th>أوامر</th><th>التكلفة</th><th>مدفوع</th><th>متبقي</th></tr></thead>
            <tbody>${supplierRows || emptyRow(5, 'لا توجد أوامر موردين في الفترة')}</tbody></table>
          </div>
        </article>
        <article class="panel">
          <div class="panel-head"><div><span class="eyebrow">التوزيع</span><h2>أداء جروبات واتساب</h2></div></div>
          <div class="table-wrap">
            <table><thead><tr><th>الجروب</th><th>طلبات</th><th>الإيراد</th></tr></thead>
            <tbody>${groupRows || emptyRow(3, 'لا توجد طلبات مرتبطة بجروبات')}</tbody></table>
          </div>
        </article>
        <article class="panel">
          <div class="panel-head"><div><span class="eyebrow">شركاء التوصيل</span><h2>أداء المناديب</h2></div></div>
          <div class="table-wrap"><table><thead><tr><th>المندوب</th><th>تم التسليم</th><th>فشل</th><th>المحصل</th></tr></thead><tbody>${agentRows || emptyRow(4, 'لا توجد توصيلات في الفترة')}</tbody></table></div>
          <p class="muted small">المحصل تشغيلي، ولا يمثل عمولة مستحقة.</p>
        </article>
      </section>

      <section class="section-grid">
        <article class="panel">
          <div class="panel-head"><div><span class="eyebrow">التوصيل</span><h2>حالات التوصيل</h2></div></div>
          <div class="table-wrap"><table><thead><tr><th>الحالة</th><th>العدد</th></tr></thead><tbody>${deliveryRows || emptyRow(2, 'لا توجد توصيلات')}</tbody></table></div>
        </article>
        <article class="panel">
          <div class="panel-head"><div><span class="eyebrow">المدفوعات</span><h2>طلبات الدفع</h2></div></div>
          <div class="table-wrap"><table><thead><tr><th>الحالة</th><th>العدد</th><th>المبلغ</th></tr></thead><tbody>${intentRows || emptyRow(3, 'لا توجد طلبات دفع')}</tbody></table></div>
        </article>
        <article class="panel">
          <div class="panel-head"><div><span class="eyebrow">المخزون</span><h2>قيمة المخزون</h2></div></div>
          <div class="mini-stats">
            <div><span>الوحدات النشطة</span><strong>${esc(current.inventory?.units ?? 0)}</strong></div>
            <div><span>قيمة الشراء</span><strong>${money(current.inventory?.value)}</strong></div>
            <div><span>دوران تقديري</span><strong>${current.inventory?.turnoverEstimate == null ? 'غير متاح' : esc(current.inventory.turnoverEstimate)}</strong></div>
          </div>
          <p class="muted small">الدوران = تكلفة البضاعة المبيعة ÷ قيمة المخزون الحالية. تقديري وليس محاسبة دورية.</p>
        </article>
        <article class="panel">
          <div class="panel-head"><div><span class="eyebrow">المرتجعات والمصروفات</span><h2>التسريبات المالية</h2></div></div>
          <div class="mini-stats">
            <div><span>مرتجعات</span><strong>${esc(current.returns?.count ?? 0)} · ${money(current.returns?.refunded)}</strong></div>
            <div><span>مصروفات</span><strong>${esc(current.expensesCount ?? 0)} · ${money(current.expenses)}</strong></div>
            <div><span>فواتير</span><strong>${esc(current.invoices?.count ?? 0)} · ${money(current.invoices?.total)}</strong></div>
          </div>
        </article>
      </section>

      <section class="dashboard-grid">
        <article class="panel">
          <div class="panel-head"><div><span class="eyebrow">WHATSAPP → ORDER</span><h2>تحويل المحادثات إلى طلبات</h2></div><span class="chip ${current.conversion?.rate == null ? 'warn' : 'ok'}">${pctText(current.conversion?.rate)}</span></div>
          <div class="mini-stats">
            <div><span>عملاء واتساب</span><strong>${esc(current.conversion?.whatsappContacts ?? 0)}</strong></div>
            <div><span>حوّلوا إلى طلب</span><strong>${esc(current.conversion?.convertedCustomers ?? 0)}</strong></div>
            <div><span>عملاء لديهم طلبات</span><strong>${esc(current.conversion?.orderCustomers ?? 0)}</strong></div>
          </div>
          <p class="muted small">معدل التحويل = عملاء أرسلوا رسالة واردة وأنشأوا طلبًا غير ملغي داخل نفس الفترة ÷ عملاء واتساب. لا يعتمد على زيارات متجر غير متتبعة.</p>
        </article>
        <article class="panel">
          <div class="panel-head"><div><span class="eyebrow">الكتالوج الآن</span><h2>أرقام مرجعية</h2></div></div>
          <div class="mini-stats">
            <div><span>منتجات</span><strong>${esc(catalog?.products ?? '—')}</strong></div>
            <div><span>عملاء</span><strong>${esc(catalog?.customers ?? '—')}</strong></div>
            <div><span>إجمالي الطلبات</span><strong>${esc(catalog?.orders ?? '—')}</strong></div>
            <div><span>متاح للبيع</span><strong>${esc(catalog?.variantsAvailable ?? '—')}</strong></div>
          </div>
        </article>
      </section>

      <details class="panel definitions">
        <summary>تعريفات المقاييس وحدودها</summary>
        <ul class="muted small">
          <li><strong>الإيراد:</strong> مجموع <code>total_price</code> للطلبات غير الملغية/المرتجعة المنشأة داخل الفترة.</li>
          <li><strong>صافي الربح التقديري:</strong> الإيراد − تكلفة البضاعة − المصروفات المسجلة. ليس ربحًا محاسبيًا نهائيًا.</li>
          <li><strong>تحصيل عند التسليم:</strong> مجموع <code>collected_amount</code> للتوصيلات المسلّمة في الفترة.</li>
          <li><strong>نجاح التوصيل:</strong> المسلّم ÷ (المسلّم + الفاشل). يظهر «غير متاح» عند عدم وجود محاولات منتهية.</li>
          <li><strong>التحويل:</strong> عملاء أرسلوا رسالة واتساب واردة داخل الفترة وأنشأوا طلبًا غير ملغي في نفس الفترة ÷ عملاء واتساب. بديل واقعي لتتبع زيارات المتجر غير الموجود.</li>
        </ul>
      </details>`;
  };


  // ── Finance workspace ──────────────────────────────────────────────────
  renderFinance = async function renderFinanceWorkspace() {
    const [
      summary,
      balances,
      ledger,
      intents,
      returns,
      payables,
      settlements,
      outstanding,
      trial,
    ] = await Promise.all([
      api('/finance/summary'),
      api('/finance/balances'),
      api('/finance/ledger?limit=30').catch(() => ({ items: [], total: 0 })),
      api('/finance/intents?page=1&limit=20').catch(() => ({ items: [], total: 0 })),
      api('/finance/returns?page=1&limit=20').catch(() => ({ items: [], total: 0 })),
      api('/finance/payables?page=1&limit=20').catch(() => ({ items: [], total: 0 })),
      api('/settlements?page=1&limit=20').catch(() => ({ items: [], total: 0 })),
      api('/settlements/outstanding').catch(() => ({ agents: [], total: '0' })),
      api('/finance/trial-balance').catch(() => null),
    ]);

    const invoiceTotal = (summary.invoices || []).reduce((sum, row) => sum + centsOf(row.total), 0n);
    const invoicePaid = (summary.invoices || []).reduce((sum, row) => sum + centsOf(row.paid), 0n);
    const intentAmount = (summary.paymentIntents || []).reduce((sum, row) => sum + centsOf(row.amount), 0n);

    const invoiceRows = (summary.invoices || [])
      .map(
        (row) => `<tr>
          <td>${esc(recordStatus(row.status))}</td>
          <td>${esc(row.count)}</td>
          <td>${money(row.total)}</td>
          <td>${money(row.paid)}</td>
        </tr>`,
      )
      .join('');

    const intentRows = (intents.items || [])
      .map(
        (intent) => `<tr>
          <td>${esc(intent.provider)}</td>
          <td>${esc(intent.orders?.order_number || intent.order_id)}</td>
          <td>${esc(intent.orders?.customers?.name || '—')}</td>
          <td>${money(intent.amount)}</td>
          <td><span class="chip ${intent.status === 'paid' ? 'ok' : intent.status === 'failed' ? 'bad' : 'warn'}">${esc(recordStatus(intent.status))}</span></td>
          <td>${dateTime(intent.created_at)}</td>
          <td>${intent.status === 'pending' && can('payments.manage') ? `<button class="btn small" data-action="finance-intent-paid" data-ref="${esc(intent.reference)}">تأكيد الدفع</button>` : '—'}</td>
        </tr>`,
      )
      .join('');

    const payableRows = (payables.items || [])
      .map(
        (row) => `<tr>
          <td>${esc(row.suppliers?.name || row.supplier_id)}</td>
          <td>${esc(row.products?.name || '—')}<small class="table-sub">${esc(row.products?.code || '')}</small></td>
          <td>${esc(row.quantity)}</td>
          <td>${money(row.total_cost)}</td>
          <td>${money(row.paid_amount)}</td>
          <td><strong>${money(row.remaining_amount)}</strong></td>
          <td>${can('suppliers.manage') ? `<button class="btn small primary" data-action="supplier-pay" data-supplier="${esc(String(row.supplier_id))}" data-order="${esc(row.id)}" data-remaining="${esc(row.remaining_amount)}" data-name="${esc(row.suppliers?.name || '')}">تسجيل دفعة</button>` : '—'}</td>
        </tr>`,
      )
      .join('');

    const outstandingRows = (outstanding.agents || [])
      .map(
        (row) => `<tr>
          <td>${esc(row.username)}</td>
          <td dir="ltr">${esc(row.phone || '—')}</td>
          <td><strong>${money(row.outstanding)}</strong></td>
          <td>${Number(row.outstanding) > 0 && can('settlements.manage') ? `<button class="btn small primary" data-action="settlement-create" data-agent="${esc(row.agent_id)}" data-name="${esc(row.username)}" data-outstanding="${esc(row.outstanding)}">تسوية نقدية</button>` : '—'}</td>
        </tr>`,
      )
      .join('');

    const settlementRows = (settlements.items || [])
      .map(
        (row) => `<tr>
          <td>${esc(row.delivery_agents?.users?.username || row.agent_id)}</td>
          <td>${money(row.amount)}</td>
          <td>${esc(labelOf(SETTLEMENT_METHOD_LABELS, row.method))}</td>
          <td>${dateTime(row.settled_at)}</td>
          <td>${esc(row.note || '—')}</td>
        </tr>`,
      )
      .join('');

    const returnRows = (returns.items || [])
      .map(
        (row) => `<tr>
          <td>${esc(row.orders?.order_number || row.order_id)}</td>
          <td>${esc(row.orders?.customers?.name || '—')}</td>
          <td>${esc(row.reason)}</td>
          <td>${money(row.refund_amount)}</td>
          <td>${row.restocked ? '<span class="chip ok">أُعيد للمخزون</span>' : '<span class="chip">لم يُعد</span>'}</td>
          <td>${dateTime(row.created_at)}</td>
        </tr>`,
      )
      .join('');

    const ledgerRows = (ledger.items || [])
      .map(
        (entry) => `<tr>
          <td>${dateTime(entry.created_at)}</td>
          <td dir="ltr">${esc(entry.account)}</td>
          <td>${money(entry.debit)}</td>
          <td>${money(entry.credit)}</td>
          <td dir="ltr">${esc(entry.ref_type)}#${esc(entry.ref_id)}</td>
        </tr>`,
      )
      .join('');

    const accountRows = (balances.accounts || [])
      .slice(0, 40)
      .map((row) => `<tr><td dir="ltr">${esc(row.account)}</td><td>${money(row.balance)}</td></tr>`)
      .join('');

    const trialRows = (trial?.accounts || [])
      .slice(0, 30)
      .map(
        (row) =>
          `<tr><td dir="ltr">${esc(row.account)}</td><td>${money(row.debit)}</td><td>${money(row.credit)}</td><td>${money(row.balance)}</td></tr>`,
      )
      .join('');
    const unbalancedRows = (trial?.unbalancedRefs?.rows || [])
      .map(
        (row) =>
          `<tr><td dir="ltr">${esc(row.ref_type)}#${esc(row.ref_id)}</td><td>${money(row.debit)}</td><td>${money(row.credit)}</td><td><strong>${money(row.difference)}</strong></td></tr>`,
      )
      .join('');

    $('#view').innerHTML = `
      <section class="welcome-row">
        <div>
          <span class="eyebrow">FINANCE WORKSPACE</span>
          <h2>المركز المالي</h2>
          <p class="muted">أرصدة وحركات من دفتر القيود الفعلي. كل تغيير يمر عبر خدمات الخادم ودفتر القيود.</p>
        </div>
        <div class="welcome-actions">
          <button class="btn" data-action="export" data-url="/finance/export/orders.csv">تصدير الطلبات</button>
          <button class="btn" data-action="export" data-url="/finance/export/ledger.csv">تصدير القيود</button>
          <button class="btn" data-action="export" data-url="/finance/export/returns.csv">تصدير المرتجعات</button>
        </div>
      </section>

      <section class="metric-grid">
        ${metricCard('مستحقات العملاء', money(balances.receivables), 'أرصدة مدينون', 'gold', '◈')}
        ${metricCard('مستحقات الموردين', money(balances.payables), `${esc(summary.supplierPayables?.orders ?? 0)} أمر مورد`, 'amber', '↗')}
        ${metricCard('نقدية مع المناديب', money(balances.agentCash), `${esc(outstanding.agents?.length ?? 0)} مندوب نشط`, 'teal', '＄')}
        ${metricCard('تحصيل عند التسليم', money(summary.deliveryCollections?.collected), `${esc(summary.deliveryCollections?.deliveries ?? 0)} توصيل مسلّم`, 'blue', '▤')}
        ${metricCard('تسويات مسجلة', money(summary.settlements?.amount), `${esc(summary.settlements?.count ?? 0)} تسوية`, 'violet', '⇄')}
        ${metricCard('فواتير', moneyFromCents(invoiceTotal), `مدفوع ${moneyFromCents(invoicePaid)}`, 'teal', '▦')}
        ${metricCard('طلبات دفع', moneyFromCents(intentAmount), `${esc((summary.paymentIntents || []).reduce((sum, row) => sum + Number(row.count || 0), 0))} طلب`, 'gold', '◌')}
        ${metricCard('مرتجعات', money(summary.returns?.refunded), `${esc(summary.returns?.count ?? 0)} مرتجع`, 'amber', '⊘')}
      </section>

      <section class="dashboard-grid">
        <article class="panel">
          <div class="panel-head"><div><span class="eyebrow">الموردون</span><h2>مستحقات ومدفوعات</h2></div><span class="subtle-count">${esc(payables.total ?? 0)} مستحق</span></div>
          <div class="table-wrap">
            <table><thead><tr><th>المورد</th><th>المنتج</th><th>الكمية</th><th>التكلفة</th><th>مدفوع</th><th>متبقي</th><th></th></tr></thead>
            <tbody>${payableRows || emptyRow(7, 'لا توجد مستحقات موردين')}</tbody></table>
          </div>
        </article>
        <article class="panel">
          <div class="panel-head"><div><span class="eyebrow">المناديب</span><h2>نقدية بحوزتهم</h2></div><span class="subtle-count">إجمالي ${money(outstanding.total)}</span></div>
          <div class="table-wrap">
            <table><thead><tr><th>المندوب</th><th>الهاتف</th><th>المستحق</th><th></th></tr></thead>
            <tbody>${outstandingRows || emptyRow(4, 'لا يوجد مناديب نشطون')}</tbody></table>
          </div>
        </article>
      </section>

      <section class="dashboard-grid">
        <article class="panel">
          <div class="panel-head"><div><span class="eyebrow">الفواتير</span><h2>ملخص حالات الفواتير</h2></div></div>
          <div class="table-wrap"><table><thead><tr><th>الحالة</th><th>العدد</th><th>الإجمالي</th><th>المدفوع</th></tr></thead><tbody>${invoiceRows || emptyRow(4, 'لا توجد فواتير')}</tbody></table></div>
        </article>
        <article class="panel">
          <div class="panel-head"><div><span class="eyebrow">التسويات</span><h2>آخر تسويات المناديب</h2></div></div>
          <div class="table-wrap"><table><thead><tr><th>المندوب</th><th>المبلغ</th><th>الوسيلة</th><th>التاريخ</th><th>ملاحظة</th></tr></thead><tbody>${settlementRows || emptyRow(5, 'لا توجد تسويات')}</tbody></table></div>
        </article>
      </section>

      <article class="panel">
        <div class="panel-head"><div><span class="eyebrow">المدفوعات المقدمة</span><h2>طلبات الدفع</h2></div><span class="subtle-count">${esc(intents.total ?? 0)} طلب</span></div>
        <div class="table-wrap"><table><thead><tr><th>الوسيلة</th><th>الطلب</th><th>العميل</th><th>المبلغ</th><th>الحالة</th><th>التاريخ</th><th></th></tr></thead><tbody>${intentRows || emptyRow(7, 'لا توجد طلبات دفع')}</tbody></table></div>
      </article>

      <section class="dashboard-grid">
        <article class="panel">
          <div class="panel-head"><div><span class="eyebrow">المرتجعات</span><h2>آخر المرتجعات</h2></div><span class="subtle-count">${esc(returns.total ?? 0)} مرتجع</span></div>
          <div class="table-wrap"><table><thead><tr><th>الطلب</th><th>العميل</th><th>السبب</th><th>المبلغ</th><th>المخزون</th><th>التاريخ</th></tr></thead><tbody>${returnRows || emptyRow(6, 'لا توجد مرتجعات')}</tbody></table></div>
        </article>
        <article class="panel">
          <div class="panel-head"><div><span class="eyebrow">دفتر القيود</span><h2>آخر الحركات</h2></div><span class="subtle-count">${esc(ledger.total ?? 0)} قيد</span></div>
          <div class="table-wrap"><table><thead><tr><th>التاريخ</th><th>الحساب</th><th>مدين</th><th>دائن</th><th>المرجع</th></tr></thead><tbody>${ledgerRows || emptyRow(5, 'لا توجد قيود')}</tbody></table></div>
        </article>
      </section>

      <article class="panel">
        <div class="panel-head">
          <div><span class="eyebrow">TRIAL BALANCE · INTEGRITY</span><h2>ميزان المراجعة والتحقق من القيود</h2></div>
          <span class="chip ${trial ? (trial.balanced ? 'ok' : 'bad') : 'warn'}">${trial ? (trial.balanced ? 'متوازن' : 'اختلال في القيود') : 'غير متاح'}</span>
        </div>
        <div class="mini-stats">
          <div><span>إجمالي المدين</span><strong>${money(trial?.totals?.debit)}</strong></div>
          <div><span>إجمالي الدائن</span><strong>${money(trial?.totals?.credit)}</strong></div>
          <div><span>الفرق</span><strong>${money(trial?.totals?.difference)}</strong></div>
          <div><span>مراجع غير متوازنة</span><strong>${esc(trial?.unbalancedRefs?.count ?? 0)} / ${esc(trial?.references ?? 0)}</strong></div>
        </div>
        <div class="table-wrap">
          <table><thead><tr><th>الحساب</th><th>مدين</th><th>دائن</th><th>الرصيد</th></tr></thead>
          <tbody>${trialRows || emptyRow(4, 'لا توجد قيود في دفتر الأستاذ')}</tbody></table>
        </div>
        ${
          unbalancedRows
            ? `<div class="panel-head"><div><span class="eyebrow">UNBALANCED REFERENCES</span><h3>مراجع تحتاج مراجعة</h3></div></div>
               <div class="table-wrap"><table><thead><tr><th>المرجع</th><th>مدين</th><th>دائن</th><th>الفرق</th></tr></thead><tbody>${unbalancedRows}</tbody></table></div>`
            : '<p class="muted small">كل مرجع (طلب/تسوية/مرتجع) متوازن على حدة، وليس فقط الإجمالي العام.</p>'
        }
        <p class="muted small">يُبنى الميزان من <code>ledger_entries</code> الفعلي. الفحص يتحقق من تساوي المدين والدائن لكل مرجع مستقل، وليس من إجمالي عام فقط.</p>
      </article>

      <details class="panel definitions">
        <summary>أرصدة الحسابات (${esc((balances.accounts || []).length)} حساب)</summary>
        <div class="table-wrap"><table><thead><tr><th>الحساب</th><th>الرصيد</th></tr></thead><tbody>${accountRows || emptyRow(2, 'لا توجد أرصدة')}</tbody></table></div>
        <p class="muted small">الرصيد = مجموع المدين − مجموع الدائن لكل حساب. الأرقام تُعرض كنصوص Decimal دون تحويلها إلى float.</p>
      </details>

      <section class="notice">
        <strong>حدود حقيقية:</strong> لا يوجد نموذج عمولات للمناديب في قاعدة البيانات بعد، لذلك لا تُعرض أرقام عمولات. بوابات الدفع الخارجية تحتاج مزودًا ومفاتيح Sandbox قبل اعتبارها مكتملة.
      </section>`;
  };

  // ── Orders ──────────────────────────────────────────────────────────────
  function orderSupplierName(order, suppliersById) {
    const product = order.order_items?.[0]?.product_variants?.products;
    if (!product?.supplier_id) return null;
    return suppliersById.get(String(product.supplier_id)) || null;
  }

  function supplierStatusChip(status) {
    const tone =
      status === 'available'
        ? 'ok'
        : ['unavailable', 'timeout'].includes(status)
          ? 'bad'
          : status === 'not_required'
            ? ''
            : 'warn';
    return `<span class="chip ${tone}">${esc(labelOf(SUPPLIER_STATUS_LABELS, status))}</span>`;
  }

  renderOrders = async function renderOrdersWorkspace() {
    const query = new URLSearchParams({
      page: String(state.orders.page),
      limit: String(state.orders.limit),
      sortDir: 'desc',
    });
    if (state.orders.status) query.set('status', state.orders.status);
    if (state.orders.payment_status) query.set('payment_status', state.orders.payment_status);
    if (state.orders.supplier_status) query.set('supplier_status', state.orders.supplier_status);
    if (state.orders.q) query.set('q', state.orders.q);

    const [result, suppliersResult] = await Promise.all([
      api(`/orders?${query.toString()}`),
      api('/suppliers?limit=100').catch(() => ({ items: [] })),
    ]);
    state.orders.total = result.total || 0;
    const suppliersById = new Map(
      (suppliersResult.items || []).map((supplier) => [String(supplier.id), supplier.name]),
    );

    const rows = (result.items || [])
      .map((order) => {
        const customer = order.customers || {};
        const supplierName = orderSupplierName(order, suppliersById);
        const delivery = order.deliveries;
        return `<tr>
          <td><button class="text-link" data-action="order-detail" data-id="${order.id}">${esc(order.order_number || order.id)}</button></td>
          <td>${esc(customer.name || '—')}<br /><span class="muted small" dir="ltr">${esc(customer.phone || '')}</span></td>
          <td>${money(order.total_price)}</td>
          <td>${statusChip(order.status)}</td>
          <td><span class="chip ${order.payment_status === 'paid' ? 'ok' : order.payment_status === 'refunded' ? 'bad' : 'warn'}">${esc(PAYMENT_LABELS[order.payment_status] || order.payment_status)}</span></td>
          <td>${supplierStatusChip(order.supplier_status)}${supplierName ? `<br /><span class="muted small">${esc(supplierName)}</span>` : ''}</td>
          <td>${delivery ? statusChip(delivery.status) : '<span class="muted small">—</span>'}</td>
          <td>${esc(labelOf(ORDER_SOURCE_LABELS, order.source))}</td>
          <td>${dateTime(order.created_at)}</td>
          <td><button class="btn small" data-action="order-detail" data-id="${order.id}">فتح</button></td>
        </tr>`;
      })
      .join('');

    const statusOptions = Object.entries(STATUS_LABELS)
      .map(
        ([value, label]) =>
          `<option value="${value}" ${state.orders.status === value ? 'selected' : ''}>${label}</option>`,
      )
      .join('');
    const paymentOptions = Object.entries(PAYMENT_LABELS)
      .map(
        ([value, label]) =>
          `<option value="${value}" ${state.orders.payment_status === value ? 'selected' : ''}>${label}</option>`,
      )
      .join('');
    const supplierOptions = Object.entries(SUPPLIER_STATUS_LABELS)
      .map(
        ([value, label]) =>
          `<option value="${value}" ${state.orders.supplier_status === value ? 'selected' : ''}>${label}</option>`,
      )
      .join('');

    $('#view').innerHTML = `
      <section class="welcome-row">
        <div>
          <span class="eyebrow">ORDER WORKSPACE</span>
          <h2>الطلبات</h2>
          <p class="muted">تصفية حسب الحالة والدفع وتأكيد المورد. افتح الطلب لإدارة المورد والتوصيل والفواتير والسجل.</p>
        </div>
        <div class="welcome-actions">
          <span class="chip gold">${esc(state.orders.total)} طلب</span>
          ${can('orders.create') ? '<button class="btn small primary" data-action="order-create">طلب جديد</button>' : ''}
        </div>
      </section>

      <section class="panel">
        <form class="filters order-filters" data-form="order-filter">
          <input name="q" placeholder="بحث بالكود / العميل / الهاتف" value="${esc(state.orders.q)}" />
          <select name="status"><option value="">كل الحالات</option>${statusOptions}</select>
          <select name="payment_status"><option value="">كل حالات الدفع</option>${paymentOptions}</select>
          <select name="supplier_status"><option value="">كل حالات المورد</option>${supplierOptions}</select>
          <button class="btn small primary" type="submit">تصفية</button>
        </form>
        <div class="table-wrap">
          <table>
            <thead><tr><th>الكود</th><th>العميل</th><th>الإجمالي</th><th>الحالة</th><th>الدفع</th><th>المورد</th><th>التوصيل</th><th>المصدر</th><th>التاريخ</th><th></th></tr></thead>
            <tbody>${rows || emptyRow(10, 'لا توجد طلبات مطابقة')}</tbody>
          </table>
        </div>
        <div class="filters">
          <button class="btn small" data-action="orders-page" data-page="${state.orders.page - 1}" ${state.orders.page <= 1 ? 'disabled' : ''}>السابق</button>
          <span class="muted small">صفحة ${esc(state.orders.page)} · ${esc(state.orders.limit)} لكل صفحة</span>
          <button class="btn small" data-action="orders-page" data-page="${state.orders.page + 1}" ${state.orders.page * state.orders.limit >= state.orders.total ? 'disabled' : ''}>التالي</button>
        </div>
      </section>`;
  };

  openOrder = async function openOrderWorkspace(id) {
    const order = await api(`/orders/${id}`);
    const hasPendingConfirmation = (order.supplier_confirmations || []).some(
      (confirmation) => !confirmation.response,
    );
    const [agents, suppliersResult, intents, returns, supplierLink] = await Promise.all([
      api('/deliveries/agents').catch(() => []),
      api('/suppliers?limit=100').catch(() => ({ items: [] })),
      api(`/payments/orders/${id}/intents`).catch(() => []),
      api(`/orders/${id}/returns`).catch(() => []),
      hasPendingConfirmation && can('orders.supplier')
        ? api(`/orders/${id}/supplier-link`).catch(() => null)
        : Promise.resolve(null),
    ]);
    const suppliersById = new Map(
      (suppliersResult.items || []).map((supplier) => [String(supplier.id), supplier.name]),
    );

    const customer = order.customers || {};
    const delivery = order.deliveries;
    const invoice = (order.invoices || [])[0];
    const confirmation = (order.supplier_confirmations || [])[0];
    const confirmationLink = supplierLink?.token
      ? `${location.origin}/supplier-confirm/#${supplierLink.token}`
      : null;
    const supplierName = orderSupplierName(order, suppliersById);

    const items = (order.order_items || [])
      .map((item) => {
        const product = item.product_variants?.products || {};
        return `<tr>
          <td>${esc(productTitle(product))}</td>
          <td>${esc(item.product_variants?.color || '')} ${esc(item.product_variants?.size || '')}</td>
          <td>${esc(item.quantity)}</td>
          <td>${money(item.unit_price)}</td>
          <td>${money(Number(item.unit_price) * item.quantity)}</td>
          <td>${money(item.unit_cost)}</td>
        </tr>`;
      })
      .join('');

    const address =
      order.address_snapshot && typeof order.address_snapshot === 'object'
        ? order.address_snapshot.address || ''
        : '';

    const fieldLabels = {
      status: 'الحالة',
      supplier_status: 'حالة المورد',
      delivery_agent: 'المندوب',
      payment_status: 'الدفع',
      amount: 'المبلغ',
    };
    const history = (order.status_history || [])
      .slice()
      .reverse()
      .map(
        (event) => `<div class="event">
          <span><strong>${esc(fieldLabels[event.field] || event.field)}</strong>: ${esc(event.from_value ?? '—')} ← ${esc(event.to_value)}</span>
          <span class="muted small">${dateTime(event.created_at)} · ${esc(event.actor_type || 'system')}${event.reason ? ` · ${esc(event.reason)}` : ''}</span>
        </div>`,
      )
      .join('');

    const agentOptions = agents
      .map(
        (agent) =>
          `<option value="${agent.user_id}" ${delivery?.agent_id === agent.user_id ? 'selected' : ''}>${esc(agent.users?.username || agent.user_id)} ${agent.zone ? `— ${esc(agent.zone)}` : ''}</option>`,
      )
      .join('');

    const actions = [];
    const status = order.status;
    if (['awaiting_supplier', 'awaiting_admin'].includes(status) && can('orders.supplier') && !confirmation) {
      actions.push('<button class="btn small warning" data-action="order-supplier">طلب تأكيد المورد</button>');
    }
    if (['awaiting_admin', 'awaiting_supplier'].includes(status) && can('orders.approve')) {
      actions.push('<button class="btn small primary" data-action="order-approve">اعتماد</button>');
    }
    if (status === 'confirmed' && can('orders.update_status')) {
      actions.push('<button class="btn small" data-action="order-advance" data-status="preparing">بدء التحضير</button>');
    }
    if (status === 'preparing' && can('orders.update_status')) {
      actions.push('<button class="btn small" data-action="order-advance" data-status="ready">جاهز للتسليم</button>');
    }
    if (status === 'ready' && (can('orders.assign') || can('orders.update_status'))) {
      actions.push(`
        ${can('orders.assign') ? `<select id="agent-select">${agentOptions || '<option value="">لا يوجد مناديب</option>'}</select><button class="btn small" data-action="order-assign">تعيين مندوب</button>` : ''}
        ${can('orders.update_status') && delivery ? '<button class="btn small info" data-action="order-dispatch">خرج مع المندوب</button>' : ''}`);
    }
    if (delivery && ['picked_up', 'out_for_delivery', 'assigned'].includes(delivery.status) && can('deliveries.manage')) {
      actions.push(`<button class="btn small primary" data-action="order-delivery-done">تأكيد التسليم والتحصيل</button>`);
      actions.push(`<button class="btn small danger" data-action="order-delivery-fail">تعذر التسليم</button>`);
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

    const responseForm =
      confirmation && !confirmation.responded_at && can('orders.supplier')
        ? `<form class="form-grid" data-form="supplier-response" data-id="${order.id}">
            <h3 class="span-2">تسجيل رد المورد</h3>
            <label>الرد<select name="response" required>
              <option value="available">متوفر</option>
              <option value="available_low_qty">متوفر بكمية قليلة</option>
              <option value="unavailable">غير متوفر</option>
              <option value="price_changed">السعر تغيّر</option>
              <option value="timeout">انتهت المهلة</option>
            </select></label>
            <label>السعر المؤكد<input name="confirmed_price" inputmode="decimal" placeholder="اتركه فارغًا إن لم يتغير" /></label>
            <label>الكمية المؤكدة<input name="confirmed_qty" type="number" min="1" /></label>
            <label>نص الرد<input name="raw_reply" maxlength="2000" placeholder="النص الأصلي من المورد" /></label>
            <div class="form-actions span-2"><button class="btn primary">حفظ رد المورد</button></div>
          </form>`
        : '';

    $('#modal-body').innerHTML = `
      <div class="form-heading">
        <span class="eyebrow">ORDER · ${esc(order.order_number || order.id)}</span>
        <h2>${statusChip(status)} ${order.payment_method === 'cod' ? '<span class="chip">تحصيل عند التسليم</span>' : ''}</h2>
        <p class="muted small">${esc(labelOf(ORDER_SOURCE_LABELS, order.source))} · ${dateTime(order.created_at)}</p>
      </div>

      <div class="detail-grid">
        <div class="item"><span>العميل</span><span>${esc(customer.name || '—')}</span></div>
        <div class="item"><span>الموبايل</span><span dir="ltr">${esc(customer.phone || '—')}</span></div>
        <div class="item"><span>الإجمالي</span><span>${money(order.total_price)}</span></div>
        <div class="item"><span>التكلفة</span><span>${money(order.cost_total)}</span></div>
        <div class="item"><span>الدفع</span><span>${esc(PAYMENT_LABELS[order.payment_status] || order.payment_status)}</span></div>
        <div class="item"><span>حالة المورد</span><span>${supplierStatusChip(order.supplier_status)}</span></div>
        <div class="item"><span>المورد</span><span>${esc(supplierName || '—')}</span></div>
        <div class="item"><span>التوصيل</span><span>${delivery ? statusChip(delivery.status) : 'غير مسند'}</span></div>
      </div>
      ${address ? `<div class="notice"><strong>العنوان:</strong> ${esc(address)}</div>` : ''}

      <div class="panel">
        <div class="panel-head"><h3>الأصناف</h3><span class="subtle-count">${(order.order_items || []).length} صنف</span></div>
        <div class="table-wrap">
          <table><thead><tr><th>المنتج</th><th>اللون / المقاس</th><th>الكمية</th><th>السعر</th><th>الإجمالي</th><th>التكلفة</th></tr></thead>
          <tbody>${items || emptyRow(6, 'لا توجد أصناف')}</tbody></table>
        </div>
      </div>

      <div class="row-actions order-actions">${actions.join('') || '<span class="muted small">لا توجد إجراءات متاحة لحالتك الحالية.</span>'}</div>

      <section class="dashboard-grid">
        <article class="panel">
          <div class="panel-head"><h3>تأكيد المورد</h3>${confirmation ? supplierStatusChip(confirmation.response || 'pending') : '<span class="chip">لم يُطلب</span>'}</div>
          ${
            confirmation
              ? `<div class="mini-stats">
                  <div><span>تاريخ الطلب</span><strong>${dateTime(confirmation.requested_at)}</strong></div>
                  <div><span>تاريخ الرد</span><strong>${confirmation.responded_at ? dateTime(confirmation.responded_at) : 'بانتظار الرد'}</strong></div>
                  <div><span>السعر المؤكد</span><strong>${confirmation.confirmed_price == null ? '—' : money(confirmation.confirmed_price)}</strong></div>
                  <div><span>الكمية المؤكدة</span><strong>${esc(confirmation.confirmed_qty ?? '—')}</strong></div>
                </div>
                ${confirmation.raw_reply ? `<p class="notice small">${esc(confirmation.raw_reply)}</p>` : ''}
                ${
                  confirmationLink
                    ? `<div class="supplier-link">
                        <span>رابط رد المورد</span>
                        <input readonly value="${esc(confirmationLink)}" aria-label="رابط رد المورد" />
                        <button type="button" class="btn small" data-action="copy-supplier-link" data-link="${esc(confirmationLink)}">نسخ الرابط</button>
                      </div>
                      <p class="muted small">أرسل هذا الرابط للمورد عبر واتساب. الرابط مؤقت ومخصص لهذا الطلب فقط${supplierLink?.expiresAt ? ` وينتهي في ${dateTime(supplierLink.expiresAt)}` : ''}.</p>`
                    : ''
                }`
              : '<p class="muted small">لا يوجد طلب تأكيد لهذا الطلب بعد. أنشئ طلبًا ثم سجّل رد المورد عند وصوله.</p>'
          }
          ${responseForm}
        </article>

        <article class="panel">
          <div class="panel-head"><h3>الفواتير</h3><span class="subtle-count">${(order.invoices || []).length}</span></div>
          ${
            invoice
              ? `<div class="mini-stats">
                  <div><span>رقم الفاتورة</span><strong dir="ltr">${esc(invoice.invoice_number)}</strong></div>
                  <div><span>الإجمالي</span><strong>${money(invoice.total_amount)}</strong></div>
                  <div><span>المدفوع</span><strong>${money(invoice.paid_amount)}</strong></div>
                  <div><span>الحالة</span><strong>${esc(recordStatus(invoice.status))}</strong></div>
                  <div><span>تاريخ الإصدار</span><strong>${dateTime(invoice.issued_at)}</strong></div>
                </div>`
              : '<p class="muted small">لا توجد فاتورة بعد. تُنشأ الفاتورة عند اعتماد الطلب.</p>'
          }
        </article>
      </section>

      <article class="panel">
        <div class="panel-head"><h3>التوصيل</h3>${delivery ? statusChip(delivery.status) : '<span class="chip">غير مسند</span>'}</div>
        ${
          delivery
            ? `<div class="detail-grid">
                <div class="item"><span>المندوب</span><span>${esc(delivery.delivery_agents?.users?.username || delivery.agent_id)}</span></div>
                <div class="item"><span>الهاتف</span><span dir="ltr">${esc(delivery.delivery_agents?.phone || '—')}</span></div>
                <div class="item"><span>تاريخ الإسناد</span><span>${dateTime(delivery.assigned_at)}</span></div>
                <div class="item"><span>تاريخ التسليم</span><span>${dateTime(delivery.delivered_at)}</span></div>
                <div class="item"><span>المبلغ المحصل</span><span>${delivery.collected_amount == null ? '—' : money(delivery.collected_amount)}</span></div>
                <div class="item"><span>سبب الفشل</span><span>${esc(delivery.failure_reason || '—')}</span></div>
              </div>`
            : '<p class="muted small">عيّن مندوبًا عندما يصبح الطلب جاهزًا للتسليم.</p>'
        }
      </article>

      <div class="panel">
        <div class="panel-head"><h3>مدفوعات مقدمة</h3>
          ${can('payments.manage') ? `<form class="filters" data-form="intent-create">
            <select name="provider">
              <option value="instapay">InstaPay</option>
              <option value="vodafone_cash">فودافون كاش</option>
              <option value="fawry">فوري</option>
              <option value="manual">يدوي</option>
            </select>
            <input name="amount" placeholder="المبلغ" inputmode="decimal" />
            <button class="btn small primary" type="submit">إنشاء طلب دفع</button>
          </form>` : ''}
        </div>
        <div class="table-wrap">
          <table><thead><tr><th>الوسيلة</th><th>المبلغ</th><th>الحالة</th><th>التاريخ</th><th></th></tr></thead>
          <tbody>${intentRows || emptyRow(5, 'لا توجد مدفوعات مقدمة')}</tbody></table>
        </div>
      </div>

      ${returnRows ? `<div class="panel"><div class="panel-head"><h3>المرتجعات</h3></div><div class="table-wrap"><table><thead><tr><th>التاريخ</th><th>السبب</th><th>المبلغ</th><th>أُعيد للمخزون</th></tr></thead><tbody>${returnRows}</tbody></table></div></div>` : ''}

      <div class="panel">
        <div class="panel-head"><h3>سجل الحالة الكامل</h3><span class="subtle-count">${(order.status_history || []).length} حدث</span></div>
        <div class="history">${history || '<p class="empty">لا يوجد سجل</p>'}</div>
      </div>`;

    $('#modal').classList.remove('hidden');
    $('#modal').dataset.orderId = String(id);
  };

  let openOrderCreate;
  openOrderCreate = async function openOrderCreateWorkspace() {
    const [customersResult, variantsResult] = await Promise.all([
      api('/customers?limit=100&sortDir=desc').catch(() => ({ items: [] })),
      api('/inventory/variants?limit=100&sortDir=desc').catch(() => ({ items: [] })),
    ]);
    const variants = (variantsResult.items || []).filter((variant) => variant.is_active !== false);
    if (!variants.length) {
      $('#modal-body').innerHTML = `
        <div class="form-heading"><span class="eyebrow">ORDER</span><h2>طلب جديد</h2></div>
        <p class="empty">لا توجد متغيرات نشطة. أضف منتجًا ومتغيرًا أولًا ثم أنشئ الطلب.</p>
        <div class="row-actions"><button class="btn" type="button" data-action="modal-close">إغلاق</button></div>`;
      $('#modal').classList.remove('hidden');
      return;
    }

    const customerOptions = (customersResult.items || [])
      .map(
        (customer) =>
          `<option value="${customer.id}">${esc(customer.name || 'بدون اسم')} — ${esc(customer.phone || '')}</option>`,
      )
      .join('');
    const variantOptions = variants
      .map((variant) => {
        const product = variant.products || {};
        const available =
          variant.available_qty ?? Number(variant.stock_qty || 0) - Number(variant.reserved_qty || 0);
        return `<option value="${variant.id}">${esc(productTitle(product))} — ${esc(variant.color || '')} ${esc(variant.size || '')} · ${esc(variant.sku)} · متاح ${esc(available)}</option>`;
      })
      .join('');
    const itemRow = () => `
      <div class="order-item-row" data-order-item>
        <label>الصنف<select name="variant_id" required>${variantOptions}</select></label>
        <label>الكمية<input name="quantity" type="number" min="1" max="999" step="1" value="1" required /></label>
        <label>سعر الوحدة<input name="unit_price" inputmode="decimal" placeholder="سعر المتغير" /></label>
        <button class="btn small danger" type="button" data-action="order-item-remove">حذف</button>
      </div>`;

    $('#modal-body').innerHTML = `
      <div class="form-heading">
        <span class="eyebrow">MANUAL ORDER</span>
        <h2>طلب جديد</h2>
        <p class="muted small">اختر عميلًا موجودًا أو أدخل هاتفًا جديدًا. السعر يُؤخذ من المتغير تلقائيًا إن تركته فارغًا.</p>
      </div>
      <form class="form-grid" data-form="order-create">
        <label>العميل الحالي<select name="customer_id"><option value="">— عميل جديد —</option>${customerOptions}</select></label>
        <label>هاتف العميل<input name="phone" inputmode="tel" maxlength="30" placeholder="01xxxxxxxxx" /></label>
        <label>اسم العميل<input name="name" maxlength="100" /></label>
        <label>طريقة التحصيل<select name="payment_method"><option value="cod">تحصيل نقدي عند التسليم (COD)</option></select></label>
        <label>مصاريف الشحن<input name="shipping_fee" inputmode="decimal" placeholder="0.00" /></label>
        <label>الخصم<input name="discount" inputmode="decimal" placeholder="0.00" /></label>
        <label class="span-2">العنوان<input name="address" maxlength="500" /></label>
        <label class="span-2">ملاحظة<input name="note" maxlength="1000" /></label>
        <div class="span-2">
          <div class="panel-head"><h3>الأصناف</h3><button class="btn small" type="button" data-action="order-item-add">+ إضافة صنف</button></div>
          <div id="order-items">${itemRow()}</div>
        </div>
        <div class="form-actions span-2">
          <button class="btn" type="button" data-action="modal-close">إلغاء</button>
          <button class="btn primary" type="submit">إنشاء الطلب</button>
        </div>
      </form>`;
    $('#modal').classList.remove('hidden');
  };

  // ── Customers ──────────────────────────────────────────────────────────
  renderCustomers = async function renderCustomersWorkspace() {
    const query = new URLSearchParams({ page: '1', limit: '100', sortDir: 'desc' });
    if (state.customers.q) query.set('q', state.customers.q);
    const result = await api(`/customers?${query}`);
    state.customers.total = result.total || 0;

    const rows = (result.items || [])
      .map(
        (customer) => `<tr>
          <td><button class="text-link" data-action="customer-detail" data-id="${customer.id}"><strong>${esc(customer.name)}</strong></button></td>
          <td dir="ltr">${esc(customer.phone)}</td>
          <td>${esc(customer.source || '—')}</td>
          <td>${esc(customer.address || '—')}</td>
          <td>${customer.last_interaction ? dateTime(customer.last_interaction) : '—'}</td>
          <td>${dateTime(customer.created_at)}</td>
          <td><button class="btn small" data-action="customer-detail" data-id="${customer.id}">فتح الملف</button></td>
        </tr>`,
      )
      .join('');

    $('#view').innerHTML = `
      <section class="welcome-row">
        <div>
          <span class="eyebrow">CUSTOMER RELATIONSHIPS</span>
          <h2>العملاء</h2>
          <p class="muted">ملف العميل يجمع بياناته وسجل طلباته وحالة المحادثة.</p>
        </div>
        <div class="welcome-actions">
          <span class="chip gold">${esc(state.customers.total)} عميل</span>
          ${can('customers.create') ? '<button class="btn primary" data-action="customer-create">إضافة عميل</button>' : ''}
        </div>
      </section>

      <section class="panel">
        <form class="filters" data-form="customer-filter">
          <input name="q" placeholder="بحث بالاسم أو الهاتف" value="${esc(state.customers.q)}" />
          <button class="btn small primary" type="submit">بحث</button>
          <button class="btn small ghost" type="button" data-action="customer-reset">مسح</button>
        </form>
        <div class="table-wrap">
          <table><thead><tr><th>الاسم</th><th>الهاتف</th><th>المصدر</th><th>العنوان</th><th>آخر تفاعل</th><th>تاريخ الإنشاء</th><th></th></tr></thead>
          <tbody>${rows || emptyRow(7, 'لا توجد بيانات عملاء')}</tbody></table>
        </div>
      </section>`;
  };

  openCustomer = async function openCustomerWorkspace(id) {
    const customer = await api(`/customers/${id}`);
    const orders = customer.orders || [];
    const totalSpend = moneySum(orders.map((order) => order.total_price));
    const lastOrder = orders.slice().sort((a, b) => Number(b.id) - Number(a.id))[0];
    const conversation = customer.conversation_state;

    const orderRows = orders
      .map(
        (order) => `<tr>
          <td><button class="text-link" data-action="order-detail" data-id="${order.id}">${esc(order.order_number || order.id)}</button></td>
          <td>${statusChip(order.status)}</td>
          <td>${esc(PAYMENT_LABELS[order.payment_status] || order.payment_status)}</td>
          <td>${money(order.total_price)}</td>
          <td>${dateTime(order.created_at)}</td>
        </tr>`,
      )
      .join('');

    $('#modal-body').innerHTML = `
      <div class="form-heading">
        <span class="eyebrow">CUSTOMER · ${esc(id)}</span>
        <h2>${esc(customer.name)}</h2>
        <p class="muted small" dir="ltr">${esc(customer.phone)}</p>
      </div>

      <div class="mini-stats">
        <div><span>طلبات</span><strong>${orders.length}</strong></div>
        <div><span>إجمالي قيمة الطلبات</span><strong>${totalSpend}</strong></div>
        <div><span>آخر طلب</span><strong>${lastOrder ? dateTime(lastOrder.created_at) : '—'}</strong></div>
        <div><span>المصدر</span><strong>${esc(customer.source || '—')}</strong></div>
      </div>

      <section class="panel">
        <div class="panel-head"><h3>سجل الطلبات</h3><span class="subtle-count">${orders.length} طلب</span></div>
        <div class="table-wrap">
          <table><thead><tr><th>الطلب</th><th>الحالة</th><th>الدفع</th><th>القيمة</th><th>التاريخ</th></tr></thead>
          <tbody>${orderRows || emptyRow(5, 'لا توجد طلبات')}</tbody></table>
        </div>
      </section>

      ${
        conversation
          ? `<details class="panel definitions"><summary>حالة المحادثة (WhatsApp bot)</summary>
              <pre class="json-box" dir="ltr">${esc(JSON.stringify(conversation, null, 2))}</pre></details>`
          : ''
      }

      ${
        can('customers.update')
          ? `<form class="form-grid" data-form="customer-update" data-id="${customer.id}">
              <h3 class="span-2">بيانات العميل</h3>
              <label>الاسم<input name="name" required maxlength="100" value="${esc(customer.name)}" /></label>
              <label>الهاتف<input name="phone" required maxlength="20" dir="ltr" value="${esc(customer.phone)}" /></label>
              <label>المصدر<input name="source" maxlength="20" value="${esc(customer.source || '')}" /></label>
              <label>العنوان<input name="address" maxlength="255" value="${esc(customer.address || '')}" /></label>
              <div class="form-actions span-2"><button class="btn primary" type="submit">حفظ التعديلات</button></div>
            </form>`
          : ''
      }

      ${
        can('customers.delete')
          ? `<div class="row-actions"><button class="btn small danger" data-action="customer-delete" data-id="${customer.id}" data-name="${esc(customer.name)}">حذف العميل</button></div>
             <p class="muted small">الحذف نهائي ومتاح فقط عندما لا تكون هناك طلبات مرتبطة.</p>`
          : ''
      }`;
    $('#modal').classList.remove('hidden');
  };

  async function openCustomerCreate() {
    $('#modal-body').innerHTML = `
      <div class="form-heading"><span class="eyebrow">CUSTOMER</span><h2>إضافة عميل</h2><p class="muted small">الهاتف فريد لكل عميل.</p></div>
      <form class="form-grid" data-form="customer-create">
        <label>الاسم<input name="name" required maxlength="100" /></label>
        <label>الهاتف<input name="phone" required minlength="5" maxlength="20" dir="ltr" /></label>
        <label>المصدر<input name="source" maxlength="20" value="manual" /></label>
        <label>العنوان<input name="address" maxlength="255" /></label>
        <div class="form-actions span-2"><button class="btn primary" type="submit">حفظ العميل</button></div>
      </form>`;
    $('#modal').classList.remove('hidden');
  }

  // ── Suppliers ──────────────────────────────────────────────────────────
  renderSuppliers = async function renderSuppliersWorkspace() {
    const query = new URLSearchParams({ page: '1', limit: '100', sortDir: 'desc' });
    if (state.suppliers.q) query.set('q', state.suppliers.q);
    query.set('status', state.suppliers.status || 'all');
    const result = await api(`/suppliers?${query}`);
    state.suppliers.total = result.total || 0;

    const rows = (result.items || [])
      .map(
        (supplier) => `<tr>
          <td dir="ltr">${esc(String(supplier.id))}</td>
          <td><button class="text-link" data-action="supplier-detail" data-id="${esc(String(supplier.id))}"><strong>${esc(supplier.name)}</strong></button></td>
          <td><span class="chip ${supplier.is_active ? 'ok' : 'bad'}">${supplier.is_active ? 'نشط' : 'غير نشط'}</span></td>
          <td>${esc(supplier.supplier_products?.length || 0)}</td>
          <td>${dateTime(supplier.created_at)}</td>
          <td><button class="btn small" data-action="supplier-detail" data-id="${esc(String(supplier.id))}">فتح الملف</button></td>
        </tr>`,
      )
      .join('');

    $('#view').innerHTML = `
      <section class="welcome-row">
        <div>
          <span class="eyebrow">SUPPLY CHAIN</span>
          <h2>الموردون</h2>
          <p class="muted">ربط المنتجات، متابعة أوامر التوريد والمدفوعات وتأكيدات التوفر.</p>
        </div>
        <div class="welcome-actions">
          <span class="chip gold">${esc(state.suppliers.total)} مورد</span>
          ${can('suppliers.manage') ? '<button class="btn primary" data-action="supplier-create">إضافة مورد</button>' : ''}
        </div>
      </section>

      <section class="panel">
        <form class="filters" data-form="supplier-filter">
          <input name="q" placeholder="بحث باسم المورد" value="${esc(state.suppliers.q)}" />
          <select name="status" aria-label="حالة المورد"><option value="all" ${state.suppliers.status === 'all' ? 'selected' : ''}>كل الموردين</option><option value="active" ${state.suppliers.status === 'active' ? 'selected' : ''}>النشطون</option><option value="inactive" ${state.suppliers.status === 'inactive' ? 'selected' : ''}>غير النشطين</option></select>
          <button class="btn small primary" type="submit">بحث</button>
          <button class="btn small ghost" type="button" data-action="supplier-reset">مسح</button>
        </form>
        <div class="table-wrap">
          <table><thead><tr><th>المعرف</th><th>المورد</th><th>الحالة</th><th>منتجات مرتبطة</th><th>تاريخ الإضافة</th><th></th></tr></thead>
          <tbody>${rows || emptyRow(6, 'لا توجد سجلات موردين')}</tbody></table>
        </div>
        <p class="muted small">إيقاف المورد يمنع أوامر التوريد الجديدة وربط المنتجات، مع إبقاء سجلاته المالية والتشغيلية متاحة.</p>
      </section>`;
  };

  openSupplier = async function openSupplierWorkspace(id) {
    const [supplier, productsResult] = await Promise.all([
      api(`/suppliers/${encodeURIComponent(id)}`),
      api('/products?page=1&limit=100&sortDir=desc').catch(() => ({ items: [] })),
    ]);
    const linked = supplier.supplier_products || [];
    const linkedIds = new Set(linked.map((row) => Number(row.product_id)));
    const productOptions = (productsResult.items || [])
      .filter((product) => !linkedIds.has(Number(product.id)))
      .map((product) => `<option value="${product.id}">${esc(productTitle(product))}</option>`)
      .join('');

    const orders = (supplier.supplier_orders || [])
      .map(
        (order) => `<tr>
          <td>${esc(order.id)}</td>
          <td>${esc(order.products?.name || '—')}</td>
          <td>${esc(order.quantity)}</td>
          <td>${money(order.total_cost)}</td>
          <td>${money(order.paid_amount)}</td>
          <td>${money(order.remaining_amount)}</td>
          <td>${esc(recordStatus(order.status))}</td>
        </tr>`,
      )
      .join('');

    const payments = (supplier.supplier_payments || [])
      .map(
        (payment) => `<tr><td>${dateTime(payment.created_at)}</td><td>${money(payment.amount)}</td><td>${esc(labelOf({ cash: 'نقدي', bank_transfer: 'تحويل بنكي', vodafone_cash: 'فودافون كاش', other: 'أخرى' }, payment.payment_method))}</td><td>${esc(payment.reference || '—')}</td></tr>`,
      )
      .join('');

    const debts = (supplier.supplier_debts || [])
      .map((debt) => `<tr><td>${money(debt.amount)}</td><td>${esc(debt.status || '—')}</td><td>${dateTime(debt.created_at)}</td></tr>`)
      .join('');

    const confirmations = (supplier.confirmations || [])
      .map(
        (row) => `<tr>
          <td>${esc(row.orders?.order_number || row.order_id)}</td>
          <td>${esc(row.orders?.status || '—')}</td>
          <td>${row.response ? supplierStatusChip(row.response) : '<span class="chip warn">بانتظار الرد</span>'}</td>
          <td>${dateTime(row.requested_at)}</td>
          <td>${row.responded_at ? dateTime(row.responded_at) : '—'}</td>
        </tr>`,
      )
      .join('');

    const productRows = linked
      .map(
        (row) => `<tr>
          <td>${esc(productTitle(row.products))}</td>
          <td>${money(row.products?.sell_price)}</td>
          <td>${esc(row.products?.quantity ?? '—')}</td>
          <td>${can('suppliers.manage') ? `<button class="btn small danger" data-action="supplier-product-unlink" data-supplier="${esc(String(supplier.id))}" data-product="${esc(row.product_id)}">فك الربط</button>` : '—'}</td>
        </tr>`,
      )
      .join('');

    $('#modal-body').innerHTML = `
      <div class="form-heading">
        <span class="eyebrow">SUPPLIER · ${esc(String(supplier.id))}</span>
        <h2>${esc(supplier.name)}</h2>
        <p><span class="chip ${supplier.is_active ? 'ok' : 'bad'}">${supplier.is_active ? 'نشط' : 'غير نشط'}</span></p>
        <p class="muted small">${linked.length} منتج مرتبط · ${(supplier.supplier_orders || []).length} أمر توريد</p>
      </div>

      <section class="panel">
        <div class="panel-head"><h3>المنتجات المرتبطة</h3></div>
        <div class="table-wrap">
          <table><thead><tr><th>المنتج</th><th>سعر البيع</th><th>المخزون</th><th></th></tr></thead>
          <tbody>${productRows || emptyRow(4, 'لا توجد منتجات مرتبطة')}</tbody></table>
        </div>
        ${
          can('suppliers.manage') && productOptions
            ? `<form class="filters" data-form="supplier-link-product" data-id="${esc(String(supplier.id))}">
                <select name="product_id">${productOptions}</select>
                <button class="btn small primary" type="submit">ربط منتج</button>
              </form>`
            : ''
        }
      </section>

      <section class="panel">
        <div class="panel-head"><h3>أوامر التوريد</h3><span class="subtle-count">${(supplier.supplier_orders || []).length}</span></div>
        <div class="table-wrap">
          <table><thead><tr><th>#</th><th>المنتج</th><th>الكمية</th><th>التكلفة</th><th>مدفوع</th><th>متبقي</th><th>الحالة</th></tr></thead>
          <tbody>${orders || emptyRow(7, 'لا توجد أوامر توريد')}</tbody></table>
        </div>
      </section>

      <section class="dashboard-grid">
        <article class="panel">
          <div class="panel-head"><h3>المدفوعات</h3><span class="subtle-count">${(supplier.supplier_payments || []).length}</span></div>
          <div class="table-wrap"><table><thead><tr><th>التاريخ</th><th>المبلغ</th><th>الوسيلة</th><th>المرجع</th></tr></thead><tbody>${payments || emptyRow(4, 'لا توجد مدفوعات')}</tbody></table></div>
          ${
            can('supplier_payments.create')
              ? `<form class="form-grid" data-form="supplier-payment" data-id="${esc(String(supplier.id))}">
                  <h3 class="span-2">تسجيل دفعة للمورد</h3>
                  <label>أمر التوريد (اختياري)<select name="supplier_order_id"><option value="">دفعة عامة</option>${(supplier.supplier_orders || [])
                    .filter((order) => Number(order.remaining_amount) > 0)
                    .map((order) => `<option value="${order.id}">#${order.id} · متبقي ${money(order.remaining_amount)}</option>`)
                    .join('')}</select></label>
                  <label>المبلغ<input name="amount" inputmode="decimal" required /></label>
                  <label>الوسيلة<select name="payment_method"><option value="cash">نقدي</option><option value="bank_transfer">تحويل بنكي</option><option value="vodafone_cash">فودافون كاش</option><option value="other">أخرى</option></select></label>
                  <label>مرجع<input name="reference" maxlength="255" /></label>
                  <div class="form-actions span-2"><button class="btn primary" type="submit">حفظ الدفعة</button></div>
                </form>`
              : ''
          }
        </article>
        <article class="panel">
          <div class="panel-head"><h3>الديون</h3></div>
          <div class="table-wrap"><table><thead><tr><th>المبلغ</th><th>الحالة</th><th>التاريخ</th></tr></thead><tbody>${debts || emptyRow(3, 'لا توجد ديون مسجلة')}</tbody></table></div>
          <div class="panel-head"><h3>تأكيدات التوفر</h3></div>
          <div class="table-wrap"><table><thead><tr><th>الطلب</th><th>حالة الطلب</th><th>الرد</th><th>طُلب</th><th>رُد</th></tr></thead><tbody>${confirmations || emptyRow(5, 'لا توجد تأكيدات')}</tbody></table></div>
        </article>
      </section>

      ${
        can('suppliers.manage')
          ? `<div class="row-actions"><button class="btn ${supplier.is_active ? 'danger' : 'primary'}" data-action="supplier-toggle-status" data-id="${esc(String(supplier.id))}" data-active="${supplier.is_active ? 'true' : 'false'}">${supplier.is_active ? 'تعطيل المورد' : 'تفعيل المورد'}</button></div>
            <form class="form-grid" data-form="supplier-update" data-id="${esc(String(supplier.id))}">
              <label class="span-2">اسم المورد<input name="name" required maxlength="100" value="${esc(supplier.name)}" /></label>
              <div class="form-actions span-2"><button class="btn primary" type="submit">حفظ الاسم</button></div>
            </form>
            <div class="row-actions"><button class="btn small danger" data-action="supplier-delete" data-id="${esc(String(supplier.id))}" data-name="${esc(supplier.name)}">حذف المورد</button></div>
            <p class="muted small">الحذف متاح فقط لمورد بلا منتجات أو أوامر أو مدفوعات أو تأكيدات.</p>`
          : ''
      }`;
    $('#modal').classList.remove('hidden');
  };

  openSupplierCreate = async function openSupplierCreateWorkspace() {
    $('#modal-body').innerHTML = `
      <div class="form-heading"><span class="eyebrow">SUPPLIER</span><h2>إضافة مورد</h2><p class="muted small">يولّد الخادم معرّفًا رقميًا تلقائيًا عند تركه فارغًا.</p></div>
      <form class="form-grid" data-form="supplier-create">
        <label class="span-2">اسم المورد<input name="name" maxlength="100" required /></label>
        <div class="form-actions span-2"><button class="btn primary" type="submit">حفظ المورد</button></div>
      </form>`;
    $('#modal').classList.remove('hidden');
  };

  // ── Products ───────────────────────────────────────────────────────────
  renderProducts = async function renderProductsWorkspace() {
    const query = new URLSearchParams({
      page: String(state.products.page),
      limit: String(state.products.limit),
      sortDir: 'desc',
    });
    if (state.products.q) query.set('q', state.products.q);
    if (state.products.status) query.set('status', state.products.status);

    const result = await api(`/products?${query.toString()}`);
    state.products.total = result.total || 0;

    const rows = (result.items || [])
      .map((product) => {
        const images = product.product_images || [];
        const promo = product.promotional_price != null && Number(product.promotional_price) > 0;
        return `<tr>
          <td dir="ltr">${esc(product.code || '—')}</td>
          <td>
            <button class="text-link" data-action="product-detail" data-id="${product.id}"><strong>${esc(product.name)}</strong></button>
            <small class="table-sub">${esc(product.brand || product.categories?.name || '')}</small>
          </td>
          <td>${promo ? `<strong>${money(product.promotional_price)}</strong><small class="table-sub strike">${money(product.sell_price)}</small>` : money(product.sell_price)}</td>
          <td>${esc(product.quantity ?? 0)}</td>
          <td>${esc(labelOf(AVAILABILITY_LABELS, product.availability_mode))}</td>
          <td><span class="chip ${product.status === 'active' || product.status === 'published' ? 'ok' : 'warn'}">${esc(labelOf(PRODUCT_STATUS_LABELS, product.status))}</span></td>
          <td>${images.length}</td>
          <td>
            <div class="row-actions">
              <button class="btn small" data-action="product-detail" data-id="${product.id}">فتح</button>
              ${can('products.images.manage') ? `<button class="btn small ghost" data-action="ai-open" data-id="${product.id}">استوديو</button>` : ''}
              ${can('products.publish') ? `<button class="btn small ghost" data-action="product-preview" data-id="${product.id}">معاينة النشر</button>` : ''}
            </div>
          </td>
        </tr>`;
      })
      .join('');

    const statusOptions = Object.entries(PRODUCT_STATUS_LABELS)
      .map(
        ([value, label]) =>
          `<option value="${value}" ${state.products.status === value ? 'selected' : ''}>${label}</option>`,
      )
      .join('');

    $('#view').innerHTML = `
      <section class="welcome-row">
        <div>
          <span class="eyebrow">CATALOG</span>
          <h2>المنتجات</h2>
          <p class="muted">الكتالوج والأسعار والتوفر والصور. كود المنتج هو ما يكتبه العميل على واتساب.</p>
        </div>
        <div class="welcome-actions">
          <span class="chip gold">${esc(state.products.total)} منتج</span>
          ${can('categories.read') ? '<button class="btn small" data-action="category-manage">الفئات</button>' : ''}
          ${can('products.create') ? '<button class="btn primary" data-action="product-create">إضافة منتج</button>' : ''}
        </div>
      </section>

      <section class="panel">
        <form class="filters" data-form="product-filter">
          <input name="q" placeholder="بحث بالاسم" value="${esc(state.products.q)}" />
          <select name="status"><option value="">كل الحالات</option>${statusOptions}</select>
          <button class="btn small primary" type="submit">بحث</button>
          <button class="btn small ghost" type="button" data-action="product-reset">مسح</button>
        </form>
        <div class="table-wrap">
          <table><thead><tr><th>الكود</th><th>الاسم</th><th>السعر</th><th>الكمية</th><th>التوفر</th><th>الحالة</th><th>صور</th><th></th></tr></thead>
          <tbody>${rows || emptyRow(8, 'لا توجد منتجات مطابقة')}</tbody></table>
        </div>
        <div class="filters">
          <button class="btn small" data-action="products-page" data-page="${state.products.page - 1}" ${state.products.page <= 1 ? 'disabled' : ''}>السابق</button>
          <span class="muted small">صفحة ${esc(state.products.page)}</span>
          <button class="btn small" data-action="products-page" data-page="${state.products.page + 1}" ${state.products.page * state.products.limit >= state.products.total ? 'disabled' : ''}>التالي</button>
        </div>
      </section>`;
  };

  openProduct = async function openProductWorkspace(id) {
    const [product, variants, suppliersResult] = await Promise.all([
      api(`/products/${id}`),
      api(`/products/${id}/variants`),
      api('/suppliers?limit=100').catch(() => ({ items: [] })),
    ]);
    const variantRows = variants
      .map(
        (variant) => `<tr>
          <td dir="ltr">${esc(variant.sku)}</td>
          <td>${esc(variant.color)}</td>
          <td>${esc(variant.size || '—')}</td>
          <td>${esc(variant.stock_qty)}</td>
          <td>${money(variant.buy_price)}</td>
          <td>${money(variant.sell_price)}</td>
          <td>${variant.is_active ? '<span class="chip ok">نشط</span>' : '<span class="chip bad">موقوف</span>'}</td>
          <td>${can('products.update') ? `<button class="btn small" data-action="variant-edit" data-product="${product.id}" data-variant="${variant.id}">تعديل</button>` : ''}</td>
        </tr>`,
      )
      .join('');
    const images = (product.product_images || [])
      .map(
        (image) => `<div class="image-tile">
          <img src="${esc(image.url)}" alt="${esc(image.color || product.name)}" />
          <span>${esc(image.color || 'الصورة الأصلية')}</span>
          ${can('products.images.manage') ? `<button class="btn small danger" data-action="product-image-delete" data-id="${product.id}" data-image-id="${image.id}">حذف الصورة</button>` : ''}
        </div>`,
      )
      .join('');
    const supplierOptions = (suppliersResult.items || [])
      .map(
        (supplier) =>
          `<option value="${esc(String(supplier.id))}" ${String(supplier.id) === String(product.supplier_id) ? 'selected' : ''}>${esc(supplier.name)}</option>`,
      )
      .join('');

    $('#modal-body').innerHTML = `
      <div class="form-heading">
        <span class="eyebrow">PRODUCT · ${esc(product.code || product.id)}</span>
        <h2>${esc(product.name)}</h2>
        <p class="muted small">${esc(product.brand || '—')} · ${esc(product.material || '—')} · ${esc(product.size || '—')}</p>
      </div>

      <div class="image-gallery">${images || '<p class="empty">لا توجد صور بعد.</p>'}</div>

      <div class="mini-stats">
        <div><span>سعر البيع</span><strong>${money(product.sell_price)}</strong></div>
        <div><span>سعر العرض</span><strong>${product.promotional_price == null ? '—' : money(product.promotional_price)}</strong></div>
        <div><span>المخزون</span><strong>${esc(product.quantity ?? 0)}</strong></div>
        <div><span>التوفر</span><strong>${esc(labelOf(AVAILABILITY_LABELS, product.availability_mode))}</strong></div>
        <div><span>الحالة</span><strong>${esc(labelOf(PRODUCT_STATUS_LABELS, product.status))}</strong></div>
        <div><span>إعادة النشر</span><strong>${product.republish_interval_hours == null ? '—' : `${esc(product.republish_interval_hours)} ساعة`}</strong></div>
      </div>

      <section class="panel">
        <div class="panel-head"><h3>المتغيرات</h3><span class="subtle-count">${variants.length}</span></div>
        <div class="table-wrap"><table><thead><tr><th>SKU</th><th>اللون</th><th>المقاس</th><th>المخزون</th><th>الشراء</th><th>البيع</th><th>الحالة</th><th></th></tr></thead><tbody>${variantRows || emptyRow(8, 'لا توجد متغيرات')}</tbody></table></div>
      </section>

      ${
        can('products.update')
          ? `<form class="form-grid" data-form="product-update" data-id="${product.id}">
              <h3 class="span-2">بيانات المنتج</h3>
              <label>اسم المنتج<input name="name" required maxlength="255" value="${esc(product.name)}" /></label>
              <label>كود المنتج<input name="code" maxlength="64" dir="ltr" placeholder="BGZ-P12" value="${esc(product.code || '')}" /></label>
              <label>المقاس الأساسي<input name="size" required maxlength="50" value="${esc(product.size || '')}" /></label>
              <label>الفئة<input name="category_id" type="number" min="1" value="${esc(product.category_id || '')}" /></label>
              <label>سعر الشراء<input name="buy_price" type="number" min="0" step="0.01" required value="${esc(product.buy_price)}" /></label>
              <label>سعر البيع<input name="sell_price" type="number" min="0" step="0.01" required value="${esc(product.sell_price)}" /></label>
              <label>سعر العرض<input name="promotional_price" type="number" min="0" step="0.01" value="${esc(product.promotional_price ?? '')}" /></label>
              <label>الكمية<input name="quantity" type="number" min="0" value="${esc(product.quantity ?? 0)}" /></label>
              <label>الماركة<input name="brand" maxlength="100" value="${esc(product.brand || '')}" /></label>
              <label>الخامة<input name="material" maxlength="100" value="${esc(product.material || '')}" /></label>
              <label>المورد<select name="supplier_id"><option value="">بدون مورد</option>${supplierOptions}</select></label>
              <label>التوفر<select name="availability_mode">
                <option value="stock" ${product.availability_mode === 'stock' ? 'selected' : ''}>من المخزون</option>
                <option value="supplier" ${product.availability_mode === 'supplier' ? 'selected' : ''}>حسب المورد</option>
              </select></label>
              <label>الحالة<select name="status">
                ${Object.entries(PRODUCT_STATUS_LABELS).map(([value, label]) => `<option value="${value}" ${product.status === value ? 'selected' : ''}>${label}</option>`).join('')}
              </select></label>
              <label>إعادة النشر كل ساعة<input name="republish_interval_hours" type="number" min="1" max="720" value="${esc(product.republish_interval_hours ?? '')}" /></label>
              <label class="span-2">الوصف<textarea name="description" rows="3">${esc(product.description || '')}</textarea></label>
              <div class="form-actions span-2">
                ${can('products.delete') ? `<button class="btn danger" type="button" data-action="product-delete" data-id="${product.id}" data-name="${esc(product.name)}">حذف المنتج</button>` : ''}
                <button class="btn primary" type="submit">حفظ المنتج</button>
              </div>
            </form>
            <form class="form-grid" data-form="variant-create" data-id="${product.id}">
              <h3 class="span-2">إضافة متغير</h3>
              <label>اللون<input name="color" required maxlength="50" /></label>
              <label>المقاس<input name="size" maxlength="50" /></label>
              <label>الكمية الأولية<input name="stock_qty" type="number" min="0" value="0" /></label>
              <label>SKU اختياري<input name="sku" maxlength="64" dir="ltr" /></label>
              <label>سعر الشراء<input name="buy_price" type="number" min="0" step="0.01" placeholder="سعر المنتج" /></label>
              <label>سعر البيع<input name="sell_price" type="number" min="0" step="0.01" placeholder="سعر المنتج" /></label>
              <div class="form-actions span-2"><button class="btn" type="submit">إضافة المتغير</button></div>
            </form>`
          : ''
      }

      <div class="row-actions">
        <button class="btn" data-action="ai-open" data-id="${product.id}">فتح في استوديو الصور</button>
      </div>`;
    $('#modal').classList.remove('hidden');
    $('#modal').dataset.productId = String(id);
  };

  let openVariantEdit;
  openVariantEdit = async function openVariantEditWorkspace(productId, variantId) {
    const variants = await api(`/products/${productId}/variants`);
    const variant = variants.find((row) => Number(row.id) === Number(variantId));
    if (!variant) return toast('المتغير غير موجود', true);

    $('#modal-body').innerHTML = `
      <div class="form-heading">
        <span class="eyebrow">VARIANT · ${esc(variant.sku)}</span>
        <h2>تعديل المتغير</h2>
        <p class="muted small">المخزون لا يُعدّل من هنا؛ استخدم شاشة المخزون ليُسجَّل كل تغيير كحركة.</p>
      </div>
      <form class="form-grid" data-form="variant-update" data-id="${productId}" data-variant="${variantId}">
        <label>اللون<input name="color" required maxlength="50" value="${esc(variant.color)}" /></label>
        <label>المقاس<input name="size" maxlength="50" value="${esc(variant.size || '')}" /></label>
        <label>سعر الشراء<input name="buy_price" type="number" min="0" step="0.01" value="${esc(variant.buy_price ?? '')}" /></label>
        <label>سعر البيع<input name="sell_price" type="number" min="0" step="0.01" value="${esc(variant.sell_price ?? '')}" /></label>
        <label class="span-2 checkbox-row"><input name="is_active" type="checkbox" ${variant.is_active ? 'checked' : ''} /> متاح للبيع</label>
        <div class="form-actions span-2">
          <button class="btn" type="button" data-action="product-detail" data-id="${productId}">رجوع للمنتج</button>
          <button class="btn primary" type="submit">حفظ المتغير</button>
        </div>
      </form>`;
    $('#modal').classList.remove('hidden');
  };

  let openCategoryManager;
  openCategoryManager = async function openCategoryManagerWorkspace() {
    const result = await api('/categories?limit=100&sortDir=asc');
    const rows = (result.items || [])
      .map(
        (category) => `<tr>
          <td>${esc(category.name)}</td>
          <td>${esc(category._count?.products ?? 0)}</td>
          <td><div class="row-actions">
            ${can('categories.update') ? `<button class="btn small" data-action="category-rename" data-id="${category.id}" data-name="${esc(category.name)}">إعادة تسمية</button>` : ''}
            ${can('categories.delete') ? `<button class="btn small danger" data-action="category-delete" data-id="${category.id}" data-name="${esc(category.name)}">حذف</button>` : ''}
          </div></td>
        </tr>`,
      )
      .join('');

    $('#modal-body').innerHTML = `
      <div class="form-heading">
        <span class="eyebrow">CATEGORIES</span>
        <h2>فئات المنتجات</h2>
        <p class="muted small">لا يمكن حذف فئة مرتبطة بمنتجات. انقل المنتجات أولًا.</p>
      </div>
      <div class="table-wrap">
        <table><thead><tr><th>الفئة</th><th>منتجات</th><th></th></tr></thead>
        <tbody>${rows || emptyRow(3, 'لا توجد فئات بعد')}</tbody></table>
      </div>
      ${
        can('categories.create')
          ? `<form class="form-grid" data-form="category-create">
              <label class="span-2">اسم الفئة الجديدة<input name="name" required maxlength="255" /></label>
              <div class="form-actions span-2"><button class="btn primary" type="submit">إضافة الفئة</button></div>
            </form>`
          : ''
      }
      <div class="row-actions"><button class="btn" type="button" data-action="modal-close">إغلاق</button></div>`;
    $('#modal').classList.remove('hidden');
  };

  openProductCreate = async function openProductCreateWorkspace() {
    const [categories, suppliersResult] = await Promise.all([
      api('/categories?limit=100').catch(() => ({ items: [] })),
      api('/suppliers?limit=100').catch(() => ({ items: [] })),
    ]);
    const categoryOptions = (categories.items || [])
      .map((category) => `<option value="${esc(category.id)}">${esc(category.name)}</option>`)
      .join('');
    const supplierOptions = (suppliersResult.items || [])
      .map((supplier) => `<option value="${esc(String(supplier.id))}">${esc(supplier.name)}</option>`)
      .join('');

    $('#modal-body').innerHTML = `
      <div class="form-heading"><span class="eyebrow">CATALOG</span><h2>إضافة منتج</h2><p class="muted small">كود المنتج هو ما يكتبه العميل على واتساب. يمكن إضافة المتغيرات والصور بعد الحفظ.</p></div>
      <form data-form="product-create" class="form-grid">
        <label>اسم المنتج<input name="name" required maxlength="255" /></label>
        <label>كود المنتج<input name="code" required maxlength="64" dir="ltr" placeholder="BGZ-P12" pattern="[A-Za-z0-9_-]+" /></label>
        <label>المقاس الأساسي<input name="size" required maxlength="50" /></label>
        <label>الفئة<select name="category_id"><option value="">بدون فئة</option>${categoryOptions}</select></label>
        <label>سعر الشراء<input name="buy_price" type="number" min="0" step="0.01" required /></label>
        <label>سعر البيع<input name="sell_price" type="number" min="0" step="0.01" required /></label>
        <label>سعر العرض<input name="promotional_price" type="number" min="0" step="0.01" /></label>
        <label>الكمية الأولية<input name="quantity" type="number" min="0" step="1" value="0" /></label>
        <label>الماركة<input name="brand" maxlength="100" /></label>
        <label>الخامة<input name="material" maxlength="100" /></label>
        <label>المورد<select name="supplier_id"><option value="">بدون مورد</option>${supplierOptions}</select></label>
        <label>التوفر<select name="availability_mode"><option value="stock">من المخزون</option><option value="supplier">حسب المورد</option></select></label>
        <label>الحالة<select name="status"><option value="draft">مسودة</option><option value="active">نشط</option><option value="published">منشور</option></select></label>
        <label class="span-2">الوصف<textarea name="description" rows="3"></textarea></label>
        <div class="form-actions span-2">
          <button class="btn" type="button" data-action="modal-close">إلغاء</button>
          <button class="btn primary" type="submit">حفظ المنتج</button>
        </div>
      </form>`;
    $('#modal').classList.remove('hidden');
  };

  // ── Inventory ──────────────────────────────────────────────────────────
  renderInventory = async function renderInventoryWorkspace() {
    const query = new URLSearchParams({ page: '1', limit: '100', sortDir: 'desc' });
    if (state.inventory.q) query.set('q', state.inventory.q);
    if (state.inventory.low_stock) query.set('low_stock', 'true');

    const result = await api(`/inventory/variants?${query.toString()}`);
    state.inventory.total = result.total || 0;
    const items = result.items || [];

    const outOfStock = items.filter((variant) => Number(variant.available_qty ?? 0) <= 0).length;
    const reserved = items.reduce((sum, variant) => sum + Number(variant.reserved_qty || 0), 0);
    const units = items.reduce((sum, variant) => sum + Number(variant.stock_qty || 0), 0);

    const rows = items
      .map((variant) => {
        const available = Number(variant.available_qty ?? variant.stock_qty - variant.reserved_qty);
        const tone = available <= 0 ? 'bad' : available <= 3 ? 'warn' : 'ok';
        return `<tr>
          <td><strong>${esc(variant.products?.name || '—')}</strong><small class="table-sub">${esc(variant.products?.code || '')}</small></td>
          <td dir="ltr">${esc(variant.sku)}</td>
          <td>${esc(variant.color)} ${esc(variant.size || '')}</td>
          <td>${esc(variant.stock_qty)}</td>
          <td>${esc(variant.reserved_qty)}</td>
          <td><span class="chip ${tone}">${esc(available)}</span></td>
          <td>${money(variant.sell_price ?? variant.products?.sell_price)}</td>
          <td>${can('inventory.adjust') ? `<button class="btn small" data-action="stock-detail" data-id="${variant.id}">الحركات / تعديل</button>` : ''}</td>
        </tr>`;
      })
      .join('');

    $('#view').innerHTML = `
      <section class="welcome-row">
        <div>
          <span class="eyebrow">INVENTORY</span>
          <h2>المخزون</h2>
          <p class="muted">الكميات حسب المتغير. الحجز والتحرير يتمان تلقائيًا عبر دورة الطلب.</p>
        </div>
        <div class="welcome-actions"><span class="chip gold">${esc(state.inventory.total)} متغير</span></div>
      </section>

      <section class="metric-grid compact-metrics">
        ${metricCard('إجمالي الوحدات', esc(units), 'ضمن هذه الصفحة', 'teal', '▦')}
        ${metricCard('وحدات محجوزة', esc(reserved), 'مرتبطة بطلبات', 'gold', '◷')}
        ${metricCard('نافد', esc(outOfStock), 'متاح ≤ 0', 'amber', '⊘')}
        ${metricCard('متغيرات معروضة', esc(items.length), `من ${esc(state.inventory.total)}`, 'blue', '◇')}
      </section>

      <section class="panel">
        <form class="filters" data-form="inventory-filter">
          <input name="q" placeholder="بحث بالمنتج / SKU / اللون" value="${esc(state.inventory.q)}" />
          <label class="inline-check"><input type="checkbox" name="low_stock" ${state.inventory.low_stock ? 'checked' : ''} /> المخزون المنخفض فقط</label>
          <button class="btn small primary" type="submit">تصفية</button>
          <button class="btn small ghost" type="button" data-action="inventory-reset">مسح</button>
        </form>
        <div class="table-wrap">
          <table><thead><tr><th>المنتج</th><th>SKU</th><th>اللون والمقاس</th><th>المخزون</th><th>محجوز</th><th>متاح</th><th>سعر البيع</th><th></th></tr></thead>
          <tbody>${rows || emptyRow(8, 'لا توجد متغيرات مطابقة')}</tbody></table>
        </div>
        <p class="muted small">لا يوجد تعديل يدوي للحجز: الحجز يُنشأ ويُحرر من دورة حياة الطلب نفسها.</p>
      </section>`;
  };

  // ── Deliveries ─────────────────────────────────────────────────────────
  renderDeliveries = async function renderDeliveriesWorkspace() {
    const query = new URLSearchParams({ page: '1', limit: '100', sortDir: 'desc' });
    if (state.deliveries.status) query.set('status', state.deliveries.status);
    const [deliveries, agents] = await Promise.all([
      api(`/deliveries?${query.toString()}`),
      api('/deliveries/agents').catch(() => []),
    ]);
    state.deliveries.total = deliveries.total || 0;
    const items = deliveries.items || [];

    const rows = items
      .map(
        (delivery) => `<tr>
          <td><button class="text-link" data-action="order-detail" data-id="${delivery.order_id}">${esc(delivery.orders?.order_number || delivery.order_id)}</button></td>
          <td>${esc(delivery.orders?.customers?.name || '—')}<br /><span class="muted small" dir="ltr">${esc(delivery.orders?.customers?.phone || '')}</span></td>
          <td>${esc(delivery.delivery_agents?.users?.username || delivery.agent_id)}</td>
          <td>${statusChip(delivery.status)}</td>
          <td>${delivery.collected_amount == null ? '—' : money(delivery.collected_amount)}</td>
          <td>${dateTime(delivery.assigned_at)}</td>
          <td><button class="btn small" data-action="delivery-detail" data-id="${delivery.id}">فتح</button></td>
        </tr>`,
      )
      .join('');

    const agentRows = agents
      .map(
        (agent) => `<tr>
          <td>${esc(agent.users?.username || agent.user_id)}</td>
          <td dir="ltr">${esc(agent.phone || '—')}</td>
          <td>${esc(agent.zone || '—')}</td>
          <td>${esc(agent.activeDeliveries || 0)}</td>
          <td>${esc(agent.daily_capacity || '—')}</td>
          <td><span class="chip ${agent.is_active ? 'ok' : 'bad'}">${agent.is_active ? 'نشط' : 'متوقف'}</span></td>
          <td>${can('deliveries.manage') ? `<div class="row-actions"><button class="btn small" data-action="agent-edit" data-id="${agent.user_id}" data-username="${esc(agent.users?.username || agent.user_id)}" data-phone="${esc(agent.phone || '')}" data-zone="${esc(agent.zone || '')}" data-capacity="${esc(agent.daily_capacity || 10)}">تعديل</button><button class="btn small" data-action="agent-toggle" data-id="${agent.user_id}" data-active="${agent.is_active}">${agent.is_active ? 'إيقاف' : 'تفعيل'}</button></div>` : ''}</td>
        </tr>`,
      )
      .join('');

    const statusOptions = Object.entries(DELIVERY_LABELS)
      .map(
        ([value, label]) =>
          `<option value="${value}" ${state.deliveries.status === value ? 'selected' : ''}>${label}</option>`,
      )
      .join('');

    $('#view').innerHTML = `
      <section class="welcome-row">
        <div>
          <span class="eyebrow">FIELD OPERATIONS</span>
          <h2>التوصيل والمندوبون</h2>
          <p class="muted">إسناد ومتابعة وتسليم من لوحة الإدارة، مع نفس الخدمات التي يستخدمها المندوب.</p>
        </div>
        <div class="welcome-actions"><span class="chip gold">${esc(state.deliveries.total)} سجل</span></div>
      </section>

      <section class="panel">
        <form class="filters" data-form="delivery-filter">
          <select name="status"><option value="">كل حالات التوصيل</option>${statusOptions}</select>
          <button class="btn small primary" type="submit">تصفية</button>
          <button class="btn small ghost" type="button" data-action="delivery-reset">مسح</button>
        </form>
        <div class="table-wrap">
          <table><thead><tr><th>الطلب</th><th>العميل</th><th>المندوب</th><th>الحالة</th><th>المحصل</th><th>الإسناد</th><th></th></tr></thead>
          <tbody>${rows || emptyRow(7, 'لا توجد توصيلات')}</tbody></table>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head">
          <div><span class="eyebrow">DELIVERY AGENTS</span><h2>المندوبون</h2></div>
          <div class="filters">
            <span class="subtle-count">${agents.length} مندوب</span>
            ${can('deliveries.manage') ? '<button class="btn small primary" data-action="agent-create">إضافة مندوب</button>' : ''}
          </div>
        </div>
        <div class="table-wrap">
          <table><thead><tr><th>المستخدم</th><th>الهاتف</th><th>المنطقة</th><th>مهام نشطة</th><th>السعة</th><th>الحالة</th><th></th></tr></thead>
          <tbody>${agentRows || emptyRow(7, 'لا يوجد مندوبون')}</tbody></table>
        </div>
      </section>`;
  };

  openDelivery = async function openDeliveryWorkspace(id) {
    const [delivery, agents] = await Promise.all([api(`/deliveries/${id}`), api('/deliveries/agents')]);
    const order = delivery.orders || {};
    const customer = order.customers || {};
    const address =
      order.address_snapshot && typeof order.address_snapshot === 'object'
        ? order.address_snapshot.address || ''
        : '';
    const items = (order.order_items || [])
      .map(
        (item) => `<tr><td>${esc(item.product_variants?.products?.name || '—')}</td><td>${esc(item.product_variants?.color || '')} ${esc(item.product_variants?.size || '')}</td><td>${esc(item.quantity)}</td><td>${money(item.unit_price)}</td></tr>`,
      )
      .join('');
    const agentOptions = agents
      .filter((agent) => agent.is_active)
      .map(
        (agent) =>
          `<option value="${agent.user_id}" ${String(agent.user_id) === String(delivery.agent_id) ? 'selected' : ''}>${esc(agent.users?.username || agent.user_id)}${agent.zone ? ` · ${esc(agent.zone)}` : ''}</option>`,
      )
      .join('');

    const actions = [];
    if (delivery.status === 'assigned' && can('deliveries.manage')) {
      actions.push('<button class="btn small primary" data-action="delivery-pickup">تسجيل الاستلام</button>');
    }
    if (['picked_up', 'out_for_delivery', 'assigned'].includes(delivery.status) && can('deliveries.manage')) {
      actions.push('<button class="btn small primary" data-action="delivery-done">تأكيد التسليم والتحصيل</button>');
      actions.push('<button class="btn small danger" data-action="delivery-fail">تعذر التسليم</button>');
    }

    $('#modal-body').innerHTML = `
      <div class="form-heading">
        <span class="eyebrow">DELIVERY · ${esc(order.order_number || order.id)}</span>
        <h2>${statusChip(delivery.status)}</h2>
        <p class="muted small">${esc(customer.name || '—')} · <span dir="ltr">${esc(customer.phone || '—')}</span></p>
      </div>

      <div class="detail-grid">
        <div class="item"><span>المندوب</span><span>${esc(delivery.delivery_agents?.users?.username || delivery.agent_id)}</span></div>
        <div class="item"><span>هاتف المندوب</span><span dir="ltr">${esc(delivery.delivery_agents?.phone || '—')}</span></div>
        <div class="item"><span>المبلغ المحصل</span><span>${delivery.collected_amount == null ? 'غير مسجل' : money(delivery.collected_amount)}</span></div>
        <div class="item"><span>إجمالي الطلب</span><span>${money(order.total_price)}</span></div>
        <div class="item"><span>سبب الفشل</span><span>${esc(delivery.failure_reason || '—')}</span></div>
        <div class="item"><span>إثبات التسليم</span><span>${delivery.proof_url ? `<a href="${esc(delivery.proof_url)}" target="_blank" rel="noopener">فتح</a>` : 'غير متوفر'}</span></div>
      </div>
      ${address ? `<div class="notice"><strong>العنوان:</strong> ${esc(address)}</div>` : ''}

      <div class="panel">
        <div class="panel-head"><h3>أصناف الطلب</h3></div>
        <div class="table-wrap"><table><thead><tr><th>المنتج</th><th>اللون / المقاس</th><th>الكمية</th><th>السعر</th></tr></thead><tbody>${items || emptyRow(4, 'لا توجد أصناف')}</tbody></table></div>
      </div>

      <div class="row-actions">${actions.join('') || '<span class="muted small">لا توجد إجراءات متاحة لهذه الحالة.</span>'}</div>

      ${
        can('deliveries.manage') && delivery.status !== 'delivered'
          ? `<form class="form-grid" data-form="delivery-reassign" data-id="${delivery.id}">
              <label class="span-2">إعادة الإسناد إلى<select name="agent_id" required>${agentOptions}</select></label>
              <div class="form-actions span-2"><button class="btn primary" type="submit">حفظ الإسناد</button></div>
            </form>`
          : ''
      }`;
    $('#modal').classList.remove('hidden');
    $('#modal').dataset.deliveryId = String(id);
  };

  // ── Users ──────────────────────────────────────────────────────────────
  renderUsers = async function renderUsersWorkspace() {
    const query = new URLSearchParams({ page: '1', limit: '100', sortDir: 'desc' });
    if (state.users.q) query.set('q', state.users.q);
    if (state.users.status) query.set('status', state.users.status);
    if (state.users.role) query.set('role', state.users.role);
    const [result, roles] = await Promise.all([api(`/users?${query}`), api('/users/roles')]);
    state.users.total = result.total || 0;

    const rows = (result.items || [])
      .map(
        (user) => `<tr>
          <td><strong>${esc(user.username)}</strong><small class="table-sub">${esc(user.email || '')}</small></td>
          <td>${esc((user.roles || []).join('، ') || '—')}</td>
          <td>${user.delivery_profile ? esc(user.delivery_profile.zone || 'مندوب') + (user.delivery_profile.is_active ? '' : ' · موقوف') : '<span class="muted small">—</span>'}</td>
          <td><span class="chip ${user.status === 'active' ? 'ok' : 'bad'}">${esc(recordStatus(user.status))}</span></td>
          <td>${dateTime(user.last_login_at)}</td>
          <td>${can('users.manage') ? `<button class="btn small" data-action="user-edit" data-username="${esc(user.username)}">تعديل</button>` : ''}</td>
        </tr>`,
      )
      .join('');

    const roleCards = roles
      .map(
        (role) => `<details class="role-card">
          <summary><span>${esc(role.name)}</span><small>${esc(role._count?.user_roles || 0)} مستخدم · ${esc((role.permissions || []).length)} صلاحية</small></summary>
          <p class="muted small">${esc(role.description || 'بدون وصف')}</p>
          <div class="role-list">${(role.permissions || []).map((permission) => `<span class="role-pill">${esc(permission)}</span>`).join('') || '<span class="muted small">لا توجد صلاحيات مسجلة</span>'}</div>
        </details>`,
      )
      .join('');

    const roleOptions = roles
      .map(
        (role) =>
          `<option value="${esc(role.name)}" ${state.users.role === role.name ? 'selected' : ''}>${esc(role.name)}</option>`,
      )
      .join('');

    const statusOptions = [
      ['active', 'نشط'],
      ['disabled', 'معطل'],
      ['locked', 'مقفل'],
    ]
      .map(
        ([value, label]) =>
          `<option value="${value}" ${state.users.status === value ? 'selected' : ''}>${label}</option>`,
      )
      .join('');

    $('#view').innerHTML = `
      <section class="welcome-row">
        <div>
          <span class="eyebrow">ACCESS CONTROL</span>
          <h2>المستخدمون والصلاحيات</h2>
          <p class="muted">الأدوار ومحتوى صلاحياتها معروضان من الخادم نفسه.</p>
        </div>
        <div class="welcome-actions">
          <span class="chip gold">${esc(state.users.total)} مستخدم</span>
          ${can('users.manage') ? '<button class="btn primary" data-action="user-create">إضافة مستخدم</button>' : ''}
        </div>
      </section>

      <section class="panel">
        <div class="panel-head"><div><span class="eyebrow">ROLES</span><h2>الأدوار</h2></div><span class="subtle-count">${roles.length} دور</span></div>
        <div class="role-cards">${roleCards || '<p class="empty">لا توجد أدوار</p>'}</div>
      </section>

      <section class="panel">
        <form class="filters" data-form="user-filter">
          <input name="q" placeholder="بحث باسم المستخدم" value="${esc(state.users.q)}" />
          <select name="status"><option value="">كل الحالات</option>${statusOptions}</select>
          <select name="role"><option value="">كل الأدوار</option>${roleOptions}</select>
          <button class="btn small primary" type="submit">تصفية</button>
          <button class="btn small ghost" type="button" data-action="user-reset">مسح</button>
        </form>
        <div class="table-wrap">
          <table><thead><tr><th>المستخدم</th><th>الأدوار</th><th>ملف المندوب</th><th>الحالة</th><th>آخر دخول</th><th></th></tr></thead>
          <tbody>${rows || emptyRow(6, 'لا يوجد مستخدمون مطابقون')}</tbody></table>
        </div>
      </section>`;
  };

  const modalOrderId = () => Number($('#modal').dataset.orderId || 0);
  const modalDeliveryId = () => Number($('#modal').dataset.deliveryId || 0);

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
      case 'supplier-toggle-status': {
        const activate = node.dataset.active !== 'true';
        await api(`/suppliers/${encodeURIComponent(node.dataset.id)}/status`, {
          method: 'PATCH', body: { is_active: activate },
        });
        toast(activate ? 'تم تفعيل المورد' : 'تم تعطيل المورد');
        await openSupplier(node.dataset.id);
        return renderSuppliers();
      }
      case 'supplier-create':
        return openSupplierCreate();
      case 'stock-detail':
        return openStock(Number(node.dataset.id));
      case 'delivery-detail':
        return openDelivery(Number(node.dataset.id));
      case 'agent-create':
        return openAgentCreate();
      case 'agent-edit':
        return openAgentEdit({ id: node.dataset.id, username: node.dataset.username, phone: node.dataset.phone, zone: node.dataset.zone, daily_capacity: node.dataset.capacity });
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
        toast('تم إنشاء رابط تأكيد المورد');
        return openOrder(modalOrderId());
      }
      case 'copy-supplier-link': {
        const link = node.dataset.link || '';
        if (!link) return;
        try {
          await navigator.clipboard.writeText(link);
          toast('تم نسخ رابط المورد');
        } catch {
          window.prompt('انسخ رابط المورد:', link);
        }
        return;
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
      state.suppliers.status = ['active', 'inactive'].includes(String(data.status)) ? String(data.status) : 'all';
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
        buy_price: String(data.buy_price || '').trim() || undefined,
        sell_price: String(data.sell_price || '').trim() || undefined,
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

    if (kind === 'agent-update') {
      await api(`/deliveries/agents/${form.dataset.id}`, { method: 'PATCH', body: { phone: String(data.phone).trim(), zone: String(data.zone || '').trim() || null, daily_capacity: Number(data.daily_capacity) } });
      $('#modal').classList.add('hidden');
      toast('تم تحديث ملف المندوب');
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
      toast('أضيفت الرسالة للقائمة؛ الإرسال غير مفعّل حاليًا');
      return renderWhatsapp();
    }
  }

  // ── Phase 3 action / form extensions ───────────────────────────────────
  downloadCsv = async function downloadCsvFile(url) {
    const response = await fetch(url, { headers: { Authorization: `Bearer ${state.token}` } });
    if (!response.ok) throw new Error('تعذر تصدير الملف');
    const blob = await response.blob();
    const disposition = response.headers.get('content-disposition') || '';
    const match = /filename="?([^";]+)"?/i.exec(disposition);
    const fallback = url.split('?')[0].split('/').pop() || 'export.csv';
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = match?.[1] || fallback;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(link.href);
  };

  const baseHandleAction = handleAction;
  handleAction = async function phase3HandleAction(action, node) {
    switch (action) {
      case 'whatsapp-open-thread':
        state.whatsapp.threadId = Number(node.dataset.id);
        state.whatsapp.customerCandidates = null;
        state.whatsapp.customerQuery = '';
        return renderWhatsapp();
      case 'whatsapp-refresh':
        return renderWhatsapp();
      case 'whatsapp-tab':
        state.whatsapp.tab = node.dataset.tab || 'inbox';
        return renderWhatsapp();
      case 'whatsapp-filter':
        state.whatsapp.filter = node.dataset.filter || 'all';
        state.whatsapp.threadId = null;
        state.whatsapp.customerCandidates = null;
        state.whatsapp.customerQuery = '';
        return renderWhatsapp();
      case 'whatsapp-toggle-status': {
        if (!state.whatsapp.threadId) return;
        const nextStatus = node.dataset.status === 'closed' ? 'closed' : 'open';
        await waApiCall(() => api(`/whatsapp/threads/${state.whatsapp.threadId}/status`, {
          method: 'PATCH',
          body: { status: nextStatus },
        }));
        toast(nextStatus === 'closed' ? 'تم إغلاق المحادثة' : 'تمت إعادة فتح المحادثة');
        return renderWhatsapp();
      }
      case 'whatsapp-quick-use': {
        const input = document.getElementById('wa-message-input');
        if (!input) return;
        if (input.disabled) return toast('نافذة الخدمة مغلقة — استخدم قالبًا معتمدًا', true);
        input.value = node.dataset.body || '';
        input.focus();
        return;
      }
      case 'whatsapp-quick-edit': {
        const title = prompt('عنوان الرد السريع:', node.dataset.title || '');
        if (title === null) return;
        const body = prompt('نص الرد السريع:', node.dataset.body || '');
        if (body === null) return;
        if (!title.trim() || !body.trim()) return toast('العنوان والنص مطلوبان', true);
        await waApiCall(() => api(`/whatsapp/quick-replies/${node.dataset.id}`, {
          method: 'PATCH',
          body: { title: title.trim(), body: body.trim(), category: node.dataset.category || 'general' },
        }));
        toast('تم تحديث الرد السريع');
        return renderWhatsapp();
      }
      case 'whatsapp-quick-delete': {
        if (!confirm(`حذف الرد السريع «${node.dataset.title || ''}»؟`)) return;
        await waApiCall(() => api(`/whatsapp/quick-replies/${node.dataset.id}`, { method: 'DELETE' }));
        toast('تم حذف الرد السريع');
        return renderWhatsapp();
      }
      case 'whatsapp-note-delete': {
        if (!state.whatsapp.threadId) return;
        if (!confirm('حذف هذه الملاحظة الداخلية؟')) return;
        await waApiCall(() => api(`/whatsapp/threads/${state.whatsapp.threadId}/notes/${node.dataset.note}`, { method: 'DELETE' }));
        toast('تم حذف الملاحظة الداخلية');
        return renderWhatsapp();
      }
      case 'whatsapp-link-candidate': {
        if (!state.whatsapp.threadId) return;
        await api(`/whatsapp/threads/${state.whatsapp.threadId}/customer`, {
          method: 'POST',
          body: { customer_id: Number(node.dataset.id) },
        });
        state.whatsapp.customerCandidates = null;
        state.whatsapp.customerQuery = '';
        toast('تم ربط العميل بعد مطابقة رقم الهاتف');
        return renderWhatsapp();
      }
      case 'whatsapp-reprocess-message': {
        await waApiCall(() => api(`/whatsapp/messages/${node.dataset.id}/reprocess`, { method: 'POST', body: {} }));
        toast('أُعيدت الرسالة إلى طابور الإرسال للمعالجة');
        return renderWhatsapp();
      }
      case 'whatsapp-reprocess-event': {
        await waApiCall(() => api(`/whatsapp/events/${node.dataset.id}/reprocess`, { method: 'POST', body: {} }));
        toast('أُعيد الحدث إلى قائمة الانتظار للمعالجة');
        return renderWhatsapp();
      }
      case 'whatsapp-template-sync': {
        try {
          const result = await api('/whatsapp/templates/sync', { method: 'POST', body: {} });
          toast(`تمت مزامنة ${result?.synced ?? 0} قالب من Meta`);
        } catch (error) {
          if (error?.code === 'META_NOT_CONFIGURED') {
            toast('مزامنة Meta تحتاج WHATSAPP_META_ACCESS_TOKEN و WHATSAPP_META_WABA_ID', true);
          } else if (error?.code === 'SCHEMA_NOT_READY') {
            toast(WA_SCHEMA_PENDING_AR, true);
          } else {
            toast(apiErrorMessage(error, 'تعذرت مزامنة القوالب'), true);
          }
        }
        return renderWhatsapp();
      }
      case 'whatsapp-template-delete': {
        if (!confirm(`حذف القالب المحلي «${node.dataset.name || ''}»؟`)) return;
        await waApiCall(() => api(`/whatsapp/templates/local/${node.dataset.id}`, { method: 'DELETE' }));
        toast('تم حذف القالب المحلي');
        return renderWhatsapp();
      }
      case 'whatsapp-trigger-toggle': {
        const nextActive = node.dataset.active !== 'true';
        await waApiCall(() => api(`/whatsapp/automation/keyword-triggers/${node.dataset.id}`, {
          method: 'PATCH',
          body: { is_active: nextActive },
        }));
        toast(nextActive ? 'تم تفعيل المشغّل' : 'تم تعطيل المشغّل');
        return renderWhatsapp();
      }
      case 'whatsapp-trigger-delete': {
        if (!confirm(`حذف مشغّل الكلمة «${node.dataset.keyword || ''}»؟`)) return;
        await waApiCall(() => api(`/whatsapp/automation/keyword-triggers/${node.dataset.id}`, { method: 'DELETE' }));
        toast('تم حذف المشغّل');
        return renderWhatsapp();
      }
      case 'whatsapp-order-item-add': {
        const container = document.getElementById('wa-order-items');
        const first = container?.querySelector('[data-wa-order-item]');
        if (!container || !first) return;
        const clone = first.cloneNode(true);
        clone.querySelectorAll('input').forEach((input) => {
          input.value = input.name === 'quantity' ? '1' : '';
        });
        clone.querySelectorAll('select').forEach((select) => {
          select.selectedIndex = 0;
        });
        container.appendChild(clone);
        return;
      }
      case 'whatsapp-order-item-remove': {
        const row = node.closest('[data-wa-order-item]');
        const container = document.getElementById('wa-order-items');
        if (!row || !container) return;
        if (container.querySelectorAll('[data-wa-order-item]').length <= 1) {
          return toast('يجب أن يحتوي الطلب على صنف واحد على الأقل', true);
        }
        row.remove();
        return;
      }
      case 'whatsapp-retry':
        await api(`/whatsapp/messages/${node.dataset.id}/retry`, { method: 'POST', body: {} });
        toast('أُعيدت الرسالة إلى قائمة المحاولات');
        return renderWhatsapp();
      case 'whatsapp-open-order':
        await openOrder(Number(node.dataset.id));
        return loadView();
      case 'ai-open': {
        state.ai.productId = Number(node.dataset.id);
        state.ai.imageUrl = null;
        await setView('ai');
        return;
      }
      case 'ai-select-image': {
        state.ai.imageUrl = node.dataset.url;
        return renderAiStudio();
      }
      case 'ai-local-tool': {
        state.ai.tool = node.dataset.tool || 'square';
        return renderAiStudio();
      }
      case 'ai-run': {
        if (!state.ai.productId || !state.ai.imageUrl) return toast('اختر منتجًا وصورة أولًا', true);
        try {
          await api('/ai/jobs', {
            method: 'POST',
            body: {
              product_id: state.ai.productId,
              image_url: state.ai.imageUrl,
              operation: node.dataset.operation,
            },
          });
          toast('تم إرسال الصورة إلى مزوّد الذكاء الاصطناعي');
          return renderAiStudio();
        } catch (error) {
          toast(apiErrorMessage(error), true);
          return renderAiStudio();
        }
      }
      case 'ai-poll': {
        await api(`/ai/jobs/${encodeURIComponent(node.dataset.id)}`);
        return renderAiStudio();
      }
      case 'ai-apply': {
        if (!confirm('إضافة نتيجة الذكاء الاصطناعي كصورة جديدة في معرض المنتج؟ الصورة الأصلية لن تُحذف.')) return;
        await api(`/ai/jobs/${encodeURIComponent(node.dataset.id)}/apply`, { method: 'POST', body: {} });
        toast('تمت إضافة الصورة الجديدة إلى المعرض');
        return renderAiStudio();
      }
      case 'ai-save-local': {
        if (!state.ai.preview) return toast('لا توجد معاينة محلية جاهزة', true);
        if (!confirm('حفظ نتيجة الأداة المحلية كصورة جديدة؟ الصورة الأصلية تبقى كما هي.')) return;
        await api('/ai/local-images', {
          method: 'POST',
          body: { product_id: state.ai.productId, data_url: state.ai.preview, color: null },
        });
        toast('تم حفظ الصورة المحلية في المعرض');
        return renderAiStudio();
      }
      case 'automation-refresh':
        return renderDistribution();
      case 'analytics-reset':
        state.analytics.from = '';
        state.analytics.to = '';
        state.analytics.days = 30;
        return renderAnalytics();
      case 'customer-create':
        return openCustomerCreate();
      case 'order-create':
        return openOrderCreate();
      case 'order-item-add': {
        const rows = document.querySelectorAll('#order-items [data-order-item]');
        const first = rows[0];
        if (!first) return;
        const clone = first.cloneNode(true);
        clone.querySelectorAll('input').forEach((input) => {
          input.value = input.name === 'quantity' ? '1' : '';
        });
        clone.querySelectorAll('select').forEach((select) => {
          select.selectedIndex = 0;
        });
        first.parentElement.appendChild(clone);
        return;
      }
      case 'order-item-remove': {
        const row = node.closest('[data-order-item]');
        const container = document.getElementById('order-items');
        if (!row || !container) return;
        if (container.querySelectorAll('[data-order-item]').length <= 1) {
          return toast('يجب أن يحتوي الطلب على صنف واحد على الأقل', true);
        }
        row.remove();
        return;
      }
      case 'variant-edit':
        return openVariantEdit(Number(node.dataset.product), Number(node.dataset.variant));
      case 'category-manage':
        return openCategoryManager();
      case 'category-rename': {
        const name = prompt('الاسم الجديد للفئة:', node.dataset.name || '');
        if (!name || !name.trim()) return;
        await api(`/categories/${encodeURIComponent(node.dataset.id)}`, {
          method: 'PATCH',
          body: { name: name.trim() },
        });
        toast('تم تحديث الفئة');
        return openCategoryManager();
      }
      case 'category-delete': {
        if (!confirm(`حذف فئة «${node.dataset.name}»؟ سيُرفض الحذف إذا كانت مرتبطة بمنتجات.`)) return;
        try {
          await api(`/categories/${encodeURIComponent(node.dataset.id)}`, { method: 'DELETE' });
          toast('تم حذف الفئة');
        } catch (error) {
          toast(apiErrorMessage(error), true);
        }
        return openCategoryManager();
      }
      case 'customer-reset':
        state.customers.q = '';
        return renderCustomers();
      case 'customer-delete': {
        if (!confirm(`حذف العميل «${node.dataset.name}» نهائيًا؟`)) return;
        await api(`/customers/${node.dataset.id}`, { method: 'DELETE' });
        $('#modal').classList.add('hidden');
        toast('تم حذف العميل');
        return renderCustomers();
      }
      case 'supplier-reset':
        state.suppliers.q = '';
        state.suppliers.status = 'all';
        return renderSuppliers();
      case 'supplier-delete': {
        if (!confirm(`حذف المورد «${node.dataset.name}» نهائيًا؟`)) return;
        await api(`/suppliers/${encodeURIComponent(node.dataset.id)}`, { method: 'DELETE' });
        $('#modal').classList.add('hidden');
        toast('تم حذف المورد');
        return renderSuppliers();
      }
      case 'supplier-product-unlink': {
        if (!confirm('فك ربط هذا المنتج بالمورد؟')) return;
        await api(
          `/suppliers/${encodeURIComponent(node.dataset.supplier)}/products/${encodeURIComponent(node.dataset.product)}`,
          { method: 'DELETE' },
        );
        toast('تم فك الربط');
        return openSupplier(node.dataset.supplier).then(renderSuppliers);
      }
      case 'supplier-pay': {
        const remaining = node.dataset.remaining;
        $('#modal-body').innerHTML = `
          <div class="form-heading"><span class="eyebrow">SUPPLIER PAYMENT</span><h2>تسجيل دفعة لمورد</h2><p class="muted small">${esc(node.dataset.name || '')} · المتبقي ${money(remaining)}</p></div>
          <form class="form-grid" data-form="supplier-payment" data-id="${esc(node.dataset.supplier)}" data-order="${esc(node.dataset.order)}">
            <label>المبلغ<input name="amount" inputmode="decimal" required placeholder="0.00" /></label>
            <label>الوسيلة<select name="payment_method"><option value="cash">نقدي</option><option value="bank_transfer">تحويل بنكي</option><option value="vodafone_cash">فودافون كاش</option><option value="other">أخرى</option></select></label>
            <label class="span-2">مرجع<input name="reference" maxlength="255" /></label>
            <div class="form-actions span-2"><button class="btn primary" type="submit">حفظ الدفعة</button></div>
          </form>`;
        $('#modal').classList.remove('hidden');
        return;
      }
      case 'settlement-create': {
        $('#modal-body').innerHTML = `
          <div class="form-heading"><span class="eyebrow">CASH SETTLEMENT</span><h2>تسوية نقدية</h2><p class="muted small">${esc(node.dataset.name || '')} · المستحق ${money(node.dataset.outstanding)}</p></div>
          <form class="form-grid" data-form="settlement-create" data-agent="${esc(node.dataset.agent)}">
            <label>المبلغ<input name="amount" inputmode="decimal" required placeholder="0.00" /></label>
            <label>الوسيلة<select name="method"><option value="cash">نقدي</option><option value="bank_transfer">تحويل بنكي</option><option value="wallet">محفظة إلكترونية</option></select></label>
            <label class="span-2">ملاحظة<input name="note" maxlength="1000" /></label>
            <div class="form-actions span-2"><button class="btn primary" type="submit">حفظ التسوية</button></div>
          </form>`;
        $('#modal').classList.remove('hidden');
        return;
      }
      case 'finance-intent-paid': {
        await api(`/payments/intents/${encodeURIComponent(node.dataset.ref)}/paid`, { method: 'POST', body: {} });
        toast('تم تأكيد الدفع');
        return renderFinance();
      }
      case 'product-reset':
        state.products.q = '';
        state.products.status = '';
        state.products.page = 1;
        return renderProducts();
      case 'product-delete': {
        if (!confirm(`حذف المنتج «${node.dataset.name}»؟ سيُرفض الحذف إذا كانت له سجلات طلبات أو موردين.`)) return;
        await api(`/products/${node.dataset.id}`, { method: 'DELETE' });
        $('#modal').classList.add('hidden');
        toast('تم حذف المنتج');
        return renderProducts();
      }
      case 'inventory-reset':
        state.inventory.q = '';
        state.inventory.low_stock = false;
        return renderInventory();
      case 'delivery-reset':
        state.deliveries.status = '';
        return renderDeliveries();
      case 'delivery-pickup':
        await api(`/deliveries/${modalDeliveryId()}/pickup`, { method: 'POST', body: {} });
        toast('تم تسجيل استلام الطلب من المندوب');
        return openDelivery(modalDeliveryId()).then(loadView);
      case 'delivery-done': {
        const amount = prompt('المبلغ المحصل (اتركه فارغًا لتحصيل كامل قيمة الطلب):');
        if (amount === null) return;
        const proof = prompt('رابط إثبات التسليم (اختياري):') || null;
        await api(`/deliveries/${modalDeliveryId()}/delivered`, {
          method: 'POST',
          body: { collected_amount: amount || null, proof_url: proof },
        });
        toast('تم تأكيد التسليم');
        return openDelivery(modalDeliveryId()).then(loadView);
      }
      case 'delivery-fail': {
        const reason = prompt('سبب تعذر التسليم:');
        if (!reason || reason.trim().length < 3) return;
        await api(`/deliveries/${modalDeliveryId()}/failed`, {
          method: 'POST',
          body: { reason: reason.trim() },
        });
        toast('تم تسجيل تعذر التسليم');
        return openDelivery(modalDeliveryId()).then(loadView);
      }
      case 'order-delivery-done': {
        const delivery = (await api(`/orders/${modalOrderId()}`)).deliveries;
        if (!delivery) return toast('لا يوجد توصيل مسند لهذا الطلب', true);
        const amount = prompt('المبلغ المحصل (اتركه فارغًا لتحصيل كامل قيمة الطلب):');
        if (amount === null) return;
        const proof = prompt('رابط إثبات التسليم (اختياري):') || null;
        await api(`/deliveries/${delivery.id}/delivered`, {
          method: 'POST',
          body: { collected_amount: amount || null, proof_url: proof },
        });
        toast('تم تأكيد التسليم');
        return openOrder(modalOrderId()).then(loadView);
      }
      case 'order-delivery-fail': {
        const delivery = (await api(`/orders/${modalOrderId()}`)).deliveries;
        if (!delivery) return toast('لا يوجد توصيل مسند لهذا الطلب', true);
        const reason = prompt('سبب تعذر التسليم:');
        if (!reason || reason.trim().length < 3) return;
        await api(`/deliveries/${delivery.id}/failed`, {
          method: 'POST',
          body: { reason: reason.trim() },
        });
        toast('تم تسجيل تعذر التسليم');
        return openOrder(modalOrderId()).then(loadView);
      }
      case 'user-reset':
        state.users.q = '';
        state.users.status = '';
        state.users.role = '';
        return renderUsers();
      case 'audit-page':
        state.audit.page = Number(node.dataset.page) || 1;
        return renderAuditLogs();
      case 'audit-reset':
        state.audit = { ...state.audit, page: 1, q: '', action: '', entity_type: '', from: '', to: '' };
        return renderAuditLogs();
      default:
        return baseHandleAction(action, node);
    }
  };

  const baseHandleForm = handleForm;
  handleForm = async function phase3HandleForm(form) {
    const kind = form.dataset.form;
    const data = Object.fromEntries(new FormData(form).entries());

    if (kind === 'whatsapp-search') {
      state.whatsapp.q = String(data.q || '').trim();
      state.whatsapp.threadId = null;
      state.whatsapp.customerCandidates = null;
      state.whatsapp.customerQuery = '';
      return renderWhatsapp();
    }

    if (kind === 'whatsapp-link-customer') {
      if (!state.whatsapp.threadId) return toast('اختر محادثة أولًا', true);
      await api(`/whatsapp/threads/${state.whatsapp.threadId}/customer`, {
        method: 'POST',
        body: { customer_id: Number(data.customer_id) },
      });
      toast('تم ربط العميل بعد مطابقة رقم الهاتف');
      return renderWhatsapp();
    }

    if (kind === 'whatsapp-send') {
      if (!state.whatsapp.threadId) return toast('اختر محادثة أولًا', true);
      await api(`/whatsapp/threads/${state.whatsapp.threadId}/messages`, {
        method: 'POST',
        body: {
          type: 'text',
          message: String(data.message || '').trim(),
          idempotency_key: String(data.idempotency_key),
        },
      });
      toast('أُضيفت الرسالة إلى الصندوق؛ حالة التسليم ستصل من مزود WhatsApp');
      return renderWhatsapp();
    }

    if (kind === 'whatsapp-template') {
      if (!state.whatsapp.threadId) return toast('اختر محادثة أولًا', true);
      let components;
      const rawComponents = String(data.components || '').trim();
      if (rawComponents) {
        try {
          components = JSON.parse(rawComponents);
        } catch {
          return toast('صيغة مكونات القالب ليست JSON صالحًا', true);
        }
      }
      const selectedTemplate = form.querySelector('[name="name"]').selectedOptions[0];
      await api(`/whatsapp/threads/${state.whatsapp.threadId}/messages`, {
        method: 'POST',
        body: {
          type: 'template',
          name: String(data.name),
          language: selectedTemplate.dataset.language,
          components,
          idempotency_key: String(data.idempotency_key),
        },
      });
      toast('أُضيف القالب المعتمد إلى صندوق الإرسال');
      return renderWhatsapp();
    }

    if (kind === 'whatsapp-order') {
      if (!state.whatsapp.threadId) return toast('اختر محادثة أولًا', true);
      const rows = [...form.querySelectorAll('[data-wa-order-item]')];
      const items = rows.map((row) => ({
        variant_id: Number(row.querySelector('[name="variant_id"]')?.value || 0),
        quantity: Number(row.querySelector('[name="quantity"]')?.value || 0),
      })).filter((item) => item.variant_id > 0 && item.quantity > 0);
      if (!items.length) return toast('أضف صنفًا واحدًا على الأقل', true);
      if (!form.querySelector('[name="cod_confirmed"]')?.checked) {
        return toast('يجب تأكيد العميل على الدفع عند الاستلام (COD)', true);
      }
      const order = await waApiCall(() => api(`/whatsapp/threads/${state.whatsapp.threadId}/orders`, {
        method: 'POST',
        body: {
          items,
          address: String(data.address || '').trim() || null,
          note: String(data.note || '').trim() || null,
          cod_confirmed: true,
          idempotency_key: String(data.idempotency_key),
        },
      }));
      toast(`تم إنشاء الطلب ${order.order_number || order.order_id}`);
      return renderWhatsapp();
    }

    if (kind === 'whatsapp-customer-create') {
      if (!state.whatsapp.threadId) return toast('اختر محادثة أولًا', true);
      await waApiCall(() => api(`/whatsapp/threads/${state.whatsapp.threadId}/customer/create`, {
        method: 'POST',
        body: { name: String(data.name || '').trim(), phone: String(data.phone || '').trim() },
      }));
      state.whatsapp.customerCandidates = null;
      state.whatsapp.customerQuery = '';
      toast('تم إنشاء العميل وربطه بالمحادثة');
      return renderWhatsapp();
    }

    if (kind === 'whatsapp-customer-search') {
      if (!state.whatsapp.threadId) return toast('اختر محادثة أولًا', true);
      const q = String(data.q || '').trim();
      if (!q) return toast('أدخل اسمًا أو رقم هاتف للبحث', true);
      const result = await waApiCall(() => api(
        `/whatsapp/threads/${state.whatsapp.threadId}/customer-candidates?q=${encodeURIComponent(q)}`,
      ));
      state.whatsapp.customerQuery = q;
      state.whatsapp.customerCandidates = result.items || [];
      return renderWhatsapp();
    }

    if (kind === 'whatsapp-note-create') {
      if (!state.whatsapp.threadId) return toast('اختر محادثة أولًا', true);
      await waApiCall(() => api(`/whatsapp/threads/${state.whatsapp.threadId}/notes`, {
        method: 'POST',
        body: { body: String(data.body || '').trim() },
      }));
      toast('أُضيفت الملاحظة الداخلية (لم تُرسل للعميل)');
      return renderWhatsapp();
    }

    if (kind === 'whatsapp-quick-create') {
      await waApiCall(() => api('/whatsapp/quick-replies', {
        method: 'POST',
        body: {
          title: String(data.title || '').trim(),
          category: String(data.category || '').trim() || 'general',
          body: String(data.body || '').trim(),
        },
      }));
      toast('تمت إضافة الرد السريع');
      return renderWhatsapp();
    }

    if (kind === 'whatsapp-attachment') {
      if (!state.whatsapp.threadId) return toast('اختر محادثة أولًا', true);
      const sizeBytes = Number(data.size_bytes);
      if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) return toast('أدخل حجمًا صحيحًا بالبايت', true);
      const result = await waApiCall(() => api(`/whatsapp/threads/${state.whatsapp.threadId}/attachments`, {
        method: 'POST',
        body: {
          mime_type: String(data.mime_type || '').trim(),
          size_bytes: sizeBytes,
          caption: String(data.caption || '').trim() || null,
        },
      }));
      toast(result?.note || 'تم فحص المرفق وفق سياسة الوسائط');
      return renderWhatsapp();
    }

    if (kind === 'whatsapp-template-local') {
      await waApiCall(() => api('/whatsapp/templates/local', {
        method: 'POST',
        body: {
          name: String(data.name || '').trim(),
          language: String(data.language || '').trim(),
          category: String(data.category || '').trim() || undefined,
          status: String(data.status || 'Approved'),
        },
      }));
      toast('تم حفظ القالب المحلي');
      return renderWhatsapp();
    }

    if (kind === 'whatsapp-template-test-send') {
      const templateOption = form.querySelector('[name="template"]')?.selectedOptions[0];
      const result = await waApiCall(() => api('/whatsapp/templates/test-send', {
        method: 'POST',
        body: {
          thread_id: Number(data.thread_id),
          name: String(data.template || ''),
          language: templateOption?.dataset.language || '',
        },
      }));
      toast(result?.queued ? 'أُضيف القالب إلى طابور الإرسال' : (result?.message || 'لم تتم إضافة الرسالة'));
      return renderWhatsapp();
    }

    if (kind === 'whatsapp-status-mappings') {
      const selects = [...form.querySelectorAll('select[data-wa-map-key]')];
      if (!selects.length) return toast('ربط الحالات غير متاح قبل تطبيق ترقية قاعدة البيانات', true);
      const mappings = selects.map((select) => ({
        status_key: select.dataset.waMapKey,
        template_id: select.value ? Number(select.value) : null,
      }));
      await waApiCall(() => api('/whatsapp/templates/status-mappings', {
        method: 'PUT',
        body: { mappings },
      }));
      toast('تم حفظ ربط حالات الطلب بالقوالب');
      return renderWhatsapp();
    }

    if (kind === 'whatsapp-automation-settings') {
      const payload = {
        welcome_enabled: Boolean(form.querySelector('[name="welcome_enabled"]')?.checked),
        welcome_message: String(data.welcome_message || '').trim() || null,
        out_of_hours_enabled: Boolean(form.querySelector('[name="out_of_hours_enabled"]')?.checked),
        out_of_hours_message: String(data.out_of_hours_message || '').trim() || null,
        timezone: String(data.timezone || '').trim() || 'Africa/Cairo',
        order_status_notifications_enabled: Boolean(form.querySelector('[name="order_status_notifications_enabled"]')?.checked),
        business_hours: Array.from({ length: 7 }, (_, day) => ({
          day,
          enabled: Boolean(form.querySelector(`[name="bh_enabled_${day}"]`)?.checked),
          open: String(data[`bh_open_${day}`] || '10:00'),
          close: String(data[`bh_close_${day}`] || '22:00'),
        })),
      };
      await waApiCall(() => api('/whatsapp/automation/settings', { method: 'PUT', body: payload }));
      toast('تم حفظ إعدادات الأتمتة');
      return renderWhatsapp();
    }

    if (kind === 'whatsapp-trigger-create' || kind === 'whatsapp-trigger-update') {
      const payload = whatsAppTriggerPayloadFromForm(form);
      if (!payload.keyword) return toast('أدخل الكلمة المفتاحية', true);
      if (payload.reply_type === 'text' && !payload.reply_text) {
        return toast('أدخل نص الرد أو اختر نوع الرد «قالب»', true);
      }
      if (payload.reply_type === 'template' && (!payload.template_name || !payload.template_language)) {
        return toast('أدخل اسم القالب ولغته', true);
      }
      if (kind === 'whatsapp-trigger-create') {
        await waApiCall(() => api('/whatsapp/automation/keyword-triggers', { method: 'POST', body: payload }));
        toast('تم إنشاء مشغّل الكلمة المفتاحية');
      } else {
        await waApiCall(() => api(`/whatsapp/automation/keyword-triggers/${form.dataset.id}`, {
          method: 'PATCH',
          body: payload,
        }));
        toast('تم تحديث مشغّل الكلمة المفتاحية');
      }
      return renderWhatsapp();
    }

    if (kind === 'analytics-filter') {
      const from = String(data.from || '');
      const to = String(data.to || '');
      if ((from && !to) || (!from && to)) return toast('حدد تاريخي البداية والنهاية معًا أو استخدم عدد الأيام', true);
      if (from && to && from > to) return toast('تاريخ البداية يجب أن يسبق النهاية', true);
      state.analytics.from = from;
      state.analytics.to = to;
      if (!from && !to) state.analytics.days = Number(data.days || 30);
      return renderAnalytics();
    }

    if (kind === 'order-filter') {
      state.orders.q = String(data.q || '').trim();
      state.orders.status = String(data.status || '');
      state.orders.payment_status = String(data.payment_status || '');
      state.orders.supplier_status = String(data.supplier_status || '');
      state.orders.page = 1;
      return renderOrders();
    }

    if (kind === 'product-filter') {
      state.products.q = String(data.q || '').trim();
      state.products.status = String(data.status || '');
      state.products.page = 1;
      return renderProducts();
    }

    if (kind === 'inventory-filter') {
      state.inventory.q = String(data.q || '').trim();
      state.inventory.low_stock = data.low_stock === 'on';
      return renderInventory();
    }

    if (kind === 'delivery-filter') {
      state.deliveries.status = String(data.status || '');
      return renderDeliveries();
    }

    if (kind === 'user-filter') {
      state.users.q = String(data.q || '').trim();
      state.users.status = String(data.status || '');
      state.users.role = String(data.role || '');
      return renderUsers();
    }

    if (kind === 'ai-select') {
      state.ai.productId = Number(data.product_id);
      state.ai.imageUrl = null;
      return renderAiStudio();
    }

    if (kind === 'order-create') {
      const formData = new FormData(form);
      const customerId = Number(data.customer_id || 0);
      const phone = String(data.phone || '').trim();
      if (!customerId && phone.length < 5) {
        return toast('اختر عميلًا موجودًا أو أدخل رقم هاتف صالح', true);
      }
      const variantIds = formData.getAll('variant_id').map(String);
      const quantities = formData.getAll('quantity').map(String);
      const prices = formData.getAll('unit_price').map(String);
      const items = variantIds
        .map((variantId, index) => ({
          variant_id: Number(variantId),
          quantity: Number(quantities[index] || 0),
          unit_price: String(prices[index] || '').trim() || null,
        }))
        .filter((item) => item.variant_id > 0 && item.quantity > 0);
      if (!items.length) return toast('أضف صنفًا واحدًا على الأقل بكمية صحيحة', true);

      const order = await api('/orders', {
        method: 'POST',
        body: {
          customer: customerId
            ? { id: customerId }
            : { phone, name: String(data.name || '').trim() || undefined },
          source: 'manual',
          payment_method: 'cod',
          shipping_fee: String(data.shipping_fee || '').trim() || null,
          discount: String(data.discount || '').trim() || null,
          address: String(data.address || '').trim() || null,
          note: String(data.note || '').trim() || null,
          idempotency_key: `manual-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
          items,
        },
      });
      $('#modal').classList.add('hidden');
      toast(`تم إنشاء الطلب ${order.order_number || order.id}`);
      await renderOrders();
      return openOrder(order.id);
    }

    if (kind === 'variant-update') {
      await api(`/products/${form.dataset.id}/variants/${form.dataset.variant}`, {
        method: 'PATCH',
        body: {
          color: String(data.color || '').trim(),
          size: String(data.size || '').trim(),
          buy_price: String(data.buy_price || '').trim() || null,
          sell_price: String(data.sell_price || '').trim() || null,
          is_active: data.is_active === 'on',
        },
      });
      toast('تم تحديث المتغير');
      await openProduct(Number(form.dataset.id));
      return renderProducts();
    }

    if (kind === 'category-create') {
      const name = String(data.name || '').trim();
      if (!name) return toast('اسم الفئة مطلوب', true);
      await api('/categories', { method: 'POST', body: { name } });
      toast('تمت إضافة الفئة');
      return openCategoryManager();
    }

    if (kind === 'customer-create') {
      await api('/customers', {
        method: 'POST',
        body: {
          name: String(data.name || '').trim(),
          phone: String(data.phone || '').trim(),
          source: String(data.source || 'manual').trim() || 'manual',
          address: String(data.address || '').trim() || null,
        },
      });
      $('#modal').classList.add('hidden');
      toast('تمت إضافة العميل');
      return renderCustomers();
    }

    if (kind === 'supplier-create') {
      await api('/suppliers', {
        method: 'POST',
        body: { name: String(data.name || '').trim() },
      });
      $('#modal').classList.add('hidden');
      toast('تمت إضافة المورد');
      return renderSuppliers();
    }

    if (kind === 'supplier-link-product') {
      await api(`/suppliers/${encodeURIComponent(form.dataset.id)}/products`, {
        method: 'POST',
        body: { product_id: Number(data.product_id) },
      });
      toast('تم ربط المنتج بالمورد');
      return openSupplier(form.dataset.id).then(renderSuppliers);
    }

    if (kind === 'supplier-payment') {
      const orderId = form.dataset.order
        ? Number(form.dataset.order)
        : data.supplier_order_id
          ? Number(data.supplier_order_id)
          : null;
      await api('/suppliers/payments', {
        method: 'POST',
        body: {
          supplier_id: String(form.dataset.id),
          supplier_order_id: orderId,
          amount: String(data.amount || '').trim(),
          payment_method: data.payment_method || 'cash',
          reference: String(data.reference || '').trim() || null,
        },
      });
      toast('تم تسجيل الدفعة');
      $('#modal').classList.add('hidden');
      return renderFinance();
    }

    if (kind === 'supplier-response') {
      await api(`/orders/${form.dataset.id}/supplier-response`, {
        method: 'POST',
        body: {
          response: data.response,
          confirmed_price: String(data.confirmed_price || '').trim() || null,
          confirmed_qty: data.confirmed_qty ? Number(data.confirmed_qty) : null,
          raw_reply: String(data.raw_reply || '').trim() || null,
        },
      });
      toast('تم تسجيل رد المورد');
      return openOrder(Number(form.dataset.id)).then(loadView);
    }

    if (kind === 'settlement-create') {
      await api('/settlements', {
        method: 'POST',
        body: {
          agent_id: String(form.dataset.agent),
          amount: String(data.amount || '').trim(),
          method: data.method || 'cash',
          note: String(data.note || '').trim() || null,
        },
      });
      toast('تم تسجيل التسوية النقدية');
      $('#modal').classList.add('hidden');
      return renderFinance();
    }

    if (kind === 'product-create') {
      await api('/products', {
        method: 'POST',
        body: {
          name: String(data.name || '').trim(),
          code: String(data.code || '').trim().toUpperCase() || null,
          size: String(data.size || '').trim(),
          buy_price: String(data.buy_price || '0'),
          sell_price: String(data.sell_price || '0'),
          promotional_price: data.promotional_price ? String(data.promotional_price) : null,
          quantity: Number(data.quantity || 0),
          category_id: data.category_id ? Number(data.category_id) : null,
          supplier_id: data.supplier_id ? String(data.supplier_id) : null,
          brand: String(data.brand || '').trim() || null,
          material: String(data.material || '').trim() || null,
          availability_mode: data.availability_mode || 'stock',
          status: data.status || 'draft',
          description: String(data.description || '').trim() || null,
        },
      });
      $('#modal').classList.add('hidden');
      toast('تمت إضافة المنتج');
      return renderProducts();
    }

    if (kind === 'product-update') {
      await api(`/products/${form.dataset.id}`, {
        method: 'PATCH',
        body: {
          name: String(data.name || '').trim(),
          code: String(data.code || '').trim().toUpperCase() || null,
          size: String(data.size || '').trim(),
          buy_price: String(data.buy_price || '0'),
          sell_price: String(data.sell_price || '0'),
          promotional_price: data.promotional_price ? String(data.promotional_price) : null,
          quantity: Number(data.quantity || 0),
          category_id: data.category_id ? Number(data.category_id) : null,
          supplier_id: data.supplier_id ? String(data.supplier_id) : null,
          brand: String(data.brand || '').trim() || null,
          material: String(data.material || '').trim() || null,
          availability_mode: data.availability_mode || 'stock',
          status: data.status || 'active',
          republish_interval_hours: data.republish_interval_hours
            ? Number(data.republish_interval_hours)
            : null,
          description: String(data.description || '').trim() || null,
        },
      });
      toast('تم تحديث المنتج');
      await openProduct(Number(form.dataset.id));
      return renderProducts();
    }

    if (kind === 'settings-whatsapp') {
      await api('/settings/whatsapp', {
        method: 'PUT',
        body: {
          group_name: String(data.group_name || '').trim() || null,
          retry_days: Number(data.retry_days || 7),
          auto_send_whatsapp_enabled: data.auto_send_whatsapp_enabled === 'on',
        },
      });
      toast('تم حفظ إعدادات واتساب');
      return renderSettings();
    }

    if (kind === 'setting-conversation') {
      await api(`/settings/conversation/${encodeURIComponent(form.dataset.key)}`, {
        method: 'PUT',
        body: { value: String(data.value || '').trim() },
      });
      toast('تم حفظ الإعداد');
      return renderSettings();
    }

    if (kind === 'setting-create') {
      const key = String(data.key || '').trim();
      if (!/^[a-zA-Z0-9_.-]{1,50}$/.test(key)) {
        return toast('المفتاح يجب أن يكون بالإنجليزية والأرقام فقط', true);
      }
      await api(`/settings/conversation/${encodeURIComponent(key)}`, {
        method: 'PUT',
        body: { value: String(data.value || '').trim() },
      });
      toast('تم حفظ الإعداد');
      return renderSettings();
    }

    if (kind === 'audit-filter') {
      state.audit.q = String(data.q || '').trim();
      state.audit.action = String(data.action || '').trim();
      state.audit.entity_type = String(data.entity_type || '').trim();
      state.audit.from = String(data.from || '');
      state.audit.to = String(data.to || '');
      state.audit.page = 1;
      return renderAuditLogs();
    }

    return baseHandleForm(form);
  };

  // ── Meta Embedded Signup ───────────────────────────────────────────────
  const FACEBOOK_MESSAGE_ORIGINS = new Set([
    'https://www.facebook.com',
    'https://web.facebook.com',
    'https://facebook.com',
  ]);

  function firstString(...values) {
    for (const value of values) {
      if (typeof value === 'string' && value.trim()) return value.trim();
    }
    return '';
  }

  function whatsappConnectionView(connection) {
    const result = state.whatsappConnection.result;
    if (result) {
      if (result.configuredMatch === 'matched') {
        return {
          label: 'تم التحقق',
          tone: 'ok',
          detail: 'تم التحقق من الحساب والرقم عبر Meta. الإرسال الحي ما زال معطلاً حتى تفعيله بشكل منفصل.',
        };
      }
      if (result.configuredMatch === 'mismatch') {
        return {
          label: 'تعارض في الإعداد',
          tone: 'bad',
          detail: 'تم التحقق عبر Meta، لكن المعرّفات لا تطابق WHATSAPP_META_WABA_ID أو WHATSAPP_META_PHONE_NUMBER_ID في الخادم.',
        };
      }
      return {
        label: 'تم التحقق — بانتظار الإعداد',
        tone: 'warn',
        detail: 'تم التحقق عبر Meta. أضف معرّفات WABA والهاتف إلى البيئة ثم أعد تشغيل الخادم.',
      };
    }
    if (!connection) {
      return {
        label: 'غير متاح',
        tone: 'warn',
        detail: 'تعذر قراءة حالة قناة واتساب. تحقق من الصلاحيات أو أعد المحاولة.',
      };
    }
    if (!connection.enabled) {
      return {
        label: 'غير مفعّل',
        tone: 'warn',
        detail: 'Embedded Signup معطّل. فعّل WHATSAPP_EMBEDDED_SIGNUP_ENABLED بعد مراجعة الإعدادات.',
      };
    }
    if (!connection.ready) {
      return {
        label: 'ناقص الإعداد',
        tone: 'bad',
        detail: 'هناك متغيرات مطلوبة غير موجودة. أكملها ثم أعد تشغيل الخادم.',
      };
    }
    if (!connection.wabaConfigured || !connection.phoneNumberConfigured) {
      return {
        label: 'جاهز للربط',
        tone: 'info',
        detail: 'يمكنك بدء الربط عبر Meta. بعد التحقق أضف معرّفات WABA والهاتف إلى البيئة.',
      };
    }
    return {
      label: 'مهيأ — بانتظار التحقق',
      tone: 'warn',
      detail: 'الإعدادات مكتملة. اضغط «ربط واتساب عبر Meta» للتحقق من الحساب والرقم.',
    };
  }

  function renderWhatsAppConnectionPanel(connection) {
    if (!can('whatsapp.read')) {
      return '<div class="wa-connection"><p class="muted small">لا تملك صلاحية عرض حالة واتساب.</p></div>';
    }

    const view = whatsappConnectionView(connection);
    const missing = Array.isArray(connection?.missing) ? connection.missing : [];
    const result = state.whatsappConnection.result;
    const resultHtml = result
      ? `<div class="notice wa-connection-result">
          <strong>نتيجة التحقق:</strong>
          <span>WABA: <code dir="ltr">${esc(result.wabaId)}</code></span>
          <span>الهاتف: <code dir="ltr">${esc(result.phoneNumberId)}</code></span>
          <span>${result.subscribed ? 'تم اشتراك التطبيق في webhooks.' : 'لم يتم اشتراك webhooks (اختياري).'}</span>
        </div>`
      : '';
    const missingHtml = missing.length
      ? `<div>
          <span class="muted small">متغيرات مطلوبة:</span>
          <ul class="wa-missing">${missing.map((key) => `<li dir="ltr">${esc(key)}</li>`).join('')}</ul>
        </div>`
      : '';
    const canConnect = can('whatsapp.manage') && connection?.enabled && connection?.ready;

    return `<div class="wa-connection">
      <div class="wa-connection-head">
        <div><span class="eyebrow">META EMBEDDED SIGNUP</span><h3>ربط واتساب الرسمي</h3></div>
        <span class="chip ${view.tone}">${esc(view.label)}</span>
      </div>
      <p class="muted small">${esc(view.detail)}</p>
      <div class="wa-connection-meta">
        <span class="chip ${connection?.metaEnabled ? 'ok' : 'warn'}">Webhook: ${connection?.metaEnabled ? 'مفعّل' : 'معطّل'}</span>
        <span class="chip ${connection?.webhookConfigured ? 'ok' : 'warn'}">توقيع Meta: ${connection?.webhookConfigured ? 'مهيأ' : 'ناقص'}</span>
        <span class="chip ${connection?.liveSendEnabled ? 'warn' : 'ok'}">الإرسال الحي: ${connection?.liveSendEnabled ? 'مفعّل' : 'معطّل'}</span>
      </div>
      ${missingHtml}
      ${resultHtml}
      <div class="wa-connection-actions">
        <button class="btn primary" type="button" data-action="whatsapp-connect" ${canConnect ? '' : 'disabled'}>ربط واتساب عبر Meta</button>
        <button class="btn ghost" type="button" data-action="whatsapp-connection-refresh">تحديث الحالة</button>
      </div>
      <p class="muted small">${can('whatsapp.manage') ? 'سيُفتح مسار Meta الرسمي للتحقق من الرقم. Meta هي التي ترسل رمز التحقق؛ لا يُطلب الرمز داخل BAGAZA.' : 'تحتاج صلاحية whatsapp.manage لبدء الربط.'}</p>
      <p class="muted small">الأسماء البديلة المقبولة: <span dir="ltr">META_APP_ID</span>، <span dir="ltr">META_EMBEDDED_SIGNUP_CONFIG_ID</span>، <span dir="ltr">META_APP_SECRET</span>، <span dir="ltr">META_WEBHOOK_VERIFY_TOKEN</span>.</p>
    </div>`;
  }

  async function loadWhatsAppConnection() {
    if (!can('whatsapp.read')) return null;
    try {
      const status = await api('/whatsapp/connection');
      state.whatsappConnection.status = status;
      return status;
    } catch {
      state.whatsappConnection.status = null;
      return null;
    }
  }

  function preloadFacebookSdk(status) {
    if (!status?.enabled || !status?.ready || !status.appId || !status.graphVersion) {
      return Promise.reject(new Error('Embedded Signup is not configured.'));
    }
    if (window.FB) return Promise.resolve(window.FB);
    if (state.whatsappConnection.sdkPromise) return state.whatsappConnection.sdkPromise;

    state.whatsappConnection.sdkPromise = new Promise((resolve, reject) => {
      window.fbAsyncInit = function fbAsyncInit() {
        try {
          window.FB.init({
            appId: status.appId,
            autoLogAppEvents: false,
            xfbml: false,
            cookie: false,
            version: status.graphVersion,
          });
          resolve(window.FB);
        } catch (error) {
          reject(error);
        }
      };

      const script = document.createElement('script');
      script.src = 'https://connect.facebook.net/en_US/sdk.js';
      script.async = true;
      script.defer = true;
      script.onerror = () => reject(new Error('تعذر تحميل Facebook SDK.'));
      document.head.appendChild(script);
    }).catch((error) => {
      state.whatsappConnection.sdkPromise = null;
      throw error;
    });

    return state.whatsappConnection.sdkPromise;
  }

  function resetWhatsAppSignup() {
    const pending = state.whatsappConnection.pending;
    if (pending?.timer) clearTimeout(pending.timer);
    state.whatsappConnection.pending = null;
  }

  function refreshSettingsAfterSignup() {
    if (state.view === 'settings') {
      renderSettings().catch(() => {});
    }
  }

  function maybeSubmitWhatsAppSignup() {
    const pending = state.whatsappConnection.pending;
    if (!pending || pending.submitted) return;
    if (!pending.code || !pending.wabaId || !pending.phoneNumberId) return;

    pending.submitted = true;
    if (pending.timer) clearTimeout(pending.timer);
    submitWhatsAppSignup(pending).catch(() => {
      resetWhatsAppSignup();
      refreshSettingsAfterSignup();
    });
  }

  async function submitWhatsAppSignup(pending) {
    try {
      const result = await api('/whatsapp/connection/exchange', {
        method: 'POST',
        body: {
          code: pending.code,
          waba_id: pending.wabaId,
          phone_number_id: pending.phoneNumberId,
        },
      });
      state.whatsappConnection.result = result;
      toast('تم التحقق من الربط مع Meta');
    } catch (error) {
      state.whatsappConnection.result = null;
      toast(apiErrorMessage(error, 'تعذر إكمال الربط مع Meta.'), true);
    } finally {
      resetWhatsAppSignup();
    }

    await loadWhatsAppConnection();
    if (state.view === 'settings') return renderSettings();
  }

  function installWhatsAppSignupListener() {
    window.addEventListener('message', (event) => {
      if (!FACEBOOK_MESSAGE_ORIGINS.has(event.origin)) return;

      let data;
      try {
        data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
      } catch {
        return;
      }
      if (!data || data.type !== 'WA_EMBEDDED_SIGNUP') return;

      const pending = state.whatsappConnection.pending;
      if (!pending) return;
      const payload = data.data && typeof data.data === 'object' ? data.data : {};

      if (data.event === 'FINISH' || data.event === 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING') {
        const wabaId = firstString(
          payload.waba_id,
          Array.isArray(payload.messaging_account_ids) ? payload.messaging_account_ids[0] : null,
          Array.isArray(payload.waba_ids) ? payload.waba_ids[0] : null,
        );
        const phoneNumberId = firstString(payload.phone_number_id);
        if (wabaId) pending.wabaId = wabaId;
        if (phoneNumberId) pending.phoneNumberId = phoneNumberId;
        maybeSubmitWhatsAppSignup();
        return;
      }

      if (data.event === 'CANCEL') {
        resetWhatsAppSignup();
        toast('أُلغي الربط قبل اكتماله.', true);
        refreshSettingsAfterSignup();
        return;
      }

      if (data.event === 'ERROR') {
        resetWhatsAppSignup();
        const code = payload.error_code ? ` (${String(payload.error_code).slice(0, 20)})` : '';
        toast(`أبلغت Meta عن خطأ أثناء الربط${code}.`, true);
        refreshSettingsAfterSignup();
      }
    });
  }

  async function startWhatsAppConnection() {
    const status = state.whatsappConnection.status;
    if (!can('whatsapp.manage')) return toast('تحتاج صلاحية whatsapp.manage لبدء الربط.', true);
    if (!status?.enabled || !status?.ready) return toast('إعدادات Embedded Signup غير مكتملة.', true);
    if (state.whatsappConnection.pending) return;

    if (!window.FB) {
      preloadFacebookSdk(status).catch(() => toast('تعذر تحميل Facebook SDK. تحقق من CSP والشبكة.', true));
      return toast('جارٍ تجهيز Meta… اضغط الزر مرة أخرى بعد لحظات.');
    }

    resetWhatsAppSignup();
    const pending = {
      code: null,
      wabaId: null,
      phoneNumberId: null,
      submitted: false,
      timer: setTimeout(() => {
        if (state.whatsappConnection.pending === pending && !pending.submitted) {
          resetWhatsAppSignup();
          toast('انتهت مهلة الربط. أعد المحاولة.', true);
          refreshSettingsAfterSignup();
        }
      }, 120_000),
    };
    state.whatsappConnection.pending = pending;

    const button = $('[data-action="whatsapp-connect"]');
    if (button) {
      button.disabled = true;
      button.textContent = 'جارٍ الربط…';
    }

    try {
      window.FB.login((response) => {
        if (state.whatsappConnection.pending !== pending) return;
        const code = response?.authResponse?.code;
        if (typeof code === 'string' && code) {
          pending.code = code;
          maybeSubmitWhatsAppSignup();
          return;
        }
        setTimeout(() => {
          if (state.whatsappConnection.pending === pending && !pending.submitted) {
            resetWhatsAppSignup();
            toast('لم يكتمل الربط: لم يصل كود التفويض من Meta. أعد المحاولة واضغط Finish.', true);
            refreshSettingsAfterSignup();
          }
        }, 1_500);
      }, {
        config_id: status.configId,
        response_type: 'code',
        override_default_response_type: true,
        extras: { setup: {} },
      });
    } catch {
      resetWhatsAppSignup();
      toast('تعذر فتح نافذة Meta. تحقق من إعدادات التطبيق.', true);
      refreshSettingsAfterSignup();
    }
  }

  async function refreshWhatsAppConnection() {
    await loadWhatsAppConnection();
    if (state.view === 'settings') return renderSettings();
  }

  const baseHandleActionWithConnection = handleAction;
  handleAction = async function whatsappConnectionHandleAction(action, node) {
    switch (action) {
      case 'whatsapp-connect':
        return startWhatsAppConnection();
      case 'whatsapp-connection-refresh':
        return refreshWhatsAppConnection();
      default:
        return baseHandleActionWithConnection(action, node);
    }
  };

  // ── Phase 4 workspaces: settings & audit ────────────────────────────────
  async function renderSettings() {
    if (!can('settings.read')) {
      $('#view').innerHTML = '<section class="panel empty">لا تملك صلاحية عرض إعدادات النظام.</section>';
      return;
    }

    const overview = await api('/settings/overview');
    state.settings.overview = overview;
    state.settings.conversation = overview.conversation || [];
    state.settings.whatsapp = overview.whatsapp || null;
    const whatsapp = state.settings.whatsapp || {};
    const audit = overview.audit || {};
    const connection = can('whatsapp.read') ? await loadWhatsAppConnection() : null;
    if (connection?.enabled && connection.ready && can('whatsapp.manage')) {
      preloadFacebookSdk(connection).catch(() => {});
    }

    const settingRows = state.settings.conversation
      .map(
        (setting) => `
        <tr>
          <td dir="ltr"><strong>${esc(setting.key)}</strong></td>
          <td>
            <form class="setting-row-form" data-form="setting-conversation" data-key="${esc(setting.key)}">
              <input name="value" value="${esc(setting.value)}" maxlength="100" required />
              <button class="btn small primary" type="submit">حفظ</button>
            </form>
          </td>
          <td class="muted small">${dateTime(setting.updated_at)}</td>
        </tr>`,
      )
      .join('');

    $('#view').innerHTML =`
      <section class="welcome-row">
        <div>
          <span class="eyebrow">SYSTEM SETTINGS · ${esc(state.user?.login || '')}</span>
          <h2>إعدادات النظام</h2>
          <p class="muted">إعدادات المحادثات وواتساب وقناة البث. القيم محفوظة في قاعدة البيانات.</p>
        </div>
        <div class="welcome-actions">
          <button class="btn ghost" data-view="audit">سجل التدقيق</button>
        </div>
      </section>

      <div class="section-grid">
        <section class="panel">
          <div class="panel-head">
            <div><span class="eyebrow">WHATSAPP CHANNEL</span><h3>قناة واتساب</h3></div>
            <span class="chip ${whatsapp.session_status === 'connected' ? 'ok' : 'warn'}">${esc(whatsapp.session_status || 'inactive')}</span>
          </div>
          <form class="form-grid" data-form="settings-whatsapp">
            <label class="span-2">اسم المجموعة الرئيسية
              <input name="group_name" maxlength="255" value="${esc(whatsapp.group_name || '')}" placeholder="Bagaza" />
            </label>
            <label>أيام إعادة المحاولة
              <input name="retry_days" type="number" min="0" max="365" value="${esc(whatsapp.retry_days ?? 7)}" />
            </label>
            <label class="inline-check span-2">
              <input name="auto_send_whatsapp_enabled" type="checkbox" ${whatsapp.auto_send_whatsapp_enabled ? 'checked' : ''} />
              تفعيل الإرسال التلقائي عبر واتساب
            </label>
            <div class="form-actions span-2">
              <button class="btn primary" type="submit" ${can('settings.manage') ? '' : 'disabled'}>حفظ إعدادات القناة</button>
            </div>
          </form>
        </section>

        <section class="panel">
          <div class="panel-head">
            <div><span class="eyebrow">AUDIT TRAIL</span><h3>حالة سجل التدقيق</h3></div>
          </div>
          <div class="mini-stats">
            <div><span>إجمالي السجلات</span><strong>${esc(audit.total ?? 0)}</strong></div>
            <div><span>آخر حدث</span><strong>${esc(audit.last_action || '—')}</strong></div>
            <div><span>آخر وقت</span><strong>${dateTime(audit.last_at)}</strong></div>
          </div>
          <p class="muted small">يُسجَّل كل تغيير حساس مع المنفذ والوقت والتفاصيل. السجل للعرض فقط ولا يمكن تعديله من الواجهة.</p>
          <button class="btn" data-view="audit">فتح سجل التدقيق ←</button>
        </section>
      </div>

      <section class="panel">
        ${renderWhatsAppConnectionPanel(connection)}
      </section>

      <section class="panel">
        <div class="panel-head">
          <div><span class="eyebrow">CONVERSATION BOT</span><h3>إعدادات المحادثات</h3></div>
          <span class="subtle-count">${state.settings.conversation.length} إعداد</span>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>المفتاح</th><th>القيمة</th><th>آخر تحديث</th></tr></thead>
            <tbody>${settingRows || '<tr><td colspan="3" class="empty">لا توجد إعدادات محادثات بعد</td></tr>'}</tbody>
          </table>
        </div>
        <form class="filters" data-form="setting-create">
          <input name="key" placeholder="مفتاح جديد (مثال: welcome_message)" maxlength="50" required />
          <input name="value" placeholder="القيمة" maxlength="100" required />
          <button class="btn primary" type="submit" ${can('settings.manage') ? '' : 'disabled'}>إضافة / تحديث</button>
        </form>
      </section>
    `;
  }

  async function renderAuditLogs() {
    if (!can('settings.read')) {
      $('#view').innerHTML = '<section class="panel empty">لا تملك صلاحية عرض سجل التدقيق.</section>';
      return;
    }

    const query = new URLSearchParams({
      page: String(state.audit.page),
      limit: String(state.audit.limit),
      sortDir: 'desc',
    });
    if (state.audit.q) query.set('q', state.audit.q);
    if (state.audit.action) query.set('action', state.audit.action);
    if (state.audit.entity_type) query.set('entity_type', state.audit.entity_type);
    if (state.audit.from) query.set('from', state.audit.from);
    if (state.audit.to) query.set('to', `${state.audit.to}T23:59:59.999`);

    const result = await api(`/settings/audit-logs?${query.toString()}`);
    const items = result.items || [];
    state.audit.total = result.total || 0;
    const pages = Math.max(1, Math.ceil(state.audit.total / state.audit.limit));

    const rows = items
      .map((entry) => {
        const details = entry.details == null ? '' : JSON.stringify(entry.details, null, 2);
        return `
          <tr>
            <td class="muted small" dir="ltr">${dateTime(entry.created_at)}</td>
            <td><strong dir="ltr">${esc(entry.action)}</strong><small class="table-sub" dir="ltr">${esc(entry.entity_type || '')}${entry.entity_id ? ` #${esc(entry.entity_id)}` : ''}</small></td>
            <td><span class="chip">${esc(entry.actor_role || '—')}</span><small class="table-sub" dir="ltr">${esc(entry.actor_id || '')}</small></td>
            <td>${details ? `<details class="audit-details"><summary>عرض</summary><pre class="json-box" dir="ltr">${esc(details)}</pre></details>` : '<span class="muted small">—</span>'}</td>
          </tr>`;
      })
      .join('');

    $('#view').innerHTML =`
      <section class="welcome-row">
        <div>
          <span class="eyebrow">AUDIT TRAIL · IMMUTABLE VIEW</span>
          <h2>سجل التدقيق</h2>
          <p class="muted">كل عملية حساسة: من نفّذها، على أي كيان، ومتى. السجل للقراءة فقط.</p>
        </div>
        <div class="welcome-actions"><span class="chip">${esc(state.audit.total)} سجل</span></div>
      </section>

      <section class="panel">
        <form class="filters" data-form="audit-filter">
          <input name="q" placeholder="بحث عام" value="${esc(state.audit.q)}" />
          <input name="action" placeholder="نوع العملية" value="${esc(state.audit.action)}" />
          <input name="entity_type" placeholder="نوع الكيان" value="${esc(state.audit.entity_type)}" />
          <label class="inline-date">من <input name="from" type="date" value="${esc(state.audit.from)}" /></label>
          <label class="inline-date">إلى <input name="to" type="date" value="${esc(state.audit.to)}" /></label>
          <button class="btn primary" type="submit">تصفية</button>
          <button class="btn ghost" type="button" data-action="audit-reset">مسح</button>
        </form>

        <div class="table-wrap">
          <table>
            <thead><tr><th>الوقت</th><th>العملية / الكيان</th><th>المنفذ</th><th>التفاصيل</th></tr></thead>
            <tbody>${rows || '<tr><td colspan="4" class="empty">لا توجد سجلات مطابقة</td></tr>'}</tbody>
          </table>
        </div>

        <div class="pager">
          <button class="btn small" data-action="audit-page" data-page="${state.audit.page - 1}" ${state.audit.page <= 1 ? 'disabled' : ''}>السابق</button>
          <span class="muted small">صفحة ${state.audit.page} من ${pages}</span>
          <button class="btn small" data-action="audit-page" data-page="${state.audit.page + 1}" ${state.audit.page >= pages ? 'disabled' : ''}>التالي</button>
        </div>
      </section>
    `;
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
    if (actionNode.tagName === 'A') event.preventDefault();

    try {
      await handleAction(actionNode.dataset.action, actionNode);
    } catch (error) {
      toast(apiErrorMessage(error), true);
    }
  });

  document.addEventListener('change', async (event) => {
    const attachmentInput = event.target.closest('input[data-wa-attachment-file]');
    if (attachmentInput?.files?.[0]) {
      const form = attachmentInput.closest('form');
      const file = attachmentInput.files[0];
      const mimeField = form?.querySelector('[name="mime_type"]');
      const sizeField = form?.querySelector('[name="size_bytes"]');
      if (mimeField) mimeField.value = file.type || '';
      if (sizeField) sizeField.value = String(file.size || '');
      return;
    }
    const input = event.target.closest('input[data-action="product-upload"]');
    if (!input || !input.files?.[0]) return;

    try {
      const form = new FormData();
      form.append('file', input.files[0]);
      await api(`/products/${input.dataset.id}/images/upload`, { method: 'POST', body: form });
      toast('تم رفع الصورة');
      await renderProducts();
    } catch (error) {
      toast(apiErrorMessage(error), true);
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
      toast(apiErrorMessage(error), true);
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
  installWhatsAppSignupListener();
  installViewGuard();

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
