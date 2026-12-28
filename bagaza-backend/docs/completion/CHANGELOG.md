# BAGAZA — Changelog

## 2026-12-12 — Public supplier confirmation link

- أضيفت صفحة `/supplier-confirm/#<token>` وAPI `POST /supplier-confirm/api/lookup|respond`؛ لا تتطلب جلسة إدارة.
- الرابط 128-bit في fragment، والـlookup/respond عبر POST body؛ الاستجابة تعرض رقم الطلب/المورد/الأصناف فقط بلا PII أو أسعار.
- الرد يُحسم بـCAS على `response: null` ويمنع الرد المكرر/المتوازي، مع TTL (`SUPPLIER_CONFIRMATION_TTL_HOURS`, default 168h) وrate limits.
- أضيف audit `order.supplier_response.public` بدون token أو نص الملاحظة، ورابط قابل للنسخ في شاشة الطلب.
- `GET /orders/:id` لا يعرض token التأكيد في أي حمولة عامة؛ الرابط متاح فقط عبر `GET /orders/:id/supplier-link` لمن يملك `orders.supplier`.
- شدد تحقق السعر/الكمية في مسار الإدارة والمسار العام، وأصلح تحويل السعر غير الصالح إلى null بصمت.
- تحقق: build/lint PASS، **24 ملفًا / 266 اختبارًا**، SPA/public-page syntax PASS، `git diff --check` PASS. لا DB/browser أو migration.

## 2026-12-12 — Staging-safe readiness and Meta WhatsApp preparation

- أضيف Meta Cloud API provider interface/adaptor للنص والقوالب، mock provider، تطبيع الأرقام، HMAC/challenge verification، وتطبيع webhook updates؛ لا network ولا credentials حقيقية.
- أزلت Baileys live transport من worker. mock لا يتصل ولا يفرغ queue ولا يسجل الرسالة كـdelivered. `/whatsapp/simulate` محظور في Production، وردوده لا تسجل `sent`.
- أضيف audit minimal لرسائل الإدارة queued دون body أو رقم كامل، وحد 4096 حرفًا؛ UI يوضح أن الإرسال غير مفعل.
- أضيف Staging read-only preflight/runner للهوية/grants/version/migration state؛ لا أمر SQL apply أو migration مفعّل.
- راجعت تحايل runner marker: Prisma config الآن يرفض mutations وStudio حتى عند تمرير marker/approval يدويًا؛ `prisma:studio` معطل وseed المباشر مرفوض دائمًا. اختبار CLI adversarial يؤكد الرفض قبل الاتصال.
- عطّلت `db:seed` وغيّرت seed كي لا يطبع كلمة مرور، وأوقفت `db-inspect` وPII JSON snapshot. smoke-auth/admin تمنع password CLI args وتفحص الهوية قبل تحميل التطبيق.
- حدّثت Compose للصحة دون password argv وحجم فريد مطلوب، وأضفت أدلة Migration Security/Staging/Meta WhatsApp وworkflow audit.
- SQL supplier وautomation لم يُنفذ، لا DB/Production/Meta requests، ولا commit/push/deploy.
- تحقق offline النهائي PASS: build/lint، **21 ملفًا / 245 اختبارًا**، SPA syntax، Prisma validate/generate بعنوان اصطناعي، وdiff check.

## 2026-12-12 — Staging-safe readiness and Meta WhatsApp preparation

