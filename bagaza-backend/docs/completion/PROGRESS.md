# BAGAZA — Progress Log

> آخر نقطة وصل إليها التنفيذ. يُحدَّث بعد كل وحدة عمل.

## الإنتاجية والأساس متعدد المستأجرين — Batch 3 (2026-12-26)

- [x] `src/core/security/credential-cipher.ts`: تشفير AES-256-GCM بمغلف إصدار `v1` وkeyring صارم (مفتاح 32 بايت base64/خام)، AAD يربط tenant+purpose، IV عشوائي، rotation مع إبقاء المفاتيح القديمة للفك، ورفض tamper/base64url غير القياسي بأخطاء آمنة بلا أسرار. **غير موصول بـenv/DB؛ لا تخزين credentials ولا تشفير بيانات حقيقية.**
- [x] `src/domains/whatsapp/services/webhook-routing.ts`: موجّه نقي يطابق `meta-cloud-api` بـ`wabaId` + `phoneNumberId` الرقميين فقط؛ نتائج `resolved`/`invalid_metadata`/`not_found`/`disabled`/`ambiguous`؛ لا يستخدم هاتف المرسل أو نص الرسالة؛ التكرار/البيانات التالفة fail-closed. **غير موصول بالـwebhook أو DB.**
- [x] `src/domains/whatsapp/services/media-policy.ts`: قائمة MIME مسموحة (JPEG/PNG/WebP/OGG/MPEG/M4A/MP4/PDF)، حد 16MiB افتراضي، sniff بتوقيع البايتات، مطابقة النوع المعلن مع المنزّل، وتحقق رابط وسائط Meta (HTTPS، منفذ افتراضي، بلا credentials، allowlist مضيف افتراضية `lookaside.fbsbx.com`). بلا fetch/تخزين/preview/حذف.
- [x] `src/domains/whatsapp/services/retention-policy.ts`: تطبيع والتحقق من 1–36500 يومًا (غير المحدد = إبقاء) وcutoff؛ إعادة استخدامها في `retention.service.ts` دون تغيير السلوك الاختياري أو تفعيل حذف تلقائي.
- [x] اختبارات جديدة: `tenant-credential-cipher`، `whatsapp-webhook-routing`، `whatsapp-media-policy`، `whatsapp-retention-policy` (23 اختبارًا). التحقق: Build/Lint/SPA syntax PASS، Vitest **42 ملفًا / 383 اختبارًا** PASS، `git diff --check` PASS (CRLF فقط). لا DB/اتصال/SQL/سر/إرسال/commit/push/deploy.
- [ ] المتبقي والمحظور: ربط الوحدات بـenv/DB/routes/workers يتطلب اعتماد schema الجداول الجديدة والهوية/key management وretention/media storage وStaging backup/restore؛ لا اختبار MySQL/Staging/Meta حي.

## الإنتاجية والأساس متعدد المستأجرين — Batch 2 (2026-12-26)

