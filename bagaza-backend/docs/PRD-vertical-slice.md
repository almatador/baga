# BAGAZA — PRD: Vertical Slice #1

> الهدف: إثبات **دورة تجارة كاملة واحدة** من النشر حتى التحصيل، قبل بناء أي شاشة إضافية.
> النطاق الزمني المقترح: 4–6 أسابيع بعد إتمام المرحلة 0 (تنظيف/تأمين) من `GAP-ANALYSIS.md`.
> مرجع تاريخي: كان يصف نطاقًا سابقًا (COD + مسبق). تم تجاوزه بقرار النطاق الرسمي 2026-12-11: WhatsApp فقط، COD فقط، ولا عمولات. راجع `docs/completion/MASTER_PLAN.md` للمعيار الحالي.

---

## 1. النطاق

### داخل النطاق
1. منتج واحد بـ **variant** واحد أو أكثر (لون + كمية + سعر).
2. رفع صورة أصلية (بدون تعديل AI) وتخزينها في Object Storage.
3. نشر المنتج في **جروب واتساب واحد** عبر worker مجدول.
4. استقبال رسالة عميل واردة (من الجروب أو الخاص) وتحويلها إلى **Draft Order**.
5. إرسال طلب تأكيد للمورد + تسجيل رده.
6. اعتماد الأدمن + حجز المخزون.
7. إسناد الطلب لموصل + تنفيذ التسليم + تسجيل التحصيل.
8. تسوية الموصل + ظهور الأرقام في Dashboard بسيط.

### خارج النطاق (صراحةً، لتجنّب الانفجار)
- AI Studio وتعديل الصور.
- فهم المحادثات بـ LLM (يُستبدل بـ Rule-based v0 — انظر §6).
- الحملات متعددة الجروبات، تدوير النصوص، الإعادة التلقائية للمنتج.
- المرتجعات، الكوبونات، البرامج الولاء.
- التقارير المتقدمة وقواعد الأتمتة.
- لوحة أدمن كاملة (19 شاشة) — 4 شاشات فقط هنا.
- الرسائل الصوتية.

---

## 2. المستخدمون والصلاحيات (في الـ Slice)

| الدور | ما يستطيع | ما يُمنع |
|---|---|---|
| `admin` | كل شيء | — |
| `delivery_agent` | `GET /agent/orders`, `POST /agent/orders/:id/*` | أي endpoint إداري، تعديل أسعار، رؤية عملاء آخرين |
| `supplier` | **بدون حساب** — يتفاعل عبر WhatsApp فقط، والرد يُسجَّل بواسطة النظام/الأدمن | — |
| `customer` | WhatsApp فقط | — |

**إضافات على `permissions.ts`:**
```
orders.approve        → اعتماد الطلب بعد المورد
orders.override_price → تعديل سعر بعد الاعتماد (منفصل، يُسجل)
deliveries.read       → للموصل: طلباته فقط (فلترة على السيرفر)
deliveries.update     → تسجيل تسليم/فشل/تحصيل
settlements.manage    → تسوية تحصيل الموصل
```

> قاعدة إلزامية: فلترة "طلبات الموصل" تتم **على السيرفر** بـ `agent_id = request.auth.userId`، وليس بإخفاء أزرار.

---

## 3. الرحلة الكاملة (Happy Path)

```
[1] الأدمن يسجل منتج + variant + صورة
         │
[2] POST /products/:id/publish  ──► distribution_jobs (1 صف لكل جروب)
         │
[3] Worker يلتقط job (lease) ──► Baileys يبعت صورة + كابشن
         │
[4] عميلة تكتب في الجروب: "عايزة دي أسود"
         │
[5] Webhook يستقبل الرسالة ──► dedupe بـ wa_message_id ──► intake
         │
[6] Intake v0: يطابق آخر منشور في الجروب + regex للون/الكمية
         │
[7] Draft Order (status=new) + order_items + snapshot سعر
         │
[8] النظام يطلب من العميلة رقمها/عنوانها (لو ناقص) ──► needs_info
         │
[9] إرسال طلب تأكيد للمورد ──► awaiting_supplier
         │
[10] المورد يرد "متاح" ──► supplier_confirmations ──► awaiting_admin
         │
[11] الأدمن يعتمد ──► حجز مخزون (conditional update) ──► confirmed
         │
[12] تجهيز ──► ready ──► إسناد لموصل ──► out_for_delivery
         │
[13] الموصل: delivered + collected_amount ──► delivered / cod_pending
         │
[14] تسوية يومية: الموصل سلّم الشركة المبلغ ──► ledger + settlements
         │
[15] Dashboard: مبيعات اليوم، طلبات معلقة، مستحقات الموصلين
```

