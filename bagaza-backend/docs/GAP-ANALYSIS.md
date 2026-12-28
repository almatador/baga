# BAGAZA — تحليل الفجوات (Gap Analysis)

> مرجع: تصور BAGAZA الكامل + الكود الفعلي في `bagaza-backend` بتاريخ 2026-11-13.
> الغرض: تحديد ما هو **جاهز**، وما هو **ناقص**، وما **يجب إعادة بنائه** قبل كتابة أي سطر جديد.
>
> هذا تحليل تاريخي لا يعكس نطاق الإطلاق الحالي. قرار 2026-12-11: WhatsApp فقط، COD فقط، لا عمولات؛ راجع `docs/completion/MASTER_PLAN.md`.

---

## 1. ملخص تنفيذي

| المؤشر | القيمة |
|---|---|
| الـ endpoints المسجلة فعليًا | 61 |
| ملفات TypeScript في `src` | 225 |
| منها **فارغة (0 بايت)** | 192 (85%) |
| ملفات `.js` قديمة مكررة داخل `src` | 222 |
| migrations في Prisma | 0 |
| Seed scripts | 0 |
| اختبارات تعمل | 92 من 94 |
| Build | ينجح |
| Domains مكتملة فعليًا | 3 (Auth, Products, Suppliers) |
| Domains CRUD بدون منطق تشغيل | 9 |
| Domains فارغة تمامًا | 5 (`ai`, `users`, `shipping`, + 2 routes فارغة) |

**الحكم:** الموجود هو **API إداري (Backoffice API)** جيد الأساس، وليس نظام تشغيل تجارة إلكترونية. النشر، الواتساب، الـ AI، التوصيل، المالية — كلها **بيانات بدون محرك**.

---

## 2. القرارات التجارية المعتمدة وتأثيرها

| القرار | اختيارك | الأثر المباشر على التصميم |
|---|---|---|
| التوريد | الاثنين حسب المنتج | `products.availability_mode` ∈ `stock` \| `supplier` \| `both` + `supplier_qty` لكل variant |
| التحصيل (تاريخي) | COD + دفع مسبق | superseded by COD-only release decision 2026-12-11 |
| التوصيل | موصلون تابعون للشركة | `delivery_agents` + `deliveries` + تسوية تحصيل — بدون تكامل شركات شحن |
| الاعتماد | مورد يؤكد ← ثم أدمن يعتمد | **كل** طلب يمر ببوابتين بشريتين ← مركز العمليات إجباري + سياسات timeout |
| التسعير | سعر شراء/بيع ثابت يدوي | لازم حماية ربحية (`sell_price >= cost`) + snapshot للسعر وقت البيع |
| SaaS | متجر واحد | لا `store_id` — لكن كل استعلام يبقى قابل للإضافة لاحقًا |
| المرتجعات | حسب الحالة بموافقة الأدمن | محتاج `returns` + أثر على المخزون + `ledger` |

> ⚠️ **تحذير على قرار الاعتماد:** "المورد يؤكد ثم الأدمن يعتمد" هو أبطأ مسار ممكن. مع 30 طلب/يوم، ده يعني 60 تدخل بشري يوميًا. التصميم لازم يتحمّل ده من الأول عبر: مهلة رد للمورد (مثلًا 30 دقيقة)، تذكير تلقائي، تصعيد للأدمن، وسماح باعتماد جماعي من مركز العمليات. وإلا النظام هيتحول لمشكلة أكبر من المشكلة اللي بيحلها.

---

## 3. الاكتشاف الأخطر: مصدرين للحقيقة للطلبات

```
الواقع الحالي:

  WhatsApp Bot القديم  ──►  reservations  ──►  supplier_orders
   (غير موصول بالـ API)      (غني بالبيانات)      (مديونية المورد)

  الـ API الجديد        ──►  orders        ──►  invoices
   (/orders, /invoices)      (فقير، فارغ فعليًا)
```

**الفرق في الحقول:**

| الحقل | `reservations` | `orders` |
|---|---|---|
| color | ✅ | ❌ |
| shipping_price | ✅ | ❌ |
| payment_status / method | ✅ | ❌ |
| supplier_approved / supplier_id | ✅ | ❌ |
| ربط بـ supplier_orders | ✅ | ❌ |
| ربط بـ customer (FK) | ❌ (رقم هاتف نصي) | ✅ |
| دعم أكثر من منتج في الطلب | ❌ | ❌ |