- [x] مقترح `005_multi_tenancy_foundation.sql` + rollback: جدول `tenants` وسجل حتمي `bagaza-legacy` / `BAGAZA Legacy`، عمود `tenant_id` فهرس/backfill ثم NOT NULL + FK لكل الجداول الستين المملوكة للمستأجر، مع استثناء 4 جداول بنية تحتية. **غير مطبق.**
- [x] مقترح `005b_multi_tenancy_uniques.sql` + rollback: مفتاح مركب `(tenant_id, ...)` للهويات والأرقام والمفاتيح القابلة للتكرار، PK مركب `conversation_settings(tenant_id, key)`، قيد `whatsapp_settings` لكل tenant مع preflight للصفوف المكررة، وإبقاء مفاتيح callback/provider/العلاقات المرتبطة بمفاتيح أب عالمية عالميةً عمدًا. **غير مطبق.**
- [x] تحديث `prisma/proposed-migrations/README.md` بالتبعيات (002/004)، آلية apply، مخاطر MySQL DDL غير المعاملاتية، وحدود rollback.
- [x] `src/core/tenancy/context.ts` + `index.ts`: سياق AsyncLocalStorage، تحقق bigint موجب، `tenantWhere`/`tenantData`/`assertTenantOwnership`، وأخطاء عزل آمنة. وفحص `tid` الموقّع اختياريًا في `verifyAccessToken` (لا يُصدر من login ولا membership بعد).
- [x] اختبارات جديدة: `tenant-context.test.ts`، `tenant-migration-proposal.test.ts`، وتوسيع `auth-service.test.ts`. التحقق: Build/Lint/SPA syntax PASS، Vitest **38 ملفًا / 360 اختبارًا** PASS، `git diff --check` PASS (CRLF فقط). لا DB/اتصال/migration/تطبيق SQL/إرسال/commit/push/deploy.
- [ ] المتبقي: اعتماد المالك ونموذج login/membership وفحص MySQL المعزول وbackup/restore قبل تطبيق أي SQL؛ ثم ربط `tenant_id` والحراسات والخدمات والworkers واختبارات العزل الحقيقية. SQL/قيود العلاقات المركبة لم تُختبر على MySQL.
- [ ] الخطوة الآمنة التالية: وحدات offline لـcipher مفاتيح WhatsApp المرتبطة بالـtenant مع rotation، وموجّه webhook→tenant (بدون الاعتماد على هاتف المرسل)، وسياسة media/retention، مع اختباراتها.

## الإنتاجية والأساس متعدد المستأجرين — Batch 1 (2026-12-26)

- [x] خطة تنفيذ مرتبطة بالملفات: `EXECUTION-PLAN.md`، وخريطة فجوات التعدد: `TENANCY-GAP-MAP.md` (64 موديل، صفر `tenant_id`)، وسجل تنفيذ `IMPLEMENTATION-PROGRESS.md`، ومسودة `PRODUCTION-READINESS-MASTER-REPORT.md`.
- [x] سياسة إعدادات إنتاج fail-closed في `production-policy.ts` + `env.ts`: رفض JWT ضعيف/افتراضي، رفض CORS بنجمة أو غير HTTPS أو بصيغة خاطئة، ورفض تفعيل الإرسال الحي (`WHATSAPP_LIVE_SEND_ENABLED`) دون مزود Meta وعلم مفعّل وتوكن ورقم هاتف. إضافة `TRUST_PROXY=false` افتراضيًا.
- [x] حماية `/metrics`: مقارنة توكن ثابتة الزمن، إخفاء 404 في الإنتاج عند غياب `METRICS_TOKEN`، `no-store`، 503 آمن عند فشل DB، ومقاييس dead-letter/outbox.
- [x] readiness `/ready` مع 503 عند تعطل DB وبدون تفاصيل خطأ؛ إبقاء `/health` كما هو.
- [x] سجلات آمنة: `safe-error.ts` يستخرج الاسم/الكود فقط، `error-handler.ts` لا يسجل كائن الخطأ الخام، وpino redaction للمصادقة/الكوكيز/التوكنات/كلمات المرور/روابط DB.
- [x] `server.ts` و`whatsapp-worker.ts`: إيقاف رشيق بمهلة 10ث، خروج إجباري عند إشارة ثانية، `SIGBREAK` لويندوز، heartbeat منظم كل 30ث، وعزل فشل inbox/outbox/retention.
- [x] تحصين الملفات الثابتة `/uploads`: امتدادات صور فقط، رفض traversal وdotfiles، وترويسات `nosniff`/sandbox/CORP.
- [x] `POST /auth/change-password` مع تحقق كلمة المرور الحالية، bcrypt 12، إبطال الجلسات الأخرى، audit بلا أسرار، وrate limit.
- [x] `ecosystem.config.cjs`: `min_uptime` وbackoff و`kill_timeout`؛ تحديث `.env.example`.
- [x] اختبارات جديدة: production-policy، metrics-access، readiness، logging-safety، auth-change-password، worker-lifecycle، وتوسيع cors-policy/auth-security. النتيجة: Build/Lint/SPA syntax PASS و**36 ملفًا / 348 اختبارًا** PASS و`git diff --check` PASS (تحذيرات CRLF فقط).
- [ ] لم يُنفذ أي اتصال DB/migration/SQL، لا تدوير مفاتيح، لا إرسال WhatsApp حقيقي، لا وصول Staging/Production، لا commit/push/deploy.
- [ ] التالي: تجهيز مقترح migration 005 متعدد المستأجرين (غير مطبق) ووحدة سياق tenant واختبارات عزل دون لمس قاعدة البيانات.