---

## 4. حالات الطلب (4 أبعاد مستقلة)

> ❌ لا تجمعها في enum واحد. الأبعاد مستقلة بطبيعتها (طلب مسلَّم قد يكون غير محصّل).

### 4.1 `orders.status` — دورة الحياة
| الحالة | معنى | من ينقلها |
|---|---|---|
| `draft` | استُخرج جزئيًا، غير مؤكد | النظام |
| `needs_info` | ناقص بيانات عميل | النظام / الأدمن |
| `awaiting_supplier` | ينتظر رد المورد | النظام |
| `awaiting_admin` | المورد رد، ينتظر قرار | النظام |
| `confirmed` | معتمد + مخزون محجوز | الأدمن |
| `preparing` | قيد التجهيز | الأدمن |
| `ready` | جاهز للتسليم | الأدمن |
| `out_for_delivery` | مع الموصل | الموصل |
| `delivered` | تم التسليم | الموصل |
| `cancelled` | ملغي (سبب إلزامي) | الأدمن |
| `returned` | مرتجع | الأدمن |

**الانتقالات المسموحة:**
```
draft            → needs_info, awaiting_supplier, cancelled
needs_info       → awaiting_supplier, cancelled
awaiting_supplier→ awaiting_admin, cancelled
awaiting_admin   → confirmed, cancelled
confirmed        → preparing, cancelled
preparing        → ready, cancelled
ready            → out_for_delivery, cancelled
out_for_delivery → delivered, cancelled
delivered        → returned
cancelled/returned → (نهائي)
```
أي انتقال غير موجود = `409 CONFLICT`.

### 4.2 `orders.payment_status`
`unpaid` → `cod_pending` (عند الشحن) → `paid` (عند التحصيل) | `refunded`
الدفع المسبق: `unpaid` → `paid` عند تأكيد التحويل، قبل `confirmed`.

### 4.3 `orders.supplier_status`
`not_required` (المنتج من مخزوننا) | `pending` | `available` | `available_low_qty` | `unavailable` | `price_changed` | `timeout`

### 4.4 `deliveries.status`
`assigned` → `picked_up` → `out_for_delivery` → `delivered` | `failed` | `rescheduled`

**قواعد إلزامية:**
- `awaiting_supplier` + `supplier_status=price_changed` ← **ممنوع** تغيير سعر الطلب تلقائيًا. يُنشأ إشعار للأدمن + طلب موافقة العميلة.
- `delivered` تُنشئ `stock_movement` نهائي (إن لم يكن تم عند `confirmed`).
- `cancelled` بعد `confirmed` تُرجع المخزون + تُسجّل `ledger` عكسي.
- ممنوع `delivered` لطلب `cancelled`.

---

## 5. الشاشات (4 فقط)

### S1 — شاشة النشر (Products minimal)
- حقول المنتج + variant + رفع صورة (preview).
- زر **"انشر الآن"** ← يختار الجروبات النشطة ويُنشئ jobs.
- عرض: آخر نشر، حالته، سبب الفشل.

### S2 — مركز العمليات (Operations Center) — أهم شاشة
قوائم قابلة للفلترة، كل صف = إجراء واحد:
| القائمة | الإجراء |
|---|---|
| طلبات تنتظر المورد | إعادة إرسال / تصعيد / إلغاء |
| طلبات تنتظر الأدمن | اعتماد / رفض / تعديل سعر (بصلاحية) |
| طلبات تحتاج بيانات | فتح محادثة |
| نشر فشل | إعادة محاولة |
| تسليمات متأخرة | تنبيه الموصل |
| مبالغ غير مسوّاة | فتح تسوية |
- عدّاد أعلى كل قائمة + SLA (أقدم عنصر منذ متى).

