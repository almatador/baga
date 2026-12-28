# BAGAZA — Master Completion Plan

> الهدف: BAGAZA COMPLETE — TESTED — DOCUMENTED — PRODUCTION READY.
> آخر تحديث: 2026-12-26 (Phase 1 production hardening + Phase 2 مقترح 005/005b وسياق tenant + Batch 3 وحدات cipher/routing/media/retention offline؛ لا DB/migration/live send)

## Mission: Production Readiness & Multi-Tenant Completion — 2026-12-26

- [x] خطة تنفيذ مرتبطة بالملفات: `EXECUTION-PLAN.md`؛ سجل تنفيذ: `IMPLEMENTATION-PROGRESS.md`؛ خريطة تعدد المستأجرين: `TENANCY-GAP-MAP.md`؛ مسودة التقرير الرئيسي: `PRODUCTION-READINESS-MASTER-REPORT.md`.
- [x] Phase 1 (محلي، offline-verified): إعدادات إنتاج fail-closed وCORS/JWT/live-send gates، `TRUST_PROXY`، `/metrics` محمي fail-closed، `/ready`، سجلات آمنة/redaction، graceful shutdown للAPI/worker مع `SIGBREAK` وheartbeat وعزل مراحل، تحصين `/uploads`، `POST /auth/change-password`، وسياسة إعادة تشغيل PM2.
- [x] التحقق (Batch 1): Build/Lint/SPA syntax PASS، Vitest **36 ملفًا / 348 اختبارًا** PASS، `git diff --check` PASS. لا DB/migration/SQL/سر/إرسال/نشر.
- [x] Phase 2 (مقترح فقط): `005_multi_tenancy_foundation.sql` + rollback لإنشاء `tenants` و`BAGAZA Legacy` وإضافة `tenant_id`/backfill/NOT NULL/FK لـ60 جدولًا (غير مطبق)؛ `005b_multi_tenancy_uniques.sql` + rollback لقيود unique المركبة وPK `conversation_settings(tenant_id,key)` و`whatsapp_settings` لكل tenant مع إبقاء مفاتيح callback/provider عالمية (غير مطبق)؛ تحديث README؛ `src/core/tenancy` وفحص `tid` الموقّع اختياريًا في JWT دون إصداره من login أو ربط routes.
- [x] التحقق (Batch 2): Build/Lint/SPA syntax PASS، Vitest **38 ملفًا / 360 اختبارًا** PASS، `git diff --check` PASS. لا DB/migration/SQL/سر/إرسال/نشر.
- [x] Phase 5/6 أساس offline (Batch 3): `credential-cipher.ts` (AES-256-GCM مرتبط بـtenant/purpose مع keyring وrotation وأخطاء آمنة)، `webhook-routing.ts` (توجيه بـWABA+phoneNumberId فقط ورفض الغموض/التعطيل)، `media-policy.ts` (قائمة MIME/الحجم/توقيع البايتات/تحقق رابط Meta)، `retention-policy.ts` (تحقق أيام صريح وحساب cutoff وإعادة استخدامه في `retention.service.ts`). غير مربوطة بـenv/DB/routes/workers؛ لا تخزين/حذف/وسائط فعلية.
- [x] التحقق (Batch 3): Build/Lint/SPA syntax PASS، Vitest **42 ملفًا / 383 اختبارًا** PASS، `git diff --check` PASS. لا DB/migration/SQL/سر/إرسال/نشر.
- [ ] Phase 3+: Auth/membership وربط `tenant_id` في الاستعلامات/الخدمات/الworkers، تخزين اتصالات WhatsApp المشفر لكل tenant وربط التوجيه، media download/storage/preview/audit وretention، ثم Staging rehearsal بعد الاعتماد.
- **قرارات مطلوبة من المالك:** آلية تسجيل الدخول/عضوية المستأجر، صلاحيات platform admin، هوية BAGAZA Legacy، تشفير مفاتيح لكل tenant، فترات retention وmedia storage، ثم اعتماد backup/restore وStaging وmigration.
- **لا يزال محظورًا:** أي SQL/migration حتى الموافقة، تدوير الأسرار، `WHATSAPP_LIVE_SEND_ENABLED` (???? `false`)، وصول/تغيير Production، commit/push/deploy.

