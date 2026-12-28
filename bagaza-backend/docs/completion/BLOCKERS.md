# BAGAZA — Blockers

> كل عائق هنا يحتاج تدخلًا خارجيًا أو موافقة صريحة. لا يتم اختراع بيانات بديلة.

## B-001 — Meta WhatsApp Business Platform activation

- **الحالة:** INBOX_VERIFIED_ON_LOCAL_DEV / BLOCKED_SECRET_ROTATION_ACCESS_TOKEN_STAGING_AND_LIVE_SEND
- **المنجز:** Meta Cloud API adapter; raw-body signed webhook; durable inbox/outbox implementation; dedupe, leases, retry/status tracking; customer/order association rules; admin APIs and Arabic RTL inbox; RBAC/audit; configurable retention with no default. في 2026-12-26: رسالة Meta واردة حقيقية قُبلت عبر HTTPS مؤقت، عالجها `bagaza-worker`، وظهرت في Inbox الإداري بعد تسجيل دخول المتصفح. Vitest الحالي **30 ملفًا / 326 اختبارًا** ناجحًا مع build/lint/SPA syntax. Live sending disabled.
- **المطلوب:** تدوير App Secret المكشوف وتحديث `WHATSAPP_META_APP_SECRET` (الملف الحالي يستخدم alias)؛ إضافة `WHATSAPP_META_ACCESS_TOKEN`؛ اختيار قوالب/retention؛ اعتماد ودمج migration 004 في مسار versioned منضبط بعد backup؛ توفير Staging معزول وHTTPS دائم؛ اختبار webhook/Inbox/outbox/status وإرسال حقيقي واحد إلى مستلم داخلي معتمد.
- **مهم:** Migration 004 مطبّق يدويًا على قاعدة التطوير المحلية فقط وخارج `prisma/migrations/`؛ لم يُطبّق على Staging/Production. HTTPS الحالي Quick Tunnel مؤقت. لا يُفعّل الإرسال الحقيقي قبل إغلاق البوابات وموافقة المالك الصريحة.

## B-002 — بوابة الدفع الإلكترونية (مستبعدة من الإصدار الحالي)

- **الحالة:** OUT_OF_SCOPE_BY_OWNER_DECISION (2026-12-11)
- **المطلوب:** لا شيء لإطلاق WhatsApp/COD الحالي. يلزم قرار نطاق جديد قبل اختيار مزود أو طلب مفاتيح.
- **المتاح:** تبقى السجلات/الشيفرة التاريخية؛ لا تُنشأ نية دفع لطلب COD ولا تُقبل طلبات prepaid جديدة.

## B-003 — مزود الذكاء الاصطناعي

- **الحالة:** BLOCKED_EXTERNAL_DEPENDENCY
- **المطلوب:** `AI_IMAGE_ENDPOINT` + `AI_IMAGE_API_KEY`.
- **بدون ذلك:** 503 واضح، والأدوات المحلية تعمل.

## B-004 — الاستضافة والدومين وHTTPS

- **الحالة:** BLOCKED_EXTERNAL_DEPENDENCY
- **المطلوب:** سيرفر/منصة، دومين، شهادة TLS، Volume للصور.
- **بدون ذلك:** التشغيل محلي فقط.

## B-005 — تغيير باسورد الأدمن الافتراضي

- **الحالة:** NEEDS_APPROVAL (تعديل بيانات حقيقية)
- **المطلوب:** موافقة صريحة وتنفيذ عبر `PATCH /users/:id` أو الخدمة الذاتية الجديدة `POST /auth/change-password` بعد تسجيل دخول الأدمن.
- **المتاح:** `POST /auth/change-password` مضاف ومختبر offline (يتحقق من كلمة المرور الحالية، bcrypt 12، يبطل الجلسات الأخرى، rate limit 5/دقيقة، audit بلا أسرار) — لم يُنفذ أي تغيير فعلي.

## B-006 — Supplier Activation schema approval