### S3 — تفاصيل الطلب
Timeline (من `order_status_history`) + العميل + الأصناف + المورد + الدفع + التوصيل + المحادثة المرتبطة + أزرار الإجراءات المسموحة فقط حسب الحالة والصلاحية.

### S4 — بوابة الموصل (PWA موبايل أولًا)
- طلباتي (مسندة فقط).
- تفاصيل: اسم، هاتف، عنوان، المبلغ المطلوب، ملاحظات.
- أزرار: بدء التوصيل / تم التسليم (+ المبلغ المحصّل) / فشل (+ السبب).
- زر اتصال + فتح خرائط.
- ملخص اليوم: عدد / محصّل / مستحق للشركة.

---

## 6. Intake v0 — بدون AI

**القاعدة الأساسية: لا LLM في الـ Slice.** الهدف إثبات خط الأنابيب، لا الذكاء.

آلية مطابقة حتمية:
```
1. حدد الجروب من jid الرسالة → آخر product نشر فيه خلال 7 أيام
2. استخرج اللون من قائمة ألوان الـ variant (تطابق تقريبي: أسود/اسود/black)
3. استخرج الكمية (واحدة/1/اتنين/٢ ...)
4. كلمات النية: عايزة | عايز | أحجز | ابعتلي | السعر | متاح
5. ثقة = (منتج موجود؟) + (نية؟) + (لون مطابق؟)
     ≥ 2 → draft order
     < 2 → needs_info + سؤال توضيحي
```
- **الرسالة لا تُعامَل كطلب جديد لو فيه draft مفتوح لنفس الرقم خلال 30 دقيقة** (تُحدَّث).
- في الخاص: نفس المنطق بدون سياق جروب.

**الترقية لاحقًا:** نفس الواجهة، لكن الـ extractor يتحول لـ structured output من LLM مع `confidence` وحد أدنى (مثلًا 0.75) وإلا سؤال. **السعر والتوافر لا يكتبهما النموذج أبدًا** — يُبنى الرد من template يستعلم الداتابيز.

---

## 7. الـ API المطلوب (إضافات على الموجود)

### المنتجات والنشر
| Method | Path | ملاحظات |
|---|---|---|
| POST | `/products` | + `variants[]` في نفس الطلب (transaction) |
| PATCH | `/products/:id` | — |
| POST | `/products/:id/publish` | body: `{ group_ids[], run_at? }` → distribution_jobs |
| GET | `/distribution/jobs` | موجود — يضاف `status`, `product_id` filters |

### استقبال الواتساب
| Method | Path | ملاحظات |
|---|---|---|
| POST | `/webhooks/whatsapp` | **بدون JWT**، لكن بتوقيع/secret + `UNIQUE(wa_message_id)` |
| GET | `/conversations/messages` | موجود |
| POST | `/conversations/:id/reply` | رد يدوي من الإنبوكس |

### الطلبات
| Method | Path | ملاحظات |
|---|---|---|
| POST | `/orders` | يدوي (مصدر `manual`) — بأصناف متعددة |
| GET | `/orders` | filters: `status`, `supplier_status`, `agent_id`, date |
| GET | `/orders/:id` | timeline + items + deliveries |
| POST | `/orders/:id/items` | إضافة/تعديل صنف قبل `confirmed` فقط |
| POST | `/orders/:id/supplier-request` | ينشئ supplier_confirmation + يبعت واتساب |
| POST | `/orders/:id/supplier-response` | `{ response, confirmed_price?, note? }` (من الأدمن أو webhook) |
| POST | `/orders/:id/approve` | **حجز مخزون + ledger + history** |
| POST | `/orders/:id/cancel` | سبب إلزامي + إرجاع مخزون |
| POST | `/orders/:id/assign` | `{ agent_id }` |
| PATCH | `/orders/:id/status` | موجود — يعاد ربطه بالحالات الجديدة |