**التوصية:** `orders` هو الجدول الهدف (لأنه الوحيد اللي له FK للعملاء ومتوافق مع الـ RBAC والـ API). خطة الانتقال:

1. توسيع `orders` ليشمل كل حقول `reservations` (لون، شحن، دفع، مورد).
2. Backfill من `reservations` → `orders` مع `legacy_reservation_id`.
3. مرحلة **dual-write** قصيرة (أسبوعين): أي طلب جديد يتكتب في الاتنين.
4. تجميد `reservations` كـ **read-only view** للتقارير القديمة، ثم أرشفتها.

❌ ممنوع: حذف `reservations` قبل التأكد من صفر قراءات من أي بوت/تقرير قديم.

---

## 4. جرد الـ endpoints الحالية (61)

| Prefix | عدد | ملاحظة |
|---|---|---|
| `/health` | 1 | عام، سليم |
| `/auth` | 4 | login / refresh / logout / me — **أفضل جزء في المشروع** |
| `/products` | 7 | CRUD + صور — بدون variants |
| `/categories` | 5 | CRUD |
| `/customers` | 5 | CRUD — بدون تصنيفات/إحصاءات |
| `/inventory` | 3 | تعديل كمية مباشر — **بدون stock_movements** |
| `/orders` | 4 | CRUD ناقص (منتج واحد فقط) |
| `/reservations` | 4 | يعمل على الجدول القديم الغني |
| `/suppliers` | 7 | الأفضل بعد Auth — Decimal + idempotent payments جزئيًا |
| `/invoices` | 4 | جدول فواتير بسيط، لا payments/refunds |
| `/conversations` | 4 | CRUD رسائل + state — لا استقبال فعلي |
| `/distribution` | 5 | targets + jobs — **لا worker** |
| `/whatsapp` | 6 | groups + messages CRUD — **لا Baileys** |
| `/analytics` | 1 | 6 عدّادات فقط |
| `/settings` | 2 | conversation settings فقط |

---

## 5. مصفوفة الفجوات حسب الـ Domain

| Domain | الحالة | الموجود | الناقص (الحاسم) |
|---|---|---|---|
| **Auth & RBAC** | 🟡 80% | JWT + refresh rotation + lockout + permissions map | جداول auth **خارج** `schema.prisma`، لا migrations، `JWT_SECRET` افتراضي |
| **Products** | 🟡 65% | CRUD + صور + فلترة + حد أقصى | **variants**، كود منتج، براند، سعر عرض، حالة نشر، material/weight |
| **Categories** | 🟢 90% | CRUD + منع الحذف المرتبط | شجرة/ترتيب |
| **Suppliers** | 🟢 75% | ملف + أوامر شراء + مدفوعات جزئية + Decimal | تأكيد توافر، تقييم، product↔supplier mapping كامل |
| **Inventory** | 🔴 25% | read + تعديل كمية | **stock_movements**، حجز، متاح للبيع vs محجوز، تالف |
| **Orders** | 🔴 20% | 4 endpoints، منتج واحد | order_items، حالات متعددة الأبعاد، history، مصدر، جروب، snapshot |
| **AI Studio** | ⚫ 0% | لا شيء | كله |
| **WhatsApp Engine** | ⚫ 5% | CRUD جداول | **Baileys/session/QR/reconnect**، webhook ingestion، dedupe |
| **Distribution Engine** | 🟡 30% | `distribution_jobs` (leasing + idempotency + attempts) — تصميم جيد | **worker**، scheduler، قوالب، منع التكرار لكل جروب |
| **Conversations / Intake** | 🔴 15% | تخزين رسائل | استقبال، فهم، ربط بالمنتج، draft order |
| **Customers CRM** | 🟡 40% | CRUD + بحث + إحصاء أساسي | تصنيف، history، أرقام بديلة، منع تكرار الأرقام |
| **Deliveries** | ⚫ 0% | لا شيء | agents, deliveries, proof, collection |
| **Finance** | 🔴 20% | `supplier_orders/payments/debts` | ledger، COGS، مصروفات توصيل، تسويات COD، مستحقات الموردين، استرداد؛ لا عمولات |
| **Analytics** | 🔴 10% | 6 أرقام | كل التقارير في §18 من التصور |
| **Automation Rules** | ⚫ 0% | لا شيء | trigger/condition/action/retry/log |
| **Notifications** | ⚫ 0% | audit_logs فقط | مركز إشعارات + قنوات |
| **Settings** | 🔴 10% | key/value للمحادثة | 18 قسم من التصور |
| **Dashboard / Ops Center** | ⚫ 0% | لا واجهة في الريبو | كل الشاشات |
| **Users (فريق)** | ⚫ 0% | `registerProtectedRoutes` جاهز | `users` route فارغ، لا إدارة فريق |