- **الحالة:** CODE_READY_MIGRATION_NOT_APPLIED
- **المنجز:** Prisma schema, API filter/toggle and rejection rules, admin status UI, audit, route/auth tests. Also a public single-use supplier confirmation link (32-hex token, TTL, rate limit, CAS answer, no customer PII) with a copyable admin link and offline tests.
- **Migration:** `prisma/proposed-migrations/001_supplier_is_active.sql`; rollback: `001_supplier_is_active.rollback.sql`.
- **المتبقي:** Owner approval before any migration; then apply only to isolated Staging and run DB/browser verification (including the public supplier page). Existing supplier records default active. Rollback loses later status choices.
## B-007 — Automation Rules Engine

- **الحالة:** APPROVED_DESIGN_SCHEMA_READY_ENGINE_NOT_IMPLEMENTED
- **المنجز:** clarified design in `AUTOMATION-RULES-SPEC.md`; final Prisma models and proposed SQL in `002_automation_rules.sql`; rollback in `002_automation_rules.rollback.sql`.
- **المتبقي:** Owner approval before migration. Event publisher, atomic fan-out worker, run executor, WhatsApp outbox/idempotency adapter, API/UI, and implementation tests remain unimplemented.
- **الأمان:** execution history has RESTRICT foreign keys; no cascade delete. No rules are seeded or active.
## B-010 — استمرارية مهام AI بين نسخ متعددة

- **الحالة:** IMPLEMENTED_SINGLE_INSTANCE / BLOCKED_MULTI_INSTANCE
- **المتوفر:** مخزن JSON ذري قابل للضبط عبر `AI_JOB_STORE_PATH` (افتراضي `data/ai-jobs.json`)، حتى 200 مهمة ولمدة 24 ساعة، ويصمد أمام إعادة تشغيل العملية إذا كان القرص دائمًا.
- **الحد المتبقي:** لا يدعم مشاركة البيانات/التنسيق بين عدة نسخ API، ولا يضمن الاستعادة من فقدان القرص. التوسع الأفقي يتطلب مخزنًا مشتركًا أو Migration.
- **مقترح اختياري:** `prisma/proposed-migrations/003_ai_generation_jobs.sql` (غير مطبق؛ لم يعد شرطًا لاستمرارية نسخة واحدة).

## B-011 — اختبار الواجهة بحساب أدمن

- **الحالة:** NEEDS_CREDENTIAL (بيانات حقيقية)
- **المطلوب:** حساب Admin اصطناعي على Staging وكلمة مروره عبر قناة أسرار آمنة. لا تستخدم كلمة مرور الإنتاج على قاعدة Staging.
- **بدون ذلك:** شاشات الإدارة اجتازت API/SPA syntax فقط؛ لم يتم تسجيل دخول متصفح أو تدوير أي كلمة مرور.

## B-012 — عمولات المبيعات/الموردين/المندوبين

- **الحالة:** OUT_OF_SCOPE_BY_OWNER_DECISION (2026-12-11)
- **المطلوب:** لا شيء؛ لا جداول أو قواعد أو تقارير عمولات.
- **ملاحظة:** مصروفات التوصيل، تحصيل COD، تسويات العهد، ومستحقات الموردين التزامات/مصروفات عادية وتظل ضمن المالية.

## B-008 — Staging DB

- **الحالة:** BLOCKED_EXTERNAL_DEPENDENCY
- **المتوفر الآن:** `compose.staging.yml` ينشئ MySQL محليًا على loopback فقط، و`smoke-commerce.ts` يرفض العمل ما لم تتطابق `DATABASE_URL` و`STAGING_DATABASE_URL` حرفيًا مع الهوست والـschema المتوقعين ووسم `staging`، ويُمرر denylist لهوستات الإنتاج.
- **المطلوب:** Docker Compose متاح أو MySQL staging منفصل، هوية/credentials مخصصة، أسماء هوستات الإنتاج للحظر، حساب Admin اصطناعي، إثبات grants وخادم MySQL، ونسخة backup/restore حديثة. `npm run staging:preflight` جاهز لكنه لم يُشغّل لغياب الاعتمادات.
- **بدون ذلك:** اختبارات الوحدات/المسارات المعتمدة على mocks فقط؛ لا تُشغّل التجارة smoke على قاعدة غير محددة الهوية.