### الموصل
| Method | Path | ملاحظات |
|---|---|---|
| GET | `/agent/orders` | مسندة للموصل الحالي فقط |
| POST | `/agent/orders/:id/picked-up` | |
| POST | `/agent/orders/:id/delivered` | `{ collected_amount, proof_note?, otp? }` |
| POST | `/agent/orders/:id/failed` | `{ reason }` |

### المالية
| Method | Path | ملاحظات |
|---|---|---|
| POST | `/settlements` | `{ agent_id, amount, method, note }` |
| GET | `/settlements` | — |
| GET | `/dashboard/summary` | مبيعات اليوم، طلبات معلقة، مستحقات، مخزون منخفض |

---

## 8. تغييرات الداتابيز (مخطط)

> كل الجداول snake_case زي الموجود. المبالغ `DECIMAL(10,2)` كما هو متبع — **ممنوع `Number()`** في أي حساب.

```prisma
model product_variants {
  id           Int      @id @default(autoincrement())
  product_id   Int
  sku          String   @unique @db.VarChar(64)
  color        String   @db.VarChar(50)
  size         String?  @db.VarChar(50)
  stock_qty    Int      @default(0)
  reserved_qty Int      @default(0)
  supplier_qty Int?     @default(0)
  buy_price    Decimal? @db.Decimal(10, 2)   // override
  sell_price   Decimal? @db.Decimal(10, 2)   // override
  is_active    Boolean  @default(true)
  products     products @relation(fields: [product_id], references: [id])
  order_items  order_items[]
  @@unique([product_id, color, size])
}

model orders {                       // إعادة بناء
  id                 Int      @id @default(autoincrement())
  order_number       String   @unique @db.VarChar(20)   // BGZ-000123
  customer_id        Int
  source             orders_source          // group | dm | manual
  group_id           Int?                   // whatsapp_groups.id
  status             orders_status @default(draft)
  payment_status     orders_payment_status @default(unpaid)
  payment_method     orders_payment_method @default(cod)
  supplier_status    orders_supplier_status @default(not_required)
  subtotal           Decimal  @db.Decimal(10, 2)
  shipping_fee       Decimal  @db.Decimal(10, 2) @default(0)
  discount           Decimal  @db.Decimal(10, 2) @default(0)
  total              Decimal  @db.Decimal(10, 2)
  cost_total         Decimal  @db.Decimal(10, 2) @default(0)  // snapshot
  address_snapshot   Json?
  approved_by        BigInt?
  approved_at        DateTime?
  legacy_reservation_id Int? @unique
  created_at         DateTime @default(now())
  updated_at         DateTime @updatedAt
}

model order_items {
  id                Int      @id @default(autoincrement())
  order_id          Int
  variant_id        Int
  quantity          Int
  unit_price        Decimal  @db.Decimal(10, 2)  // snapshot وقت البيع
  unit_cost         Decimal  @db.Decimal(10, 2)  // snapshot وقت البيع
  discount          Decimal  @db.Decimal(10, 2) @default(0)
  @@index([order_id])
}

model order_status_history {
  id         BigInt   @id @default(autoincrement())
  order_id   Int
  field      String   @db.VarChar(30)   // status | payment_status | supplier_status
  from_value String?  @db.VarChar(40)
  to_value   String   @db.VarChar(40)
  actor_type String   @db.VarChar(20)   // admin | system | agent | supplier
  actor_id   BigInt?
  reason     String?  @db.Text
  created_at DateTime @default(now())
  @@index([order_id, created_at])
}

model supplier_confirmations {
  id              Int      @id @default(autoincrement())
  order_id        Int
  supplier_id     BigInt
  channel         String   @db.VarChar(20)   // whatsapp | manual
  requested_at    DateTime @default(now())
  responded_at    DateTime?
  response        String?  @db.VarChar(30)   // available | unavailable | price_changed | low_qty
  confirmed_price Decimal? @db.Decimal(10, 2)
  confirmed_qty   Int?
  raw_reply       String?  @db.Text
  token           String   @unique @db.VarChar(64)  // للمطابقة لو الرد من رقم المورد
  @@index([order_id])
}

model stock_movements {
  id           BigInt   @id @default(autoincrement())
  variant_id   Int
  movement     String   @db.VarChar(30)  // purchase | sale | reserve | release | return | damage | adjust
  quantity     Int                        // موجب أو سالب
  qty_before   Int
  qty_after    Int
  ref_type     String?  @db.VarChar(30)
  ref_id       BigInt?
  actor_type   String   @db.VarChar(20)
  actor_id     BigInt?
  note         String?  @db.Text
  created_at   DateTime @default(now())
  @@index([variant_id, created_at])
}

model delivery_agents {
  user_id        BigInt   @id
  phone          String   @db.VarChar(20)
  zone           String?  @db.VarChar(100)
  is_active      Boolean  @default(true)
  daily_capacity Int      @default(10)
}

model deliveries {
  id               Int      @id @default(autoincrement())
  order_id         Int      @unique
  agent_id         BigInt
  status           deliveries_status @default(assigned)
  assigned_at      DateTime @default(now())
  delivered_at     DateTime?
  collected_amount Decimal? @db.Decimal(10, 2)
  failure_reason   String?  @db.VarChar(255)
  proof_url        String?  @db.VarChar(500)
  @@index([agent_id, status])
}

model cash_settlements {
  id         Int      @id @default(autoincrement())
  agent_id   BigInt
  amount     Decimal  @db.Decimal(10, 2)
  method     String   @db.VarChar(30)
  settled_at DateTime @default(now())
  note       String?  @db.Text
}

model ledger_entries {
  id          BigInt   @id @default(autoincrement())
  account     String   @db.VarChar(50)  // supplier:12 | agent:3 | cash | revenue | cogs
  debit       Decimal  @db.Decimal(10, 2) @default(0)
  credit      Decimal  @db.Decimal(10, 2) @default(0)
  ref_type    String   @db.VarChar(30)  // order | payment | settlement | return
  ref_id      BigInt
  created_at  DateTime @default(now())
  @@index([account])
  @@index([ref_type, ref_id])
}
```