## استقبال WhatsApp الحقيقي وإصلاح التحقق — 2026-12-26

- [x] تحقق حقيقي من Meta Cloud API على جهاز التطوير: webhook موقع عبر Cloudflare Quick Tunnel مؤقت → `whatsapp_events` → `bagaza-worker` → محادثة `#3` ورسالة واردة داخل Inbox العربي. فتح المحادثة سجّل `whatsapp.thread.read` في سجل التدقيق.
- [x] Migration `004_whatsapp_inbox_outbox` مطبّق يدويًا على قاعدة التطوير المحلية فقط (غير موجود في `_prisma_migrations` وخارج `prisma/migrations/`)؛ حُدّث رأسه ليحذر من إعادة التشغيل. لا تطبيق على Staging/Production.
- [x] `bagaza-worker` يعمل عبر PM2 باسمه الصحيح، مع `import 'dotenv/config'` وإزالة فحص هوية migration القديم؛ المعالجة الواردة تعمل والإرسال الحقيقي معطّل. سُجلت إعادة تشغيل متقطعة بسبب SIGINT من الكونسول مع تعافٍ تلقائي؛ التشغيل الإنتاجي يحتاج خدمة/حاوية مُدارة.
- [x] تقوية normalizer للتحقق من WABA/phone ID وتجاهل العناصر غير المطابقة أو التالفة دون كسر الدفعة، وإرجاع `200` مع عدّادات `accepted/ignored`، واختبارات حديثة/مكررة، وخيارات transactions، ومنع تراجع timestamps.
- [x] إصلاح اختبارات Supplier confirmation المعتمدة على التاريخ بحقن `now`، والتحقق النهائي: Build/Lint/SPA syntax ناجحة و**30 ملفًا / 326 اختبارًا** ناجحًا.
- [ ] مطلوب خارجيًا: تدوير App Secret المكشوف، إضافة `WHATSAPP_META_ACCESS_TOKEN`، اعتماد migration 004 في مسار versioned، توفير Staging + backup/restore + HTTPS دائم، قوالب معتمدة، قرارات retention، ثم اختبار إرسال حقيقي بالعلم `WHATSAPP_LIVE_SEND_ENABLED=false` حتى الاعتماد.
- [x] تحديث الأدلة الحالية (checklist/operations/setup guide/Meta integration/architecture/security review/completion checkpoints) لتفصل بين المنجز محليًا والمتبقي.

## Durable WhatsApp inbox/outbox — 2026-12-16