---

## 6. فجوات الداتابيز (الأهم)

### 6.1 موجود وجيد (لا تلمسه)
`distribution_jobs` (idempotency_key + lease_owner + attempts + payload_hash + max_attempts) — **ده أحسن تصميم في الـ schema**، استخدمه بدل بناء queue جديد.
`supplier_orders` / `supplier_payments` / `supplier_debts` — أساس مديونية المورد.
`conversation_state` + `conversation_messages` — أساس سياق المحادثة.

### 6.2 ناقص ويجب إضافته

| الجدول | الغرض | لماذا الآن؟ |
|---|---|---|
| `product_variants` | لون/SKU/كمية/سعر لكل variant | كل شيء لاحقًا يعتمد عليه (نشر، طلب، مخزون) |
| `order_items` | أكثر من منتج + snapshot أسعار | بدونه التقارير المالية مستحيلة |
| `order_status_history` | من غيّر ماذا ومتى | مطلوب في §10 من التصور |
| `supplier_confirmations` | طلب/رد المورد + السعر المؤكد | جوهر دورة الاعتماد |
| `stock_movements` | كل حركة مخزون بسببها | بدونه المخزون غير قابل للتدقيق |
| `delivery_agents` / `deliveries` / `delivery_history` | التوصيل وإثبات التسليم | المرحلة 5 |
| `cash_settlements` | تحصيل الموصل وتسويته | مالية التوصيل |
| `ledger_entries` | قيود مدين/دائن لأي طرف | المصدر الوحيد للأرصدة الصحيحة |
| `whatsapp_sessions` | رقم + حالة اتصال + creds مشفرة | تشغيل Baileys |
| `returns` | مرتجع/استبدال وأثره | §22 من التصور |
| `notification_*` | مركز التنبيهات | Ops Center |
| `automation_rules` / `automation_runs` | قواعد التشغيل | المرحلة 7 |

### 6.3 يحتاج تعديل
| الموجود | التعديل |
|---|---|
| `products` | + `availability_mode`, `code`, `brand`, `promotional_price`, `status`, `material`, `weight`, `republish_interval_hours` |
| `products.quantity` | يتحول لمجموع variants (أو يبقى كاش للمخزون الكلي) |
| `orders` | إعادة بناء: `status`, `payment_status`, `supplier_status`, `source`, `group_id`, `address_snapshot`, `shipping_fee`, `discount`, `cost_total`, `approved_by`, `legacy_reservation_id` |
| `orders.status` (نص حر) | enum مغلق — حاليًا `String?` بدون أي تحقق |
| `whatsapp_groups` | + `jid` unique, `session_id`, `is_active`, `daily_cap`, إحصاءات |
| `message_log.group_name` | نص حر — يجب ربطه بـ `whatsapp_groups.id` |
| `invoices` | + `paid_amount`, `due_date`, `payment_method` — حاليًا `status` نص حر |
| `products.quantity` + `reservations` | توحيد مصدر الحقيقة |

### 6.4 خطير / يجب حذفه أو تجميده
| العنصر | السبب |
|---|---|
| `orders.product_id` (منتج واحد) | يمنع أي طلب حقيقي (شنطة + محفظة مثلًا) |
| `reservations` كجدول مستقل | ازدواجية مصدر الحقيقة |
| `message_log` بالشكل الحالي | لا يصلح لتتبع النشر (اسم جروب نصي، لا JID) |
| `schema.prisma.bagaza-commerce-v1.prisma` | نسخة ثانية غير مطبقة — مصدر لبس |
| جداول auth خارج الـ schema | أي `prisma migrate` هيعتبرها غير موجودة |

---

## 7. فجوات البنية التحتية