## نطاق الإصدار المعتمد

- قناة بيع العملاء: WhatsApp فقط. المحاكاة تبقى موسومة كمحاكاة؛ لا متجر مستقل ضمن الإطلاق.
- الطلبات الجديدة COD فقط؛ تبقى مسارات وسجلات الدفع السابقة للتاريخ والتوافق.
- لا عمولات للمبيعات أو الموردين أو المناديب. المصروفات، مستحقات الموردين، COD والتسويات تظل ضمن المالية.
- لا Production migration أو بيانات إنتاج أو نشر دون موافقة صريحة.

## الحالة الحالية

- [x] ميزان المراجعة والتحقق من القيود غير المتوازنة.
- [x] Conversion من بيانات WhatsApp الفعلية المتاحة.
- [x] Audit للعمليات الحساسة والفواتير والإعدادات.
- [x] COD-only للطلبات الجديدة وحساب المقبوض والمتبقي.
- [x] Supplier Activation في Prisma/API/admin UI: فلتر active/inactive/all، منع الطلبات/الروابط الجديدة للمورد المعطل، إبقاء الأوامر المفتوحة والتاريخ، وتدقيق التبديل.
- [x] رابط تأكيد مورد عام قصير العمر (token في fragment)، CAS للرد مرة واحدة، TTL/rate limit/audit، وبيانات طلب بلا PII؛ الإدارة تنسخ الرابط من شاشة الطلب.
- [x] مقترح Supplier Activation forward/rollback جاهز وغير مطبق.
- [x] مواصفة Automation النهائية تشمل التوضيحات المطلوبة؛ Prisma schema ومقترح migration/rollback للجداول الثلاثة جاهزان.
- [ ] تنفيذ Automation publisher/fan-out worker/rule executor/API/UI واختبارها؛ schema/design فقط حتى الآن.
- [x] Meta WhatsApp provider-independent primitives: provider interface/mock, text/template adapter, phone normalization, HMAC/challenge verification, event normalizer; offline tests only.
- [x] Meta webhook route, durable inbox/outbox, leases/retries/status receipts, admin conversation tooling implemented and offline-tested; real signed inbound Meta webhook → worker → Arabic admin Inbox verified on local development (2026-12-26, temporary Quick Tunnel).
- [ ] Authenticated real Staging migration/browser round-trip and live Meta send test; schema 004 is applied manually to local dev only, live sending stays disabled.
- [x] Disable unsupported Baileys live path; mock no longer drains queues or marks messages sent; production simulation blocked.
- [x] Central migration gate plus read-only Staging preflight/runner; app-startup migrations, npm mutations, seed, legacy DB inspect/export disabled.
- [ ] Staging identity/grants/backup-restore proof, exact supplier migration workflow, and browser/commerce-cycle verification.
- [x] Business workflow readiness audit recorded in `WORKFLOW-READINESS-AUDIT.md`; source/mock-test review does not certify live MySQL/browser workflow.
- [~] اختبار الواجهة ودورة التجارة على Staging ينتظر بنية معزولة وحساب Admin اصطناعيًا.
- [~] واتساب الحقيقي: الاستقبال الرسمي عبر Meta Cloud API والـworker وصندوق المحادثات يعملون محليًا برسالة واردة حقيقية؛ الإرسال الحقيقي معطّل، وناقص token النظام/قوالب/Staging/نطاق HTTPS دائم.
- [!] مزود AI حقيقي يحتاج endpoint/key.
- [!] استضافة وHTTPS/backup/monitoring تحتاج بنية خارجية.

## Supplier Activation

الـAPI يعرض `GET /suppliers?status=active|inactive|all` والافتراضي `all`. يتطلب `PATCH /suppliers/:id/status` صلاحية `suppliers.manage` ويكتب audit. إنشاء أمر توريد أو ربط منتج جديد لمورد inactive مرفوض؛ المدفوعات على أمر مفتوح والقراءة التاريخية لا تتوقف. الترحيل غير مطبق لأن Prisma schema الحالي يتطلب تحديث قاعدة البيانات أولًا.