- [x] أضفت مسار Meta عامًا `GET/POST /webhooks/whatsapp`: تحدي التحقق، فحص `X-Hub-Signature-256` على raw body، حد 256 KiB، rate limit، وتطبيع الحقول المطلوبة فقط بعد نجاح التوقيع.
- [x] أضفت صندوق وارد دائم في `whatsapp_events` بمفتاح SHA-256 فريد، `createMany(skipDuplicates)`، lease مؤقت، مقارنة attempts، backoff محدود، و`dead` بعد 8 محاولات؛ لا يُستدعى `handleInbound` من الويب هوك الحقيقي.
- [x] أضفت محادثات `whatsapp_threads` وروابط الطلبات `whatsapp_thread_orders`، حفظ الرسائل الواردة مرة واحدة بـ`provider_message_id`، عداد unread، ومطابقة عميل واحدة فقط بالهاتف الدولي المطابق؛ التطابق الغامض يبقى غير مرتبط.
- [x] أعدت بناء outbox: مفاتيح idempotency حتمية لأحداث الطلب (`order-status:<orderId>:<status>`)، claim بـlease، سجل محاولات، retry للرفض المؤكد فقط، `unknown` للنتائج الغامضة/الlease المنتهي، والحالة `accepted` بعد HTTP 2xx وليس `sent`/`delivered`.
- [x] أضفت معالجة receipts (sent/delivered/read/failed) مع منع التراجع الزمني أو خفض delivered/read إلى failed، وربط الحالة بالرسالة عبر `provider_message_id`.
- [x] أضفت APIs محمية للمحادثات والردود/القوالب/القراءة/ربط العميل/إنشاء طلب COD يدوي/retry، مع audit مختصر لا يحتوي نص الرسالة أو الهاتف الكامل، وصلاحيات route قائمة.
- [x] أضفت واجهة واتساب عربية RTL داخل الـSPA الحالية: قائمة محادثات، فقاعات/حالات، بحث، رد نصي/قالب، ربط عميل، إنشاء طلب يدوي، وحالة delivery.
- [x] أضفت worker آمن: يفشل مغلقًا دون هوية Staging، يعالج الوارد دائمًا عند تفعيل Meta، ولا يصرف outbox إلا عند تفعيل الإرسال الحي صراحةً مع اكتمال مزود Meta.
- [x] أضفت retention قابلًا للضبط بثلاث فترات منفصلة، لا يعمل افتراضيًا، ويعتمد markers (`content_redacted_at`, `delivery_redacted_at`, `redacted_at`) بدل حذف المحادثات/الأحداث.
- [x] أضفت Prisma schema + proposal `004_whatsapp_inbox_outbox.sql` وrollback + مراجعة index/FK/idempotency/rollback limitations + schema tests. **لم يُطبق أي migration.**
- [x] التحقق النهائي: Build وLint PASS؛ Vitest **29 ملفًا / 296 اختبارًا**؛ Prisma validate/generate بعنوان loopback اصطناعي دون اتصال؛ SPA syntax؛ `git diff --check` PASS. اختبارات المزود mock/fake-fetch فقط وليست اختبار Meta حقيقيًا.
- [ ] 004 ما زال proposal فقط؛ يلزم قرار المالك وفترة retention لكل فئة ومراجعة rollback ثم مسار Staging مفرد آمن.
- [ ] لا اتصال Staging، لا Meta credentials/WABA/templates/HTTPS callback، لا رسالة حقيقية، ولا browser session موثّق؛ live sending disabled.

## Supplier confirmation link — 2026-12-12