- أضيف Meta Cloud API provider interface/adaptor للنص والقوالب، mock provider، تطبيع الأرقام، HMAC/challenge verification، وتطبيع webhook updates؛ لا network ولا credentials حقيقية.
- أزلت Baileys live transport من worker. mock لا يتصل ولا يفرغ queue ولا يسجل الرسالة كـdelivered. `/whatsapp/simulate` محظور في Production، وردوده لا تسجل `sent`.
- أضيف audit minimal لرسائل الإدارة queued دون body أو رقم كامل، وحد 4096 حرفًا؛ UI يوضح أن الإرسال غير مفعل.
- أضيف Staging read-only preflight/runner للهوية/grants/version/migration state؛ لا أمر SQL apply أو migration مفعّل.
- عطّلت `db:seed` وغيّرت seed كي لا يطبع كلمة مرور، وأوقفت `db-inspect` وPII JSON snapshot. smoke-auth/admin تمنع password CLI args وتفحص الهوية قبل تحميل التطبيق.
- حدّثت Compose للصحة دون password argv وحجم فريد مطلوب، وأضفت أدلة Migration Security/Staging/Meta WhatsApp وworkflow audit.
- SQL supplier وautomation لم يُنفذ، لا DB/Production/Meta requests، ولا commit/push/deploy.
- تم توثيق النتائج النهائية أعلاه؛ بوابة Prisma ترفض أوامر التعديل حتى مع runner marker مزوّر، وتظل كل العمليات المحاكية غير إثبات لاتصال فعلي.

## 2026-12-12 — Supplier activation implementation and final automation schema

- أضيفت `is_active`/`updated_at` للمورد في Prisma، مع API status filter (active/inactive/all) وendpoint مخصص للتبديل.
- يمنع API الأوامر الجديدة والربط الجديد للمورد غير النشط بمعاملة serializing؛ المدفوعات والتاريخ والأوامر المفتوحة لا تتوقف.
- أضيفت حالة المورد وفلترها وزر تفعيل/تعطيل في الواجهة؛ يتطلب `suppliers.manage` ويكتب audit.
- أضيفت اختبارات API وصلاحية تشمل المنع/السماح/الأوامر المفتوحة/التاريخ/التدقيق والوصول غير المخول.
- استكملت مواصفة Automation: fan-out ذري، فصل عدادات event delivery وrun execution، snapshots عند event receipt، pause generation، partial retry، WhatsApp idempotency/reconciliation، retention/redaction.
- أضيفت Prisma models النهائية وSQL/rollback المقترحان لثلاث جداول Automation. لا worker أو Migration منفذ.
- التحقق: Build/Lint/Prisma validate/SPA syntax و**18 ملفًا / 213 اختبارًا PASS**؛ diff check بعد تصحيح EOF.
- لا اتصال DB أو Migration أو smoke أو commit/push/deploy.


## 2026-12-12 — Supplier migration review, automation design, staging safety

- قورنت تغييرات Prisma المقترحة بالمخطط الحالي باستخدام `prisma migrate diff` دون اتصال قاعدة بيانات؛ صححنا SQL المقترح وأضفنا فهرس `is_active` وملف rollback.
- وثقنا أثر migration، القيمة الافتراضية للسجلات القديمة، وحدود إثباتها دون Staging في `SUPPLIER-ACTIVATION-REVIEW.md`.
- أضفنا مواصفة كاملة لـRules Engine تشمل outbox/retries/idempotency والصلاحيات والواجهات والسيناريوهات؛ لا تنفيذ أو migration.
- منعنا تمرير كلمة مرور smoke كوسيط CLI، وأضفنا إدخالًا مخفيًا؛ قوينا الحارس لرفض نطاقات production الفرعية والمخططات غير المطابقة.
- التحقق: build/lint/SPA/Prisma PASS؛ 16 ملفًا و199 اختبارًا PASS؛ diff check PASS. لا smoke أو اتصال DB أو migration أو commit/push/deploy.

# BAGAZA — Changelog

## 2026-12-12 — Supplier activation implementation and final automation schema