## B-009 — Backup/Restore Drill

- **الحالة:** BLOCKED_EXTERNAL_DEPENDENCY
- **المطلوب:** مساحة/قاعدة منفصلة لاختبار الاستعادة.
- **بدون ذلك:** يوجد Snapshot يدوي فقط.

## B-015 — staging credentials and infrastructure

- **الحالة:** NEEDS_STAGING_INFRA_AND_CREDENTIAL
- **المطلوب:** MySQL staging معزول، بيانات URL/host/schema/denylist تتحقق من staging، حساب Admin اصطناعي وكلمة مرور عبر prompt مخفي أو secret store محمي. لا تخمين/إعادة تعيين.
- **المنجز أمنيًا:** أزيل password CLI arg؛ لا smoke يُشغّل حتى التحقق من بيانات staging.

## B-016 — Staging migration workflow remains disabled

- **الحالة:** BLOCKED_UNTIL_STAGING_PROVISIONING_AND_CONTROLLED_RUNNER
- **المنجز:** Prisma config fail-closed gate؛ كل أوامر DB mutation وStudio مرفوضة حتى عند تمرير runner marker يدويًا؛ read-only `migrate status` يتطلب runner وعزل staging؛ package aliases وseed معطلة؛ app startup migration معطل؛ read-only preflight جاهز؛ لا implicit Prisma dotenv fallback. Password-argument smoke paths fixed; old PII export disabled.
- **المطلوب:** host/port/schema/environment متوقعون، MySQL staging user منفصل وصلاحياته مثبتة staging-only، denylist إنتاج مكتملة، نسخة backup/restore متحققة، Docker/MySQL tooling. لا يوجد مسار apply معتمد؛ يتطلب تصميمًا ومراجعةً وإذنًا منفصلًا قبل أي migration.
- **قيد CLI:** Prisma CLI يسمح بتحديد config خارجي عبر `--config` لتجاوز config المستودع. الـapproved runner يرفض هذه الوسائط، لكن كود المستودع لا يستطيع منع مسؤول الجهاز من تشغيل CLI/config خارجي اعتباطي. يلزم عزل نظام التشغيل والشبكة وصلاحيات DB staging-only.
- **أدوات SQL خارجية:** أوامر `mysql`/`mariadb` أو سكربتات shell اعتباطية لا تمر عبر Prisma config. لم يوجد في المستودع entrypoint من هذا النوع للترحيل؛ يمنع استخدامها في الإجراء المعتمد إلى أن يوفر runner معزول/صلاحيات نظام تمنع الوصول إلى Production.
- **حماية الإنتاج:** package scripts وDocker startup لا يطبقان migration. Prisma config المستودع يرفض mutations وStudio بالكامل، حتى عند تزوير marker، ويشترط هوية staging لعمليات status/read-only. لا توجد حماية ممكنة من تشغيل executable اعتباطي بتهيئة خارجية على جهاز المطور.
- **مسار التطبيق:** لا يوجد runner لتطبيق SQL بعد. `prisma migrate deploy` يطبق كل migrations المعلقة ولا يمكن استخدامه لتطبيق ملف supplier وحده؛ supplier SQL خارج مجلد Prisma deploy. لا تشغّل `001_supplier_is_active.sql` أو `002_automation_rules.sql` حتى مراجعة migration path واعتماد المالك.

## B-017 — WhatsApp retention and durable delivery

- **الحالة:** INBOX_VERIFIED_ON_LOCAL_DEV / BLOCKED_OWNER_RETENTION_AND_STAGING_MIGRATION
- **المتوفر:** Independent message-content, delivery-metadata, and webhook-metadata redaction settings. Empty/unset values disable automatic redaction. Schema includes message/event dedupe, leases, attempt history and status receipts; migration 004 was applied manually to the local development DB only and the real inbound/local Inbox path was verified on 2026-12-26. Live sending disabled.
- **المطلوب:** owner must decide each retention duration; approve a versioned migration path and rollback for Staging after backup; validate migrated MySQL concurrency/leases/outbox statuses on isolated Staging. No retention period is invented or enabled by default.