| العنصر | الحالة | الأثر |
|---|---|---|
| **Migrations** | ❌ صفر | لا يمكن إنشاء بيئة جديدة أو rollback |
| **Seed** | ❌ | لا يمكن تجربة النظام من الصفر |
| **Docker / compose** | ❌ (مجلد فاضي) | MySQL/Redis محلي مستحيل |
| **CI/CD** | ❌ | لا حماية من الـ regressions |
| **Redis / Queue** | ❌ | `distribution_jobs` بدون عامل |
| **Object Storage** | ❌ | الصور تُخزن كروابط نصية فقط |
| **Backups** | ❓ | DB على Clever Cloud، لا سياسة موثقة |
| **Monitoring** | 🔴 | pino موجود لكن `logger:false` في Fastify — لا request logs |
| **.gitignore / Git** | ❌ | المشروع **ليس git repo**، `.env` مكشوف، `.gitignore` فاضي |
| **Secrets** | 🔴 | `JWT_SECRET=CHANGE_THIS_TO_A_LONG_RANDOM_SECRET` |

---

## 8. الموانع الحرجة (Blockers) — بالترتيب الإلزامي

| # | المانع | لماذا قبل أي تطوير؟ |
|---|---|---|
| B1 | تدوير `JWT_SECRET` و DB credentials + `git init` + `.gitignore` | أي توكن حالياً قابل للتزوير بقيمة معلومة |
| B2 | حذف 222 ملف `.js` من `src` + 192 ملف فاضي + `.bak`/`.backup`/`dist` من التتبع | أي حد (أو AI) هيشتغل بعدك هيعدّل الملف الغلط |
| B3 | اختيار schema واحد + أول migration baseline | بدونها أي تعديل = تخمين على DB حقيقية فيها بيانات |
| B4 | نقل جداول auth إلى `schema.prisma` | الأمان الحالي يعتمد على SQL غير مُدار |
| B5 | حسم مصدر الحقيقة للطلبات (`orders` vs `reservations`) | كل ما بعده يعتمد عليه |
| B6 | فصل منطق الأعمال عن الـ routes (service layer) | الـ 192 ملف الفاضي بيوهم بوجود طبقة مش موجودة |
| B7 | تشغيل الاختبارات على `src` مش `dist` | حاليًا الاختبارات تختبر build قديم |

---

## 9. خطة العمل المقترحة

### المرحلة 0 — تنظيف وتأمين (أسبوع واحد)
B1 → B7. الناتج: repo نظيف + migration واحدة + seed + إمكانية تشغيل Docker محلي.

### المرحلة 1 — نموذج البيانات التجاري (أسبوعان)
`product_variants` + `order_items` + إعادة بناء `orders` + `stock_movements` + `supplier_confirmations` + `ledger_entries` الأساسي.
الناتج: البيانات تستوعب الشغل الحقيقي، قبل أي شاشة.

### المرحلة 2 — Vertical Slice (4–6 أسابيع)
دورة كاملة واحدة كما في `PRD-vertical-slice.md`.

### المرحلة 3 — التوسع
Publishing engine موسّع → Intake بالـ AI → Deliveries → Finance/Analytics → Automation → AI Studio.

---

## 10. المخاطر التي يجب أن تُقال صراحة

1. **Baileys غير رسمي.** نموذج "النشر في جروبات" **لا تدعمه WhatsApp Cloud API الرسمية** (لا يمكن إرسال لجروبات عشوائية). يعني المشروع كله مبني على قناة بدون SLA وقابلة للحظر. لازم: أرقام احتياطية، warmup، حدود إرسال، وفصل كامل بين "قناة الواتساب" و"بيانات الأعمال" حتى لو الرقم اتحظر.
2. **الأداء:** `verifyAccessToken` يعمل 3 استعلامات على DB عن بعد في كل request. مع Cloud DB ده قد يضيف 100ms+ لكل طلب. الحل: cache للـ grants + تقليل استعلامات الجلسة.
3. **الاعتماد البشري المزدوج** (مورد + أدمن) هو أكبر خطر على معدل التحويل. لازم يُقاس من أول يوم: متوسط زمن التأكيد، نسبة الطلبات المعلقة، نسبة الفقد.
4. **عدم وجود واجهة** في الريبو: الـ 19 شاشة في التصور = مشروع Frontend منفصل بحجم مماثل للـ Backend. لازم يُحسب في الجدول الزمني.

---

## 11. مقياس نجاح الـ Slice

| المقياس | الهدف |
|---|---|
| نشر منتج في جروب واحد تلقائيًا | ✅ بدون تدخل يدوي |
| استقبال "عايزة دي أسود" وتحويلها draft order | ≥ 90% صحة على 50 رسالة تجريبية |
| منع طلب مكرر من نفس الرسالة | 0 تكرار |
| دورة المورد ← الأدمن ← التسليم | كاملة بدون خطوة ورقية |
| دقة الأرقام المالية | صفر فرق بين الـ ledger والتقارير |