- [x] أضفت صفحة عامة RTL على `/supplier-confirm/#<token>` وAPI lookup/respond بدون جلسة إدارة.
- [x] الرابط 128-bit token في fragment (لا يصل للسيرفر في طلب الصفحة)، lookup/respond عبر POST body فقط، مع `no-store`/`noindex`/`no-referrer`.
- [x] الرد يُحسم بـcompare-and-set على `response: null`؛ الرد المكرر/المتوازي يُرفض، والطلب ينتقل إلى `awaiting_admin`.
- [x] صلاحية الرابط عبر `SUPPLIER_CONFIRMATION_TTL_HOURS` (افتراضي 168، حد أقصى 720)، وrate limit 20 lookup / 10 respond في الدقيقة لكل IP.
- [x] الاستجابة العامة تعرض رقم الطلب واسم المورد والأصناف (لون/مقاس/كمية) فقط؛ لا اسم/هاتف/عنوان عميل ولا أسعار أو تكاليف.
- [x] audit `order.supplier_response.public` لا يحتوي token ولا نص الملاحظة؛ وشاشة الطلب الإدارية تعرض رابطًا قابلًا للنسخ.
- [x] حمولات الطلب العامة لا تتضمن `token` إطلاقًا؛ الرابط يُجلب فقط من `GET /orders/:id/supplier-link` بصلاحية `orders.supplier` (404/410 عند عدم وجود تأكيد معلّق أو انتهائه)، مع اختبارات عزل/صلاحيات.
- [x] شددت تحقق `confirmed_price`/`confirmed_qty` في مسار الإدارة والمسار العام (قيم سالبة/غير رقمية/طويلة مرفوضة) بدل تحويل السعر غير الصالح إلى null بصمت.
- [x] اختبارات جديدة: `supplier-confirmation.test.ts` و`supplier-confirmation-routes.test.ts` و`orders-supplier-token.test.ts` وتغطية صلاحية route (إجمالي الدفعة 21 اختبارًا جديدًا).
- [x] تحقق: Build/Lint PASS، **24 ملفًا / 266 اختبارًا**، SPA/public-page syntax PASS، `git diff --check` exit 0.
- [ ] يبقى اختبار الصفحة في متصفح حقيقي على Staging مع DB مطبّقة؛ لا DB/browser test في هذه الدفعة.

## Readiness + official Meta WhatsApp preparation — 2026-12-12

- [x] راجعت حالة Git الحالية وحافظت على كل الملفات المعدلة/غير المتعقبة الموجودة.
- [x] عززت حارس staging: exact host/port/schema/user, URL aliases, URL-encoded username, IPv4/IPv6 normalization, denylist, dotenv/preload checks, explicit runner markers.
- [x] أضفت runner للـread-only Staging preflight/status فقط؛ لا SQL-apply/migration command متاح.
- [x] أضفت preflight read-only لهوية MySQL والخادم والمستخدم والمنح والإصدار وسجل `_prisma_migrations`؛ **لم يتم تشغيله**.
- [x] أغلقت `db:seed` وغيّرت seed كي لا يطبع كلمة مرور؛ أوقفت `db-inspect` و`snapshot-data` لأن الأول كان بلا حارس والثاني يصدّر PII.
- [x] أزلت قبول كلمات المرور كوسائط CLI من smoke-auth/admin، وجعلت smoke scripts تتحقق من Staging أولًا وتعطل dotenv غير المحدد عند استيراد التطبيق.
- [x] راجعت Compose: loopback-only، volume فريد مطلوب، healthcheck لا يضع DB password في argv.
- [x] أضفت provider-independent Meta adapter/normalizer/HMAC/challenge/mock، وأبقيت Meta provider disabled.
- [x] عطلت Baileys غير الرسمي، وامتنعت mock عن تصريف queues أو إدراج رسالة كأنها وصلت. حظرت simulate في Production وميّزت الردود المحاكاة عن sent.
- [x] أضفت تدقيق queue يدوي minimal بدون نص الرسالة أو رقم الهاتف الكامل.
- [x] أضفت `WORKFLOW-READINESS-AUDIT.md`, `MIGRATION-SECURITY.md`, `STAGING-PROVISIONING.md`, `WHATSAPP-META-INTEGRATION.md`, `WHATSAPP-SETUP-CHECKLIST.md`.
- [x] التحقق النهائي: build وlint نجحا؛ Vitest **21 ملفًا / 245 اختبارًا**؛ SPA syntax؛ Prisma validate وgenerate بعنوان اصطناعي loopback؛ diff check بلا أخطاء whitespace.
- [ ] Staging/browser/Meta live verification محظور حتى توفير هوية/اعتمادات وbackup/restore؛ لم تُنفذ أي migrations أو DB operations.
- **التالي:** لا تشغّل supplier/automation SQL. على مسؤول Staging توفير host/port/schema/user والـdenylist عبر إعداد محمي، وإثبات staging-only grants وbackup/restore drill؛ بعدها نفّذ read-only preflight فقط. لا يوجد حاليًا مسار تطبيق migration مفرد آمن.