## B-018 — Admin Staging browser verification

- **الحالة:** LOCAL_DEV_BROWSER_VERIFIED / STAGING_BLOCKED_CREDENTIAL_AND_SESSION
- **المطلوب:** Staging URL/schema/user/grants موثقة، حساب Admin اصطناعي وكلمة مرور عبر prompt مخفي أو secret manager، وHTTPS إذا كانت واجهة عامة. لا تخمين/إعادة تعيين. تم التحقق من Inbox الإداري محليًا على التطوير فقط.

## B-019 — Multi-tenancy migration and runtime isolation

- **الحالة:** PROPOSED_SQL_OFFLINE_ONLY / BLOCKED_APPROVAL_AND_STAGING
- **المنجز:** `prisma/proposed-migrations/005_multi_tenancy_foundation.sql` + rollback (60 جدولًا + `tenants` + `bagaza-legacy`)، و`005b_multi_tenancy_uniques.sql` + rollback (قيود unique مركبة + PK إعدادات المحادثات + `whatsapp_settings` لكل tenant)، وREADME بالتبعيات والمخاطر؛ `src/core/tenancy` لسياق AsyncLocalStorage؛ فحص `tid` الموقّع اختياريًا.
- **المطلوب:** اعتماد المالك لنموذج login/membership وصلاحيات platform admin؛ مراجعة SQL و`SHOW INDEX` وقرار `whatsapp_settings` المكرر؛ توفير Staging معزول ونسخة backup/restore؛ ثم تطبيق 005/005b حسب الإجراء المعتمد واختبار العزل الحقيقي على MySQL.
- **غير منجز/محظور:** لم يُنفذ أي SQL أو اتصال DB؛ لا يوجد إصدار `tid` من login ولا ربط tenant في routes/services/workers؛ لا composite FKs لضمان تطابق tenant بين الجداول؛ اختبارات العزل الحقيقية على MySQL غير ممكنة قبل الاعتماد.

## B-020 — Per-tenant WhatsApp credentials, routing, media and retention

- **الحالة:** DESIGN_GAP + OFFLINE_HELPERS_TESTED / BLOCKED_OWNER_POLICY_AND_SCHEMA_APPROVAL
- **المطلوب:** اعتماد تصميم جداول اتصالات WhatsApp لكل tenant (WABA/phone/connection) وإدارة مفاتيح التشفير/rotation؛ سياسة media storage وretention صريحة؛ ثم ربط Webhook routing وInbox/Outbox/worker بالـtenant. لا يُستخدم هاتف المرسل لاختيار الـtenant.
- **المنجز offline فقط (Batch 3):** `src/core/security/credential-cipher.ts` (AES-256-GCM مرتبط بـtenant/purpose، v1، keyring/rotation، أخطاء آمنة)؛ `src/domains/whatsapp/services/webhook-routing.ts` (توجيه بـWABA+phoneNumberId ورفض الغموض/التعطيل)؛ `media-policy.ts` (MIME/حجم/توقيع بايتات/تحقق رابط Meta)؛ `retention-policy.ts` (تحقق أيام/cutoff وإعادة استخدامه في retention service)؛ 23 اختبارًا جديدًا و**42 ملفًا / 383 اختبارًا** ناجحًا offline.
- **غير منجز/محظور:** التهيئة الحالية env-global ولا ربط للوحدات بـenv/DB/routes/workers؛ لا جدول تخزين مشفر/versioned للcredentials ولا إجراء key management؛ لا media download/storage/preview/audit؛ لا فترة retention معتمدة ولا حذف تلقائي؛ لم يُنفذ أي SQL/اتصال DB أو اختبار MySQL/Staging.