- Forward: `prisma/proposed-migrations/001_supplier_is_active.sql`
- Rollback: `prisma/proposed-migrations/001_supplier_is_active.rollback.sql`
- مخاطر ومراجعة: `SUPPLIER-ACTIVATION-REVIEW.md`

## Automation Rules Engine

جداول Prisma المقترحة: `automation_rules`, `automation_events`, `automation_runs`. التصميم يفصل event fan-out delivery attempts عن run execution attempts، يثبت snapshot القواعد عند استلام الحدث، ويضمن fan-out ذريًا، leases، retry/dead-letter، idempotency، pause generations، partial-action retry، WhatsApp reconciliation، وPII retention/redaction. لا يوجد engine منفذ ولا tests تنفيذية.

- Specification: `AUTOMATION-RULES-SPEC.md`
- Forward: `prisma/proposed-migrations/002_automation_rules.sql`
- Rollback: `prisma/proposed-migrations/002_automation_rules.rollback.sql`

## آخر التحقق المحلي — 2026-12-12

- [x] Build + Lint.
- [x] Vitest: 24 ملفًا / 266 اختبارًا.
- [x] `node --check public/admin/app.js` و`node --check public/supplier-confirm/app.js`.
- [x] `npx prisma validate` و`npx prisma generate`.
- [x] `git diff --check`؛ تنبيهات CRLF/LF فقط.
- [x] SQL proposals تولدت من مقارنة Prisma schema-to-schema دون DB connection.
- [ ] لا smoke أو DB/browser Staging test دون هوية/اعتمادات Staging موثقة.

## استقبال WhatsApp الحقيقي — 2026-12-26

- [x] webhook رسمي `GET/POST /webhooks/whatsapp` مع تحقق التوقيع/challenge؛ رسالة Meta واردة حقيقية قُبلت بـ`200` عبر Cloudflare Quick Tunnel مؤقت، خُزنت في `whatsapp_events`، عالجها `bagaza-worker`، وظهرت المحادثة/الرسالة في Inbox العربي داخل لوحة الإدارة.
- [x] Migration `004_whatsapp_inbox_outbox` مطبّق يدويًا على قاعدة التطوير المحلية فقط وخارج `prisma/migrations/` وغير مسجل في `_prisma_migrations`؛ لا يُعاد تشغيله هناك ولا يُعتبر تطبيقًا على Staging/Production.
- [x] التحقق المحلي: Build/Lint/SPA syntax وVitest **30 ملفًا / 326 اختبارًا** ناجحة، مع إصلاح اختبارات Supplier confirmation المعتمدة على التاريخ عبر تمرير الوقت.
- [ ] مطلوب: تدوير App Secret المكشوف وتحديث `WHATSAPP_META_APP_SECRET`، إضافة `WHATSAPP_META_ACCESS_TOKEN`، قوالب معتمدة، دمج/اعتماد migration 004 في مسار منضبط، اختبار Staging مع backup/restore، HTTPS دائم، ثم اختبار إرسال حقيقي معتمد. `WHATSAPP_LIVE_SEND_ENABLED=false` حتى ذلك الحين.

## Meta WhatsApp and Staging security checkpoint — 2026-12-12

- Cloud API interface primitives are offline tested; provider remains disabled and no webhook endpoint, durable queue, or Meta connection exists.
- Baileys was removed from the worker. Mock mode never sends/drains/claims delivery. Simulation is disabled for Production and simulated replies are not recorded as sent.
- Read-only Staging preflight reports server/schema/user/grants/MySQL/migration state; it was not run. `prisma:staging:status` is the only Prisma runner command; SQL mutations and seed remain disabled.
- Supplier/Automation proposals are still unapplied. No DB/Production access, SQL, migration, real WhatsApp message, commit, push, or deploy occurred.

## بوابات الموافقة والخطوة التالية

يلزم اعتماد صريح منفصل قبل تطبيق كل من `001_supplier_is_active.sql` و`002_automation_rules.sql`. لا تُشغّل migrations على Production. بعد موافقة المالك، طبّق الموافق عليه على Staging المعزول واختبر Supplier API/UI. يتطلب Automation كذلك تنفيذ engine وخدماته بعد اعتماد تصميمه. راجع `CURRENT_TASK.md` و`BLOCKERS.md` للتفاصيل.