**قواعد داتابيز إلزامية:**
- `UNIQUE` على `whatsapp_messages.wa_message_id` (منع الرسائل المكررة).
- `UNIQUE` على `distribution_jobs.idempotency_key` (موجود بالفعل ✅).
- `UNIQUE (order_id)` على `deliveries` (تسليم واحد لكل طلب).
- كل تعديل مخزون **داخل نفس transaction** الخاصة بالعملية التجارية.
- `reserved_qty` يمنع البيع المزدوج: `available = stock_qty - reserved_qty`.

---

## 9. قواعد العمل الحرجة

| # | القاعدة | آلية التنفيذ |
|---|---|---|
| R1 | لا اعتماد بدون سعر صالح > 0 | تحقق في `approve` |
| R2 | لا اعتماد لو `supplier_status ∈ {pending, unavailable, price_changed, timeout}` | تحقق + 409 |
| R3 | لا خصم مخزون مرتين | `reserved_qty` + سجل movement واحد لكل `ref_type/ref_id` |
| R4 | لا بيع بأقل من التكلفة | `sell_price >= buy_price` أو تحذير/رفض حسب الإعداد |
| R5 | كل تغيير حالة يُسجَّل | `order_status_history` في نفس transaction |
| R6 | الموصل لا يرى إلا طلباته | فلترة سيرفر |
| R7 | الموصل لا يعدّل أي مبلغ | المبلغ المحصّل يُقارن بـ `total` ويُعلَّم الفرق للمراجعة |
| R8 | لا معالجة رسالة واتساب مرتين | `wa_message_id` unique + تجاهل هادئ (200) |
| R9 | النشر المكرر ممنوع | `idempotency_key = sha256(group_id+product_id+round)` |
| R10 | لا تسليم لطلب ملغي | تحقق قبل `delivered` |

---

## 10. سيناريوهات الاختبار

