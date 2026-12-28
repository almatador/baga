(() => {
  'use strict';

  const TOKEN_PATTERN = /^[a-f0-9]{32}$/;
  let token = '';
  try {
    token = decodeURIComponent(window.location.hash.replace(/^#/, '')).trim();
  } catch {
    token = '';
  }

  const $ = (selector) => document.querySelector(selector);
  const loading = $('#loading');
  const errorPanel = $('#error');
  const content = $('#content');
  const done = $('#done');
  const form = $('#response-form');
  const formError = $('#form-error');
  const submitButton = form.querySelector('button[type="submit"]');

  const ERROR_MESSAGES = {
    SUPPLIER_CONFIRMATION_ANSWERED: 'تم تسجيل رد على هذا الطلب بالفعل، ولا يمكن الرد مرة أخرى.',
    SUPPLIER_CONFIRMATION_EXPIRED: 'انتهت صلاحية رابط التأكيد. اطلب من الفريق إرسال رابط جديد.',
    SUPPLIER_CONFIRMATION_CLOSED: 'هذا الطلب لم يعد يقبل تأكيد المورد.',
    NOT_FOUND: 'الرابط غير صالح أو تم حذفه.',
    VALIDATION_ERROR: 'راجع البيانات المدخلة وحاول مرة أخرى.',
  };

  async function post(path, body) {
    const response = await fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      credentials: 'same-origin',
    });

    let payload = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }

    if (!response.ok) {
      const error = new Error(
        (payload && payload.error && payload.error.message) || 'تعذّر إكمال الطلب.',
      );
      error.code = payload && payload.error && payload.error.code;
      throw error;
    }

    return payload && payload.data !== undefined ? payload.data : payload;
  }

  function showError(message) {
    loading.hidden = true;
    content.hidden = true;
    errorPanel.hidden = false;
    $('#error-message').textContent = message;
  }

  function renderOrder(order) {
    $('#order-ref').textContent = order.orderNumber || 'طلب توريد';
    $('#supplier-name').textContent = order.supplierName || '';

    const list = $('#items');
    list.replaceChildren();
    (order.items || []).forEach((item) => {
      const row = document.createElement('div');
      row.className = 'item';

      const title = document.createElement('strong');
      const name = item.productName || 'منتج';
      const code = item.productCode ? ` (${item.productCode})` : '';
      title.textContent = `${name}${code}`;

      const variant = document.createElement('span');
      variant.textContent = [item.color, item.size].filter(Boolean).join(' · ') || 'بدون تفاصيل لون/مقاس';

      const quantity = document.createElement('span');
      quantity.className = 'qty';
      quantity.textContent = `الكمية المطلوبة: ${item.quantity}`;

      row.append(title, variant, quantity);
      list.append(row);
    });

    loading.hidden = true;
    content.hidden = false;
  }

  async function load() {
    if (!TOKEN_PATTERN.test(token)) {
      showError('رابط التأكيد غير صالح. تأكد من نسخ الرابط كاملًا.');
      return;
    }

    try {
      const order = await post('/supplier-confirm/api/lookup', { token });
      renderOrder(order);
    } catch (error) {
      showError(ERROR_MESSAGES[error.code] || error.message || 'تعذّر تحميل الطلب.');
    }
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    formError.hidden = true;

    const data = new FormData(form);
    const response = String(data.get('response') || '');
    const price = String(data.get('confirmed_price') || '').trim();
    const quantity = String(data.get('confirmed_qty') || '').trim();
    const note = String(data.get('raw_reply') || '').trim();

    if (!response) {
      formError.textContent = 'اختر حالة التوفر أولًا.';
      formError.hidden = false;
      return;
    }

    submitButton.disabled = true;
    submitButton.textContent = 'جارٍ الإرسال…';

    try {
      const result = await post('/supplier-confirm/api/respond', {
        token,
        response,
        confirmed_price: price || null,
        confirmed_qty: quantity ? Number(quantity) : null,
        raw_reply: note || null,
      });

      content.hidden = true;
      done.hidden = false;
      $('#done-ref').textContent = result.orderNumber ? `الطلب: ${result.orderNumber}` : '';
    } catch (error) {
      formError.textContent = ERROR_MESSAGES[error.code] || error.message || 'تعذّر إرسال الرد.';
      formError.hidden = false;
      submitButton.disabled = false;
      submitButton.textContent = 'إرسال الرد';
    }
  });

  load();
})();