- أضيفت `is_active`/`updated_at` للمورد في Prisma، مع API status filter (active/inactive/all) وendpoint مخصص للتبديل.
- يمنع API الأوامر الجديدة والربط الجديد للمورد غير النشط بمعاملة serializing؛ المدفوعات والتاريخ والأوامر المفتوحة لا تتوقف.
- أضيفت حالة المورد وفلترها وزر تفعيل/تعطيل في الواجهة؛ يتطلب `suppliers.manage` ويكتب audit.
- أضيفت اختبارات API وصلاحية تشمل المنع/السماح/الأوامر المفتوحة/التاريخ/التدقيق والوصول غير المخول.
- استكملت مواصفة Automation: fan-out ذري، فصل عدادات event delivery وrun execution، snapshots عند event receipt، pause generation، partial retry، WhatsApp idempotency/reconciliation، retention/redaction.
- أضيفت Prisma models النهائية وSQL/rollback المقترحان لثلاث جداول Automation. لا worker أو Migration منفذ.
- التحقق: Build/Lint/Prisma validate/SPA syntax و**18 ملفًا / 213 اختبارًا PASS**؛ diff check بعد تصحيح EOF.
- لا اتصال DB أو Migration أو smoke أو commit/push/deploy.


## 2026-12-11 23:41 +0200 — Official WhatsApp/COD scope and COD enforcement

- اعتمد تحديث النطاق: WhatsApp فقط للبيع، COD فقط للطلبات الجديدة، ولا نظام عمولات.
- حدّثت Master Plan/Progress/Current Task/Decisions/Blockers/Test Results، ووثائق API والتكاملات والتشغيل وPRD/GAP التاريخية.
- رفض API إنشاء طلب prepaid جديد، وصار نموذج إنشاء الطلب يعرض COD فقط.
- رفض إنشاء Payment Intent لطلب COD مع إبقاء سجلات ومسارات prepaid التاريخية.
- أضيف `codCollectionAmounts()` لحساب المقبوض والمتبقي بدقة والتحقق من قيمة التحصيل.
- أضيفت اختبارات رفض prepaid/intent وحساب حدود التحصيل الكامل والجزئي والصفر والقيم غير الصالحة.
- التحقق: Build/Lint/Prisma validation/SPA syntax PASS؛ **15 ملفًا / 193 اختبارًا PASS**.
- لا Migration أو اتصال Staging/Production أو تعديل بيانات أو Commit/Push/Deploy.

## 2026-12-11 23:15 +0200 — Security, Operations, Reports, and Staging Safety

- أضيفت سياسة CORS للإنتاج: same-origin افتراضيًا وallowlist عبر `CORS_ORIGINS`.
- أبقيت قائمة `/deliveries/agents` مقصورة على `deliveries.manage` لأن دور المندوب يحمل `deliveries.read`؛ وأضفت تدقيق إنشاء/تعديل المندوبين.
- أضيف سجل تدقيق لنتائج webhooks الواردة؛ صار provider يطابق intent، والمبلغ المرسل (إن وُجد) يطابق intent.
- أضيفت تقارير أداء المناديب إلى التحليلات/CSV، وأضيف عرض الدفعات إلى ملف العميل.
- وسعت شاشة المورد لتعرض الديون وتأكيدات الطلبات، وشاشة المندوب لتعديل الهاتف والمنطقة والسعة.
- أضيفت `compose.staging.yml` وحراسة staging لهوية قاعدة التجارة smoke مع بيانات اختبار ذات معرفات فريدة.
- أوقف تشغيل migrations التلقائي في `docker/entrypoint.sh` افتراضيًا؛ التشغيل يتطلب `RUN_MIGRATIONS=true` صراحةً.
- أضيفت وثائق الصلاحيات والتكاملات والنسخ الاحتياطي/الاستعادة، وملحق حديث لتقرير Phase 3.
- التحقق: Build/Lint/SPA syntax/Prisma validate PASS؛ **15 ملفًا / 188 اختبارًا PASS**؛ smoke رفض التشغيل دون staging وهوية production denylist قبل الاتصال.
- لم يُشغّل Docker أو اتصالات DB، ولم تُجرَ أي Migration أو تغييرات بيانات.

## 2026-12-11 22:45 +0200 — Invoice Audit + AI Job Persistence Documentation