### E2E (واحد إلزامي)
| # | السيناريو | النتيجة المتوقعة |
|---|---|---|
| E1 | نشر منتج في جروب → استقبال "عايزة دي أسود" → اعتماد → تسليم → تحصيل | طلب `delivered` + `paid` + ledger متوازن |
| E2 | إعادة إرسال نفس الـ webhook مرتين | طلب واحد فقط |
| E3 | إعادة تشغيل الـ worker بعد إرسال الرسالة | لا رسالة مكررة في الجروب |
| E4 | مورد يرد "غير متاح" | الطلب `cancelled` + رسالة اعتذار للعميلة |
| E5 | مورد لا يرد 30 دقيقة | `supplier_status=timeout` + ظهور في مركز العمليات |
| E6 | مورد يرد بسعر مختلف | `price_changed` + **لا تغيير تلقائي** للسعر + تنبيه |

### حالات حدية
| # | السيناريو | النتيجة |
|---|---|---|
| U1 | كمية مطلوبة > المتاح | رفض بحجز ذري (لا كمية سالبة) |
| U2 | اعتماد مرتين متزامنتين | واحدة تنجح، الثانية 409 |
| U3 | إلغاء بعد الاعتماد | مخزون يُرجع + ledger عكسي |
| U4 | موصل يحاول فتح طلب غيره | 403 |
| U5 | موصل يسجل تحصيل مختلف عن الإجمالي | يُسجّل الفرق للمراجعة، لا يُقبل صامتًا |
| U6 | رسالة بلا منتج مطابق | `needs_info` + سؤال، **لا** draft عشوائي |
| U7 | رسالة صوتية / صورة | تُخزن، وتُعلَّم "تحتاج مراجعة بشرية" |
| U8 | طلب لمنتج `stock` vs `supplier` | الأول: `supplier_status=not_required`، الثاني: `pending` |

### اختبارات وحدة
- state machine: كل انتقال مسموح/ممنوع (جدول كامل).
- money helpers: جمع/خصم Decimal بدون فقد.
- `idempotency_key` ثابت لنفس المدخلات.
- permission map: كل route له صلاحية أو 403.

---

## 11. معايير القبول (Definition of Done)

- [ ] `npm run build` و `npm test` يشتغلوا على `src` (لا `dist`).
- [ ] migration واحدة قابلة للتطبيق على DB فاضية + seed.
- [ ] تنفيذ كامل لـ E1 في بيئة staging بـ MySQL محلي في Docker.
- [ ] 0 تكرار في E2/E3.
- [ ] كل تغيير حالة موجود في `order_status_history` مع actor.
- [ ] مجموع debit = مجموع credit في `ledger_entries` لكل `ref_id`.
- [ ] الموصل ممنوع من كل endpoint إداري (اختبار آلي).
- [ ] Dashboard يعرض 6 أرقام صحيحة مقابل بيانات معروفة يدويًا.
- [ ] `/webhooks/whatsapp` محمي بـ secret + حد معدل.

---

## 12. اعتمادات مفتوحة (تحتاج قرار قبل البدء)

| # | السؤال | أثره |
|---|---|---|
| Q1 | هل عندك رقم واتساب مخصص للبوت (وغير مستخدم في شغل حساس)؟ | بدون رقم مخصص، لا يمكن تشغيل Baileys |
| Q2 | عدد الجروبات الحالية وأعضاؤها التقريبي | يحدد حدود الإرسال والـ warmup |
| Q3 | نص رسالة النشر المفضّل (صورة + كابشن) + هل فيه كود منتج؟ | يحدد آلية المطابقة في Intake |
| Q4 | أسعار الشحن حسب المنطقة | يدخل في `total` و`ledger` |
| Q5 (قديم/ملغى) | سياسة عمولة الموصل | لا عمولات حسب قرار 2026-12-11؛ لا يتطلب `ledger` أو تسوية عمولة |
| Q6 | هل الدفع المسبق موجود فعليًا الآن أم لاحقًا؟ | لو لاحقًا: نبني الحقل ونؤجل الواجهة |
| Q7 | من هو المورد الأول وهل يستخدم واتساب؟ | يحدد قناة التأكيد الأولى |
| Q8 | هل يوجد بيانات عملاء حالية في `reservations` يجب ترحيلها؟ | يحدد تعقيد الـ backfill |