## بوابة migration — 2026-12-12

- [x] بوابة مركزية fail-closed في `prisma.config.js`؛ لا اتصال ولا طباعة URLs/secrets.
- [x] تشترط عمليات status/preflight environment=`STAGING`، MySQL، host/port/schema وDB user معتمدين، URLs متطابقة، denylist صحيحة، وstaging-only credential attestation؛ لا تحتاج approval flag لأنها read-only.
- [x] تغطي Prisma `migrate`, `db push/pull/execute/seed`, و`studio` عند استخدام config المشروع.
- [x] يسمح `migrate diff` فقط عندما يحدد كلا المصدرين Prisma schema file؛ مصادر config/URL تظل gated.
- [x] أزيل dotenv الضمني من Prisma config وseed؛ يمنع التعارض وproduction URL aliases وتهيئة dotenv المسبقة.
- [x] npm mutation/Studio/seed scripts معطلة، Docker startup migration معطل، وseed المباشر مرفوض دائمًا.
- [x] `prisma.config.js` يُنسخ لصورة Docker runtime حتى لا تفقد أوامر CLI الحارس.
- [x] اختبار adversarial يثبت رفض `migrate deploy` حتى مع staging identity وrunner marker مزوّر؛ project config يرفض mutations وStudio unconditional.
- [x] أعدت توليد supplier SQL من schema-file diff مع حذف supplier activation مؤقتًا؛ الأعمدة والـdefaults والفهرس تطابق proposal. قرأت rollback ولم أنفذه.
- [ ] أوامر Prisma مع `--config` خارجي وSQL clients يدوية خارج حدود config المشروع؛ لا يمكن للمستودع منع مسؤول الجهاز من تشغيلها. العزل وصلاحيات MySQL staging-only لازمة.
- [ ] لا migration، DB connection، commit/push/deploy جرى في هذه الجولة.

## الحالة الحالية — 2026-12-12

- **المرحلة:** Batch 10 — Centralized Prisma migration safety gate.
- **آخر نتيجة:** بوابة config واختبارات gate/entrypoints 11/11 PASS؛ suite **19/224** PASS؛ build/lint/Prisma validate/generate PASS؛ SQL supplier proposal طابق Prisma schema diff دون DB. لا اتصال/SQL/migration.
- **المهمة التالية:** Staging provisioning مع credentials مخصصة، host/schema موثقين، production denylist وbackup/restore مجرّب؛ ثم إنشاء runner محكوم. alternate `--config` workflow غير مدعوم ومعطل. Migration automation مستثناة.

## Staging migration preflight — 2026-12-12

- [x] قراءة `001_supplier_is_active.sql` وملف rollback؛ لا ملف أو أمر migration شُغّل.
- [x] مقارنة الأعمدة والفهرس ودلالات default مع موديل `suppliers`: `is_active BOOLEAN NOT NULL DEFAULT true`، و`updated_at DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0)`، والفهرس غير الفريد `idx_suppliers_is_active`.
- [x] التحقق من وجود Compose يربط المنفذ بـ`127.0.0.1` وحجم مستقل باسم `bagaza_mysql_staging`؛ هذا تعريف عزل محلي فقط وليس إثباتًا أن خدمة أو backup موجودان.
- [x] التحقق من guard الخاص بـ`smoke-commerce.ts` عبر الاختبارات: 6/6 PASS؛ هذا لا يحمي أوامر Prisma CLI المباشرة.
- [x] مراجعة `prisma.config.js` و`package.json`: `prisma:deploy` يطلق `prisma migrate deploy` دون فحص Staging/denylist، لذلك لم يُشغل.
- [x] `npx prisma validate`: PASS، schema-only ولا اتصال DB.
- [ ] تحقق عنوان/مضيف/schema/هوية Staging: BLOCKED، كل متغيرات الهوية/URL المطلوبة غائبة؛ لم تُقرأ قيم `.env` ولم يتم الاتصال.
- [ ] تحقق النسخة الاحتياطية واستعادة فعلية معزولة: BLOCKED؛ الموجود في الوثائق snapshot قديم ولا يقدم إثباتًا لـStaging أو restore حديث.
- [ ] Docker وMySQL client: غير متاحين في PATH.
- [ ] migration، DB/API/UI verification: NOT RUN؛ لا staging credentials ولا synthetic fixture متحقق منه، ومسار Prisma الحالي لا يفرض staging guard.
- [x] لا اتصال Production أو Staging، ولا تعديل بيانات، ولا migration، ولا commit/push/deploy.