- أضيفت أحداث تدقيق `invoice.create` و`invoice.update` بعد نجاح العمليات.
- أضيف `tests/invoices-audit.test.ts` (اختباران للمسارين).
- وُحّدت حالة الاستمرارية: مهام AI محفوظة بملف JSON ذري، حد 200 مهمة ومدة 24 ساعة؛ النسخ المتعددة/تلف volume ليست مغطاة.
- استُكمل عقد API لتوضيح حدود التخزين وتحديث حالة provider عند طلب الوظيفة.
- التحقق: build/lint/Prisma validate/SPA syntax PASS؛ **14 ملفًا و180 اختبارًا PASS**.
- لا تغييرات DB أو migrations أو نشر أو اختبارات كتابة على القاعدة الحقيقية.

## 2026-12-11 22:05 +0200 — Batch 1 + Batch 3 (Finance/Analytics/Audit)

### Settings & Audit

- أضيف `GET /settings/overview`: إعدادات المحادثات + واتساب + ملخص التدقيق.
- أضيف `GET/PUT /settings/whatsapp` مع تحقق Zod وتسجيل تدقيق.
- أضيف `GET /settings/audit-logs` مع فلاتر وترقيم ورفض فترة مقلوبة.
- أضيف `src/core/audit/index.ts` لكتابة سجل تدقيق موحّد لا يعطّل العملية.
- شاشة «إعدادات النظام» و«سجل التدقيق» في SPA مع صلاحيات `settings.read/manage`.
- إضافة سجلات تدقيق للمستخدمين والطلبات والدفع والتسويات والموردين والتوصيل.
- إصلاح سباق عرض الشاشات عبر `installViewGuard()`.

### Finance

- أضيف `GET /finance/trial-balance`: ميزان مراجعة، إجمالي مدين/دائن، فرق، وفحص توازن كل مرجع.
- أضيفت لوحة ميزان المراجعة في شاشة المالية.

### Analytics

- استُبدل `conversion: null` بحساب حقيقي: عملاء واتساب داخل الفترة ÷ من أنشأ طلبًا غير ملغي.
- أضيفت بطاقة تحويل وصف مقارنة وتعريف في شاشة التحليلات.
- أضيف `conversionMetrics()` قابل للاختبار.

### Migrations (غير مطبقة)

- `prisma/proposed-migrations/001_supplier_is_active.sql`
- `prisma/proposed-migrations/002_automation_rules.sql`
- `prisma/proposed-migrations/003_ai_generation_jobs.sql`

### Tests

- `tests/settings-audit.test.ts` (6 اختبارات)
- `tests/finance-trial-balance.test.ts` (4 اختبارات)
- `tests/analytics-conversion.test.ts` (4 اختبارات)
- تحديث `tests/route-permissions.test.ts` بمسارات settings الجديدة.

### الملفات

- `src/core/audit/index.ts` (جديد)
- `src/domains/settings/routes/settings.routes.ts`
- `src/domains/users/routes/users.routes.ts`
- `src/domains/orders/routes/orders.routes.ts`
- `src/domains/payments/routes/intents.routes.ts`
- `src/domains/finance/routes/finance.routes.ts`
- `src/domains/finance/routes/settlements.routes.ts`
- `src/domains/stores/routes/stores.routes.ts`
- `src/domains/shipping/routes/deliveries.routes.ts`
- `src/domains/analytics/services/workspace.service.ts`
- `public/admin/app.js`, `index.html`, `styles.css`
- `tests/*`, `prisma/proposed-migrations/*`, `docs/completion/*`

## 2026-12-11 21:30 +0200 — Baseline

- فحص المشروع وGit Status.
- إصلاح خطأ Lint: `let variantId` → `const variantId` في `ai.service.ts`.
- Build/Lint/153 اختبارًا ناجحة، و`/health` = 200 مع `database: ok`.
- تسجيل الدخول ولوحة التحكم يعملان، وتوثيق Baseline.



# 2026-12-12 — Centralized Prisma migration gate

- Added a fail-closed Prisma config gate for database-targeting CLI commands; no dotenv auto-load or secrets in errors.
- Disabled migration npm scripts and startup migration; gated direct seed and copied Prisma config into Docker runtime.
- Added 11 security/entrypoint tests, generated supplier SQL comparison, and Staging-only procedure documentation. No SQL or migration executed.