## ما اكتمل سابقًا

- [x] Settings/WhatsApp settings/Audit APIs وشاشاتها.
- [x] Audit للمستخدمين والطلبات والمدفوعات والتسويات والموردين والتوصيل والفواتير.
- [x] Finance trial balance مع اكتشاف مراجع غير متوازنة.
- [x] Analytics conversion من محادثات WhatsApp والطلبات.
- [x] CORS production allowlist، دفع COD enforcement، حساب COD المتبقي.
- [x] AI image-job file persistence لنسخة واحدة، دون DB migration.
- [x] أدوات الإدارة وتقارير الموردين/المندوبين، وتحسينات المورد والمندوب.
- [x] Staging smoke guard: staging URL/host/schema، production denylist، password prompt مخفي؛ smoke نفسه لم يُشغل.

## Supplier Activation — عمل هذه الجولة

- [x] أضيف `is_active` و`updated_at` وفهرس الحالة إلى Prisma model.
- [x] API status filter (`active`, `inactive`, `all`) والافتراضي `all`.
- [x] رفض إنشاء supplier order أو product link جديد عند inactive.
- [x] conditional update داخل transaction لتسلسل الإنشاء مع deactivation.
- [x] الحفاظ على استعراض المورد وسجلاته وأوامره المفتوحة، والسماح بسداد المتبقي عليها.
- [x] Admin UI يعرض الحالة والفلتر والتبديل؛ الصلاحية `suppliers.manage` فقط.
- [x] تدقيق التفعيل والتعطيل.
- [x] اختبارات: inactive reject، active allow، open-order payment، التاريخ المالي، audit، unauthorized 403.
- [x] Migration وrollback SQL مقترحان فقط؛ لا تطبيق.

## Automation — تصميم ومخطط فقط

- [x] توضيح event receipt revision snapshot، ذرية fan-out، وفصل delivery attempts عن execution attempts.
- [x] توضيح pause generation، partial failure/retry، WhatsApp idempotency/reconciliation وPII retention.
- [x] Prisma models للجداول `automation_rules`, `automation_events`, `automation_runs` مع indexes/constraints/leases.
- [x] SQL وrollback مقترحان.
- [ ] لا publisher أو worker أو API/UI أو runtime tests بعد.

## نتائج التحقق

- [x] `npm run build`, `npm run lint`.
- [x] `npx vitest run --maxWorkers=1`: **18 files / 213 tests PASS**.
- [x] `node --check public/admin/app.js`.
- [x] `npx prisma validate`, `npx prisma generate`.
- [x] `git diff --check`؛ تنبيهات line endings فقط.
- [ ] Browser QA وDB smoke ينتظران Staging معزولًا وبيانات اعتماد اصطناعية.
- [ ] Docker/MySQL غير متاحين في بيئة التنفيذ هذه.

## القيود التي يجب الحفاظ عليها

لا migrations، لا اتصال Production، لا تعديل بيانات Production، لا commit/push/deploy. SQL proposals لا تُطبق حتى موافقة المالك؛ راجع `BLOCKERS.md` و`CURRENT_TASK.md`.
