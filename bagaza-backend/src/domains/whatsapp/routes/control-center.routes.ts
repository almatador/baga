import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { writeAudit } from '../../../core/audit/index.js';
import { prisma } from '../../../core/database/index.js';
import { AppError } from '../../../core/errors/app-error.js';
import {
  badRequest,
  conflict,
  forbidden,
  idParamSchema,
  notFound,
  pageArgs,
  paginationSchema,
  sendOk,
  toInputJson,
} from '../../../core/http/route-utils.js';
import { normalizeMetaPhone } from '../providers/meta-cloud-api.js';
import {
  approvedTemplatesFromEnv,
  isWithinWhatsAppServiceWindow,
} from '../services/outbox.service.js';
import {
  automationSettingsView,
} from '../services/control-center.service.js';
import {
  buildTemplateCatalog,
  defaultBusinessHours,
  envPresence,
  isValidTimezone,
  KEYWORD_MATCH_TYPES,
  KEYWORD_REPLY_TYPES,
  liveSendEnabled,
  normalizeBusinessHours,
  normalizeTemplateStatus,
  ORDER_STATUS_TEMPLATE_KEYS,
  precheckMedia,
  TEMPLATE_STATUSES,
  workerHealthStatus,
  type BusinessHourDay,
} from '../services/control-center.policy.js';

const templateNameSchema = z.string().trim().regex(/^[a-z0-9_]{1,512}$/);
const templateLanguageSchema = z.string().trim().regex(/^[a-z]{2,3}_[A-Z]{2,4}$/);
const timeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

const quickReplySchema = z.object({
  title: z.string().trim().min(1).max(120),
  category: z.string().trim().min(1).max(40).optional(),
  body: z.string().trim().min(1).max(4096),
  sort_order: z.number().int().min(-100000).max(100000).optional(),
  is_active: z.boolean().optional(),
}).strict();
const quickReplyUpdateSchema = quickReplySchema.partial();

const noteSchema = z.object({
  body: z.string().trim().min(1).max(2000),
}).strict();

const threadStatusSchema = z.object({
  status: z.enum(['open', 'closed']),
}).strict();

const createCustomerSchema = z.object({
  name: z.string().trim().min(1).max(100),
  phone: z.string().trim().min(5).max(30).optional(),
}).strict();

const attachmentSchema = z.object({
  mime_type: z.string().trim().min(1).max(100),
  size_bytes: z.number().int().min(0).max(64 * 1024 * 1024),
  caption: z.string().trim().max(1000).optional().nullable(),
}).strict();

const businessHourSchema = z.object({
  day: z.number().int().min(0).max(6),
  enabled: z.boolean(),
  open: timeSchema,
  close: timeSchema,
}).strict();

const businessHoursSchema = z
  .array(businessHourSchema)
  .min(1)
  .max(7)
  .superRefine((days, ctx) => {
    const seen = new Set<number>();
    for (const day of days) {
      if (seen.has(day.day)) {
        ctx.addIssue({ code: 'custom', message: 'Duplicate business-hours day' });
        return;
      }
      seen.add(day.day);
      if (day.close <= day.open) {
        ctx.addIssue({ code: 'custom', message: 'closing time must be after opening time' });
        return;
      }
    }
  });

const automationSettingsSchema = z.object({
  welcome_enabled: z.boolean().optional(),
  welcome_message: z.string().trim().max(4096).nullable().optional(),
  out_of_hours_enabled: z.boolean().optional(),
  out_of_hours_message: z.string().trim().max(4096).nullable().optional(),
  business_hours: businessHoursSchema.optional(),
  timezone: z.string().trim().min(1).max(64).refine(isValidTimezone, 'Invalid timezone').optional(),
  order_status_notifications_enabled: z.boolean().optional(),
}).strict().refine((value) => Object.keys(value).length > 0, 'At least one setting is required');

const keywordTriggerFields = z.object({
  keyword: z.string().trim().min(1).max(100),
  match_type: z.enum(KEYWORD_MATCH_TYPES),
  reply_type: z.enum(KEYWORD_REPLY_TYPES),
  reply_text: z.string().trim().max(4096).nullable().optional(),
  template_name: templateNameSchema.nullable().optional(),
  template_language: templateLanguageSchema.nullable().optional(),
  is_active: z.boolean(),
  priority: z.number().int().min(-1000).max(1000),
}).strict();

const keywordTriggerCreateSchema = z.object({
  keyword: z.string().trim().min(1).max(100),
  match_type: z.enum(KEYWORD_MATCH_TYPES).default('contains'),
  reply_type: z.enum(KEYWORD_REPLY_TYPES).default('text'),
  reply_text: z.string().trim().max(4096).nullable().optional(),
  template_name: templateNameSchema.nullable().optional(),
  template_language: templateLanguageSchema.nullable().optional(),
  is_active: z.boolean().default(true),
  priority: z.number().int().min(-1000).max(1000).default(0),
}).strict();
const keywordTriggerUpdateSchema = keywordTriggerFields.partial();

const statusMappingsSchema = z.object({
  mappings: z
    .array(z.object({
      status_key: z.enum(ORDER_STATUS_TEMPLATE_KEYS),
      template_id: z.number().int().positive().nullable(),
    }).strict())
    .min(1)
    .max(ORDER_STATUS_TEMPLATE_KEYS.length)
    .superRefine((mappings, ctx) => {
      const seen = new Set<string>();
      for (const mapping of mappings) {
        if (seen.has(mapping.status_key)) {
          ctx.addIssue({ code: 'custom', message: 'Duplicate status_key mapping' });
          return;
        }
        seen.add(mapping.status_key);
      }
    }),
}).strict();

const templateTestSendSchema = z.object({
  thread_id: z.number().int().positive(),
  name: templateNameSchema,
  language: templateLanguageSchema,
  components: z.array(z.record(z.string(), z.unknown())).max(10).optional(),
  idempotency_key: z.string().trim().min(8).max(80).optional(),
}).strict();

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002';
}

function isSchemaNotReady(error: unknown): boolean {
  return (
    typeof error === 'object'
    && error !== null
    && 'code' in error
    && (error.code === 'P2021' || error.code === 'P2022')
  );
}

function sameMetaPhone(left: string, right: string): boolean {
  try {
    return normalizeMetaPhone(left) === normalizeMetaPhone(right);
  } catch {
    return false;
  }
}

function actorId(request: FastifyRequest): bigint | null {
  return request.auth?.userId ?? null;
}

function requirePermission(request: FastifyRequest, permission: string) {
  if (!request.auth?.permissions.includes(permission)) forbidden();
}

async function safeQuery<T>(run: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await run();
  } catch {
    return fallback;
  }
}

async function ensureThreadExists(threadId: number) {
  const thread = await prisma.whatsapp_threads.findUnique({
    where: { id: threadId },
    select: { id: true },
  });
  if (!thread) notFound('WhatsApp conversation not found');
}

function validateTriggerShape(input: {
  reply_type: string;
  reply_text?: string | null;
  template_name?: string | null;
  template_language?: string | null;
}) {
  if (input.reply_type === 'text') {
    if (!input.reply_text?.trim()) badRequest('reply_text is required for text keyword triggers.');
    return;
  }
  if (!input.template_name || !input.template_language) {
    badRequest('template_name and template_language are required for template keyword triggers.');
  }
}

function normalizedTriggerData(input: {
  reply_type: string;
  reply_text?: string | null;
  template_name?: string | null;
  template_language?: string | null;
}) {
  if (input.reply_type === 'text') {
    return {
      reply_text: input.reply_text?.trim() ?? null,
      template_name: null,
      template_language: null,
    };
  }
  return {
    reply_text: null,
    template_name: input.template_name ?? null,
    template_language: input.template_language ?? null,
  };
}

export async function registerWhatsappControlCenterRoutes(app: FastifyInstance) {
  // ── Quick replies CRUD ────────────────────────────────────────────────
  app.get('/quick-replies', async (request, reply) => {
    const query = paginationSchema.extend({ active: z.enum(['true', 'false']).optional() }).parse(request.query);
    const where = query.active === 'true'
      ? { is_active: true }
      : query.active === 'false'
        ? { is_active: false }
        : {};
    const [items, total] = await prisma.$transaction([
      prisma.whatsapp_quick_replies.findMany({
        where,
        orderBy: [{ sort_order: 'asc' }, { id: 'asc' }],
        ...pageArgs(query.page, query.limit),
      }),
      prisma.whatsapp_quick_replies.count({ where }),
    ]);
    return sendOk(reply, { items, total, page: query.page, limit: query.limit });
  });

  app.post('/quick-replies', async (request, reply) => {
    const body = quickReplySchema.parse(request.body);
    const row = await prisma.whatsapp_quick_replies.create({
      data: {
        title: body.title,
        category: body.category ?? 'general',
        body: body.body,
        sort_order: body.sort_order ?? 0,
        is_active: body.is_active ?? true,
        created_by: actorId(request),
      },
    });
    await writeAudit(request, {
      action: 'whatsapp.quick_reply.created',
      entityType: 'whatsapp_quick_reply',
      entityId: row.id,
      details: { category: row.category, is_active: row.is_active },
    });
    return sendOk(reply, row, 201);
  });

  app.patch('/quick-replies/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const body = quickReplyUpdateSchema.parse(request.body);
    const row = await prisma.whatsapp_quick_replies.update({ where: { id }, data: body });
    await writeAudit(request, {
      action: 'whatsapp.quick_reply.updated',
      entityType: 'whatsapp_quick_reply',
      entityId: id,
      details: { fields: Object.keys(body) },
    });
    return sendOk(reply, row);
  });

  app.delete('/quick-replies/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const row = await prisma.whatsapp_quick_replies.delete({ where: { id } });
    await writeAudit(request, {
      action: 'whatsapp.quick_reply.deleted',
      entityType: 'whatsapp_quick_reply',
      entityId: id,
      details: { category: row.category },
    });
    return sendOk(reply, { id, deleted: true });
  });

  // ── Internal notes (never queued/sent) ────────────────────────────────
  app.get('/threads/:id/notes', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    await ensureThreadExists(id);
    const items = await prisma.whatsapp_internal_notes.findMany({
      where: { thread_id: id },
      orderBy: { created_at: 'desc' },
      take: 100,
      select: { id: true, thread_id: true, body: true, author_id: true, author_name: true, created_at: true },
    });
    return sendOk(reply, { items });
  });

  app.post('/threads/:id/notes', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const body = noteSchema.parse(request.body);
    await ensureThreadExists(id);
    const note = await prisma.whatsapp_internal_notes.create({
      data: {
        thread_id: id,
        author_id: actorId(request),
        body: body.body,
      },
      select: { id: true, thread_id: true, body: true, author_id: true, author_name: true, created_at: true },
    });
    await writeAudit(request, {
      action: 'whatsapp.note.created',
      entityType: 'whatsapp_internal_note',
      entityId: note.id,
      details: { thread_id: id, sent_to_whatsapp: false },
    });
    return sendOk(reply, note, 201);
  });

  app.delete('/threads/:id/notes/:noteId', async (request, reply) => {
    const params = z.object({
      id: z.coerce.number().int().positive(),
      noteId: z.coerce.number().int().positive(),
    }).parse(request.params);
    const result = await prisma.whatsapp_internal_notes.deleteMany({
      where: { id: params.noteId, thread_id: params.id },
    });
    if (result.count !== 1) notFound('Internal note not found');
    await writeAudit(request, {
      action: 'whatsapp.note.deleted',
      entityType: 'whatsapp_internal_note',
      entityId: params.noteId,
      details: { thread_id: params.id },
    });
    return sendOk(reply, { id: params.noteId, deleted: true });
  });

  // ── Thread open/closed ────────────────────────────────────────────────
  app.patch('/threads/:id/status', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const body = threadStatusSchema.parse(request.body);
    const thread = await prisma.whatsapp_threads.update({
      where: { id },
      data: { status: body.status },
      select: { id: true, status: true },
    });
    await writeAudit(request, {
      action: 'whatsapp.thread.status_changed',
      entityType: 'whatsapp_thread',
      entityId: id,
      details: { status: body.status },
    });
    return sendOk(reply, thread);
  });

  // ── Customer side panel ───────────────────────────────────────────────
  app.get('/threads/:id/customer-candidates', async (request, reply) => {
    requirePermission(request, 'customers.read');
    const { id } = idParamSchema.parse(request.params);
    const query = z.object({ q: z.string().trim().min(1).max(100) }).parse(request.query);
    const thread = await prisma.whatsapp_threads.findUnique({
      where: { id },
      select: { id: true, phone: true, customer_id: true },
    });
    if (!thread) notFound('WhatsApp conversation not found');
    const digits = query.q.replace(/\D/g, '');
    const phoneNeedle = digits.length >= 3 ? digits : query.q;
    const customers = await prisma.customers.findMany({
      where: {
        OR: [{ name: { contains: query.q } }, { phone: { contains: phoneNeedle } }],
      },
      orderBy: { id: 'desc' },
      take: 20,
      select: { id: true, name: true, phone: true, address: true },
    });
    return sendOk(reply, {
      items: customers.map((customer) => ({
        ...customer,
        phone_matches_thread: Boolean(thread.phone && sameMetaPhone(customer.phone, thread.phone)),
      })),
    });
  });

  app.post('/threads/:id/customer/create', async (request, reply) => {
    requirePermission(request, 'customers.create');
    const { id } = idParamSchema.parse(request.params);
    const body = createCustomerSchema.parse(request.body);
    const thread = await prisma.whatsapp_threads.findUnique({
      where: { id },
      select: { id: true, phone: true, customer_id: true },
    });
    if (!thread) notFound('WhatsApp conversation not found');
    if (thread.customer_id) conflict('This conversation is already linked to a customer.');
    if (!thread.phone) badRequest('This conversation has no individual recipient phone.');
    if (body.phone && !sameMetaPhone(body.phone, thread.phone)) {
      badRequest('The customer phone must exactly match this conversation phone.');
    }
    let phone: string;
    try {
      phone = normalizeMetaPhone(thread.phone);
    } catch {
      badRequest('This conversation phone is not a valid international WhatsApp number.');
    }
    const existing = await prisma.customers.findUnique({ where: { phone }, select: { id: true } });
    if (existing) {
      conflict('A customer with this phone already exists. Link the existing customer instead.');
    }
    const customer = await prisma.$transaction(async (tx) => {
      const created = await tx.customers.create({
        data: {
          name: body.name,
          phone,
          source: 'whatsapp',
          last_interaction: new Date(),
        },
        select: { id: true, name: true, phone: true },
      });
      const linked = await tx.whatsapp_threads.updateMany({
        where: { id, customer_id: null },
        data: { customer_id: created.id },
      });
      if (linked.count !== 1) {
        conflict('This conversation was linked to a customer by another operator.');
      }
      return created;
    });
    await writeAudit(request, {
      action: 'whatsapp.thread.customer_created',
      entityType: 'whatsapp_thread',
      entityId: id,
      details: { customer_id: customer.id },
    });
    return sendOk(reply, { thread_id: id, customer }, 201);
  });

  // ── Attachment media-policy pre-check (metadata only) ────────────────
  app.post('/threads/:id/attachments', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const body = attachmentSchema.parse(request.body);
    const thread = await prisma.whatsapp_threads.findUnique({
      where: { id },
      select: { id: true, phone: true, customer_id: true, last_inbound_at: true },
    });
    if (!thread) notFound('WhatsApp conversation not found');
    if (!thread.phone) badRequest('This conversation has no individual recipient.');
    if (!isWithinWhatsAppServiceWindow(thread.last_inbound_at)) {
      conflict('Free-form attachments are available only within 24 hours of the customer’s latest message. Use an approved template.');
    }
    const precheck = precheckMedia({ mimeType: body.mime_type, sizeBytes: body.size_bytes });
    if (!precheck.ok) {
      badRequest('The attachment does not pass the WhatsApp media policy.', { code: precheck.code });
    }
    const row = await prisma.whatsapp_attachment_queue.create({
      data: {
        thread_id: thread.id,
        customer_id: thread.customer_id,
        phone: thread.phone,
        mime_type: precheck.mime_type,
        extension: precheck.extension,
        size_bytes: precheck.size_bytes,
        caption: body.caption ?? null,
        status: 'prechecked',
        created_by: actorId(request),
      },
      select: {
        id: true,
        status: true,
        mime_type: true,
        extension: true,
        size_bytes: true,
        created_at: true,
      },
    });
    await writeAudit(request, {
      action: 'whatsapp.attachment.prechecked',
      entityType: 'whatsapp_attachment_queue',
      entityId: row.id,
      details: { thread_id: id, mime_type: row.mime_type, size_bytes: row.size_bytes },
    });
    return sendOk(reply, {
      ...row,
      queued: false,
      send_supported: false,
      note: 'تم فحص المرفق وحفظ بياناته الوصفية فقط؛ إرسال الوسائط غير مفعّل بعد.',
    }, 201);
  });

  // ── Templates: control-center catalog, local templates, sync, mapping ─
  app.get('/templates/list', async (_request, reply) => {
    const envTemplates = approvedTemplatesFromEnv();
    let dbTemplates: Array<{
      id: number;
      name: string;
      language: string;
      status: string;
      category: string | null;
      source: string;
      last_synced_at: Date | null;
    }> = [];
    let templatesSchemaReady = true;
    try {
      dbTemplates = await prisma.whatsapp_templates.findMany({
        orderBy: [{ name: 'asc' }, { language: 'asc' }],
        take: 500,
        select: {
          id: true,
          name: true,
          language: true,
          status: true,
          category: true,
          source: true,
          last_synced_at: true,
        },
      });
    } catch (error) {
      if (!isSchemaNotReady(error)) throw error;
      templatesSchemaReady = false;
    }

    let mappings: Array<{
      status_key: string;
      template_id: number | null;
      templates: { id: number; name: string; language: string; status: string } | null;
    }> = [];
    let mappingSchemaReady = templatesSchemaReady;
    if (templatesSchemaReady) {
      try {
        mappings = await prisma.whatsapp_status_template_map.findMany({
          select: {
            status_key: true,
            template_id: true,
            templates: { select: { id: true, name: true, language: true, status: true } },
          },
        });
      } catch (error) {
        if (!isSchemaNotReady(error)) throw error;
        mappingSchemaReady = false;
        mappings = [];
      }
    }

    const catalog = buildTemplateCatalog({ envTemplates, dbTemplates });
    const mappingByKey = new Map(mappings.map((mapping) => [mapping.status_key, mapping]));
    const completeMappings = ORDER_STATUS_TEMPLATE_KEYS.map((key) => {
      const mapping = mappingByKey.get(key);
      const template = mapping?.templates ?? null;
      const sendReady = Boolean(
        template
        && normalizeTemplateStatus(template.status) === 'Approved'
        && envTemplates.some((item) => item.name === template.name && item.language === template.language),
      );
      return {
        status_key: key,
        template_id: mapping?.template_id ?? null,
        template: template
          ? {
              id: template.id,
              name: template.name,
              language: template.language,
              status: normalizeTemplateStatus(template.status),
              send_ready: sendReady,
            }
          : null,
      };
    });

    const tokenConfigured = Boolean(process.env.WHATSAPP_META_ACCESS_TOKEN?.trim());
    const wabaConfigured = Boolean(process.env.WHATSAPP_META_WABA_ID?.trim());

    return sendOk(reply, {
      items: catalog,
      schema_ready: templatesSchemaReady,
      mapping_schema_ready: mappingSchemaReady,
      statuses: TEMPLATE_STATUSES,
      mapping_keys: ORDER_STATUS_TEMPLATE_KEYS,
      mappings: completeMappings,
      sync_configured: tokenConfigured && wabaConfigured,
      live_send_enabled: liveSendEnabled(),
    });
  });

  app.post('/templates/local', async (request, reply) => {
    const body = z.object({
      name: templateNameSchema,
      language: templateLanguageSchema,
      category: z.string().trim().min(1).max(40).optional(),
      status: z.enum(TEMPLATE_STATUSES).optional(),
    }).strict().parse(request.body);
    const status = body.status ?? 'Approved';
    const row = await prisma.whatsapp_templates.create({
      data: {
        name: body.name,
        language: body.language,
        status,
        category: body.category ?? null,
        source: 'local',
      },
      select: {
        id: true,
        name: true,
        language: true,
        status: true,
        category: true,
        source: true,
        last_synced_at: true,
      },
    });
    const envApproved = approvedTemplatesFromEnv().some(
      (item) => item.name === row.name && item.language === row.language,
    );
    await writeAudit(request, {
      action: 'whatsapp.template.local_created',
      entityType: 'whatsapp_template',
      entityId: row.id,
      details: { name: row.name, language: row.language, status: row.status },
    });
    return sendOk(reply, {
      ...row,
      status: normalizeTemplateStatus(row.status),
      in_env_allowlist: envApproved,
      send_ready: normalizeTemplateStatus(row.status) === 'Approved' && envApproved,
    }, 201);
  });

  app.delete('/templates/local/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const result = await prisma.whatsapp_templates.deleteMany({
      where: { id, source: 'local' },
    });
    if (result.count !== 1) notFound('Local template not found');
    await writeAudit(request, {
      action: 'whatsapp.template.local_deleted',
      entityType: 'whatsapp_template',
      entityId: id,
      details: { source: 'local' },
    });
    return sendOk(reply, { id, deleted: true });
  });

  app.post('/templates/sync', async (request, reply) => {
    const accessToken = process.env.WHATSAPP_META_ACCESS_TOKEN?.trim();
    const wabaId = process.env.WHATSAPP_META_WABA_ID?.trim();
    if (!accessToken || !wabaId) {
      throw new AppError(
        'Meta template sync is not configured: WHATSAPP_META_ACCESS_TOKEN and WHATSAPP_META_WABA_ID are required.',
        409,
        'META_NOT_CONFIGURED',
      );
    }
    const graphVersion =
      process.env.WHATSAPP_META_GRAPH_VERSION?.trim()
      || process.env.META_GRAPH_VERSION?.trim()
      || 'v27.0';
    const url = new URL(
      `https://graph.facebook.com/${encodeURIComponent(graphVersion)}/${encodeURIComponent(wabaId)}/message_templates`,
    );
    url.searchParams.set('fields', 'name,language,status,category,components');
    url.searchParams.set('limit', '100');

    let body: unknown;
    try {
      const response = await fetch(url.toString(), {
        method: 'GET',
        headers: { authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) {
        throw new AppError('Meta template sync failed.', 502, 'META_SYNC_FAILED');
      }
      body = await response.json();
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError('Meta template sync failed.', 502, 'META_SYNC_FAILED');
    }

    const rows =
      body && typeof body === 'object' && !Array.isArray(body) && Array.isArray((body as { data?: unknown }).data)
        ? ((body as { data: unknown[] }).data)
        : [];
    const now = new Date();
    let synced = 0;
    for (const raw of rows) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      const item = raw as Record<string, unknown>;
      const name = typeof item.name === 'string' ? item.name.trim() : '';
      const language = typeof item.language === 'string' ? item.language.trim() : '';
      if (!templateNameSchema.safeParse(name).success || !templateLanguageSchema.safeParse(language).success) {
        continue;
      }
      const status = normalizeTemplateStatus(item.status);
      const category =
        typeof item.category === 'string' && item.category.trim()
          ? item.category.trim().slice(0, 40)
          : null;
      const components = Array.isArray(item.components)
        ? (toInputJson(item.components) ?? [])
        : undefined;
      await prisma.whatsapp_templates.upsert({
        where: { name_language: { name, language } },
        update: {
          status,
          category,
          ...(components === undefined ? {} : { components }),
          source: 'meta',
          last_synced_at: now,
        },
        create: {
          name,
          language,
          status,
          category,
          ...(components === undefined ? {} : { components }),
          source: 'meta',
          last_synced_at: now,
        },
      });
      synced += 1;
    }
    await writeAudit(request, {
      action: 'whatsapp.templates.synced',
      entityType: 'whatsapp_template',
      details: { synced },
    });
    return sendOk(reply, { synced, schema_ready: true });
  });

  app.get('/templates/status-mappings', async (_request, reply) => {
    const rows = await prisma.whatsapp_status_template_map.findMany({
      select: {
        status_key: true,
        template_id: true,
        updated_at: true,
        templates: { select: { id: true, name: true, language: true, status: true } },
      },
    });
    const byKey = new Map(rows.map((row) => [row.status_key, row]));
    return sendOk(reply, {
      items: ORDER_STATUS_TEMPLATE_KEYS.map((key) => {
        const row = byKey.get(key);
        return {
          status_key: key,
          template_id: row?.template_id ?? null,
          updated_at: row?.updated_at ?? null,
          template: row?.templates
            ? {
                ...row.templates,
                status: normalizeTemplateStatus(row.templates.status),
              }
            : null,
        };
      }),
    });
  });

  app.put('/templates/status-mappings', async (request, reply) => {
    const body = statusMappingsSchema.parse(request.body);
    const templateIds = Array.from(
      new Set(body.mappings.map((mapping) => mapping.template_id).filter((value): value is number => value !== null)),
    );
    if (templateIds.length) {
      const templates = await prisma.whatsapp_templates.findMany({
        where: { id: { in: templateIds } },
        select: { id: true, status: true },
      });
      if (templates.length !== templateIds.length) {
        badRequest('One or more mapped templates do not exist.');
      }
      const notApproved = templates.filter((template) => normalizeTemplateStatus(template.status) !== 'Approved');
      if (notApproved.length) {
        badRequest('Only Approved templates can be mapped to order statuses.');
      }
    }
    await prisma.$transaction(
      body.mappings.map((mapping) =>
        prisma.whatsapp_status_template_map.upsert({
          where: { status_key: mapping.status_key },
          update: { template_id: mapping.template_id },
          create: { status_key: mapping.status_key, template_id: mapping.template_id },
        }),
      ),
    );
    await writeAudit(request, {
      action: 'whatsapp.template_mappings.updated',
      entityType: 'whatsapp_status_template_map',
      details: { keys: body.mappings.map((mapping) => mapping.status_key) },
    });
    return sendOk(reply, { updated: body.mappings.length });
  });

  app.post('/templates/test-send', async (request, reply) => {
    const body = templateTestSendSchema.parse(request.body);
    if (!liveSendEnabled()) {
      await writeAudit(request, {
        action: 'whatsapp.template.test_send_blocked',
        entityType: 'whatsapp_template',
        details: { thread_id: body.thread_id, template: body.name, reason: 'LIVE_SEND_DISABLED' },
      });
      return sendOk(reply, {
        queued: false,
        live_send_enabled: false,
        reason: 'LIVE_SEND_DISABLED',
        message: 'الإرسال الحي معطّل (WHATSAPP_LIVE_SEND_ENABLED=false)؛ لم يتم إضافة أي رسالة للصندوق.',
      });
    }
    const template = approvedTemplatesFromEnv().find(
      (item) => item.name === body.name && item.language === body.language,
    );
    if (!template) badRequest('The requested WhatsApp template is not approved in the worker allowlist.');
    const thread = await prisma.whatsapp_threads.findUnique({
      where: { id: body.thread_id },
      select: { id: true, phone: true, customer_id: true },
    });
    if (!thread) notFound('WhatsApp conversation not found');
    if (!thread.phone) badRequest('This conversation has no individual recipient.');

    const idempotencyKey = body.idempotency_key ?? `test:${thread.id}:${randomUUID()}`;
    const metadata = {
      kind: 'template_test',
      template: {
        name: body.name,
        language: body.language,
        components: body.components ?? [],
      },
    };
    const messageText = `قالب WhatsApp: ${body.name}`;
    const existing = await prisma.whatsapp_messages.findUnique({ where: { idempotency_key: idempotencyKey } });
    if (existing) {
      if (
        existing.thread_id !== thread.id
        || existing.message !== messageText
        || existing.message_type !== 'template'
        || JSON.stringify(existing.metadata ?? null) !== JSON.stringify(metadata)
      ) {
        conflict('This idempotency key was already used for a different message.');
      }
      return sendOk(reply, {
        queued: true,
        live_send_enabled: true,
        message_id: existing.id,
        status: existing.status,
        replayed: true,
      }, 200);
    }
    let row;
    try {
      row = await prisma.whatsapp_messages.create({
        data: {
          thread_id: thread.id,
          customer_id: thread.customer_id,
          phone: thread.phone,
          message: messageText,
          message_type: 'template',
          sender: 'agent',
          direction: 'outbound',
          status: 'queued',
          idempotency_key: idempotencyKey,
          metadata: toInputJson(metadata),
        },
      });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      const duplicate = await prisma.whatsapp_messages.findUnique({ where: { idempotency_key: idempotencyKey } });
      if (!duplicate) throw error;
      row = duplicate;
    }
    await writeAudit(request, {
      action: 'whatsapp.template.test_send_queued',
      entityType: 'whatsapp_message',
      entityId: row.id,
      details: { thread_id: thread.id, template: body.name },
    });
    return sendOk(reply, {
      queued: true,
      live_send_enabled: true,
      message_id: row.id,
      status: row.status,
    }, 201);
  });

  // ── Automation: settings + keyword triggers ──────────────────────────
  app.get('/automation', async (_request, reply) => {
    const [row, triggers] = await Promise.all([
      prisma.whatsapp_automation_settings.findFirst({ orderBy: { id: 'asc' } }),
      prisma.whatsapp_keyword_triggers.findMany({
        orderBy: [{ priority: 'desc' }, { id: 'asc' }],
        take: 200,
      }),
    ]);
    return sendOk(reply, {
      settings: automationSettingsView(row),
      keyword_triggers: triggers,
    });
  });

  app.put('/automation/settings', async (request, reply) => {
    const body = automationSettingsSchema.parse(request.body);
    const existing = await prisma.whatsapp_automation_settings.findFirst({ orderBy: { id: 'asc' } });
    const current = automationSettingsView(existing);
    const businessHours: BusinessHourDay[] = body.business_hours
      ? normalizeBusinessHours(body.business_hours)
      : current.business_hours;
    const merged = {
      welcome_enabled: body.welcome_enabled ?? current.welcome_enabled,
      welcome_message:
        body.welcome_message === undefined
          ? current.welcome_message
          : body.welcome_message?.trim() || null,
      out_of_hours_enabled: body.out_of_hours_enabled ?? current.out_of_hours_enabled,
      out_of_hours_message:
        body.out_of_hours_message === undefined
          ? current.out_of_hours_message
          : body.out_of_hours_message?.trim() || null,
      business_hours: businessHours,
      timezone: body.timezone ?? current.timezone,
      order_status_notifications_enabled:
        body.order_status_notifications_enabled ?? current.order_status_notifications_enabled,
    };
    if (merged.welcome_enabled && !merged.welcome_message) {
      badRequest('welcome_message is required when welcome_enabled is true.');
    }
    if (merged.out_of_hours_enabled && !merged.out_of_hours_message) {
      badRequest('out_of_hours_message is required when out_of_hours_enabled is true.');
    }
    const data = {
      welcome_enabled: merged.welcome_enabled,
      welcome_message: merged.welcome_message,
      out_of_hours_enabled: merged.out_of_hours_enabled,
      out_of_hours_message: merged.out_of_hours_message,
      business_hours: toInputJson(merged.business_hours) ?? toInputJson(defaultBusinessHours()),
      timezone: merged.timezone,
      order_status_notifications_enabled: merged.order_status_notifications_enabled,
    };
    const saved = existing
      ? await prisma.whatsapp_automation_settings.update({ where: { id: existing.id }, data })
      : await prisma.whatsapp_automation_settings.create({ data });
    await writeAudit(request, {
      action: 'whatsapp.automation.settings_updated',
      entityType: 'whatsapp_automation_settings',
      entityId: saved.id,
      details: { fields: Object.keys(body) },
    });
    return sendOk(reply, automationSettingsView(saved));
  });

  app.get('/automation/keyword-triggers', async (_request, reply) => {
    const items = await prisma.whatsapp_keyword_triggers.findMany({
      orderBy: [{ priority: 'desc' }, { id: 'asc' }],
      take: 200,
    });
    return sendOk(reply, { items });
  });

  app.post('/automation/keyword-triggers', async (request, reply) => {
    const body = keywordTriggerCreateSchema.parse(request.body);
    validateTriggerShape(body);
    const row = await prisma.whatsapp_keyword_triggers.create({
      data: {
        keyword: body.keyword,
        match_type: body.match_type,
        reply_type: body.reply_type,
        ...normalizedTriggerData(body),
        is_active: body.is_active,
        priority: body.priority,
      },
    });
    await writeAudit(request, {
      action: 'whatsapp.keyword_trigger.created',
      entityType: 'whatsapp_keyword_trigger',
      entityId: row.id,
      details: { match_type: row.match_type, reply_type: row.reply_type, is_active: row.is_active },
    });
    return sendOk(reply, row, 201);
  });

  app.patch('/automation/keyword-triggers/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const body = keywordTriggerUpdateSchema.parse(request.body);
    if (!Object.keys(body).length) badRequest('At least one field is required.');
    const existing = await prisma.whatsapp_keyword_triggers.findUnique({ where: { id } });
    if (!existing) notFound('Keyword trigger not found');
    const merged = {
      keyword: body.keyword ?? existing.keyword,
      match_type: body.match_type ?? existing.match_type,
      reply_type: body.reply_type ?? existing.reply_type,
      reply_text: body.reply_text === undefined ? existing.reply_text : body.reply_text,
      template_name: body.template_name === undefined ? existing.template_name : body.template_name,
      template_language:
        body.template_language === undefined ? existing.template_language : body.template_language,
      is_active: body.is_active ?? existing.is_active,
      priority: body.priority ?? existing.priority,
    };
    validateTriggerShape(merged);
    const row = await prisma.whatsapp_keyword_triggers.update({
      where: { id },
      data: {
        keyword: merged.keyword,
        match_type: merged.match_type,
        reply_type: merged.reply_type,
        ...normalizedTriggerData(merged),
        is_active: merged.is_active,
        priority: merged.priority,
      },
    });
    await writeAudit(request, {
      action: 'whatsapp.keyword_trigger.updated',
      entityType: 'whatsapp_keyword_trigger',
      entityId: id,
      details: { fields: Object.keys(body) },
    });
    return sendOk(reply, row);
  });

  app.delete('/automation/keyword-triggers/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const row = await prisma.whatsapp_keyword_triggers.delete({ where: { id } });
    await writeAudit(request, {
      action: 'whatsapp.keyword_trigger.deleted',
      entityType: 'whatsapp_keyword_trigger',
      entityId: id,
      details: { reply_type: row.reply_type },
    });
    return sendOk(reply, { id, deleted: true });
  });

  // ── Settings & Health ────────────────────────────────────────────────
  app.get('/health', async (_request, reply) => {
    const now = new Date();
    const env = envPresence();
    const envStatus = new Map(env.map((item) => [item.key, item.status]));
    const flags = {
      live_send_enabled: liveSendEnabled(),
      meta_enabled: process.env.WHATSAPP_META_ENABLED?.trim().toLowerCase() === 'true',
    };

    const lastEvent = await safeQuery(
      () => prisma.whatsapp_events.findFirst({
        orderBy: { created_at: 'desc' },
        select: { created_at: true, event_type: true, status: true },
      }),
      null,
    );

    const workerRow = await safeQuery(
      () => prisma.whatsapp_worker_heartbeats.findUnique({ where: { worker_name: 'bagaza-worker' } }),
      null,
    );
    const workerStatus = workerHealthStatus(workerRow?.last_seen_at ?? null, now);

    const eventCountsRaw = await safeQuery(
      async () => {
        const rows = await prisma.whatsapp_events.groupBy({
          by: ['status'],
          _count: { _all: true },
        });
        return rows as Array<{ status: string | null; _count: { _all: number } }>;
      },
      null,
    );
    const eventCounts = {
      pending: 0,
      processing: 0,
      processed: 0,
      retry: 0,
      dead: 0,
    };
    if (eventCountsRaw) {
      for (const row of eventCountsRaw) {
        const count = row._count?._all ?? 0;
        const key = row.status ?? 'unknown';
        if (key in eventCounts) {
          eventCounts[key as keyof typeof eventCounts] += count;
        }
      }
    }

    const outboundCountsRaw = await safeQuery(
      async () => {
        const rows = await prisma.whatsapp_messages.groupBy({
          by: ['status'],
          where: { direction: 'outbound' },
          _count: { _all: true },
        });
        return rows as Array<{ status: string | null; _count: { _all: number } }>;
      },
      null,
    );
    const outboundCounts = {
      queued: 0,
      sending: 0,
      accepted: 0,
      delivered: 0,
      read: 0,
      failed: 0,
      unknown: 0,
    };
    if (outboundCountsRaw) {
      for (const row of outboundCountsRaw) {
        const count = row._count?._all ?? 0;
        const key = row.status ?? 'unknown';
        if (key === 'queued' || key === 'pending') outboundCounts.queued += count;
        else if (key in outboundCounts) outboundCounts[key as keyof typeof outboundCounts] += count;
      }
    }

    const deadEvents = await safeQuery(
      () => prisma.whatsapp_events.findMany({
        where: { status: 'dead' },
        orderBy: { created_at: 'desc' },
        take: 20,
        select: {
          id: true,
          event_type: true,
          direction: true,
          status: true,
          attempts: true,
          error: true,
          created_at: true,
          processed_at: true,
          thread_id: true,
        },
      }),
      [],
    );
    const failedMessages = await safeQuery(
      () => prisma.whatsapp_messages.findMany({
        where: { status: 'failed', direction: 'outbound' },
        orderBy: { created_at: 'desc' },
        take: 20,
        select: {
          id: true,
          thread_id: true,
          message_type: true,
          status: true,
          attempts: true,
          error_code: true,
          error_message: true,
          failed_at: true,
          created_at: true,
          phone: true,
        },
      }),
      [],
    );

    const webhookConfigured =
      envStatus.get('WHATSAPP_META_APP_SECRET') === 'configured'
      && envStatus.get('WHATSAPP_META_VERIFY_TOKEN') === 'configured';

    return sendOk(reply, {
      env,
      flags,
      webhook: {
        configured: webhookConfigured,
        last_post_at: lastEvent?.created_at ?? null,
        last_event: lastEvent
          ? {
              event_type: lastEvent.event_type,
              status: lastEvent.status,
              created_at: lastEvent.created_at,
            }
          : null,
      },
      worker: {
        name: 'bagaza-worker',
        status: workerStatus,
        source: workerRow ? 'heartbeat' : 'none',
        last_seen_at: workerRow?.last_seen_at ?? null,
        ...(workerRow
          ? {
              last_inbox_count: workerRow.last_inbox_count,
              last_outbox_count: workerRow.last_outbox_count,
              failed_cycles: workerRow.failed_cycles,
              live_send_enabled: workerRow.live_send_enabled,
            }
          : {}),
      },
      events: {
        available: eventCountsRaw !== null,
        ...eventCounts,
      },
      outbound: {
        available: outboundCountsRaw !== null,
        ...outboundCounts,
      },
      errors: {
        dead_events: deadEvents,
        failed_messages: failedMessages.map((message) => ({
          id: message.id,
          thread_id: message.thread_id,
          message_type: message.message_type,
          status: message.status,
          attempts: message.attempts,
          error_code: message.error_code,
          error_message: message.error_message,
          failed_at: message.failed_at,
          created_at: message.created_at,
          phone_last4: message.phone ? message.phone.replace(/\D/g, '').slice(-4) : null,
        })),
      },
      generated_at: now.toISOString(),
    });
  });

  app.post('/events/:id/reprocess', async (request, reply) => {
    const { id } = z.object({ id: z.coerce.bigint().positive() }).parse(request.params);
    const existing = await prisma.whatsapp_events.findUnique({
      where: { id },
      select: { id: true, status: true, attempts: true },
    });
    if (!existing) notFound('WhatsApp event not found');
    if (existing.status !== 'dead') conflict('Only dead WhatsApp events can be reprocessed.');
    const now = new Date();
    const updated = await prisma.whatsapp_events.updateMany({
      where: { id, status: 'dead' },
      data: {
        status: 'pending',
        attempts: 0,
        next_attempt_at: now,
        locked_at: null,
        lock_token: null,
        processed_at: null,
        error: null,
      },
    });
    if (updated.count !== 1) conflict('This WhatsApp event is no longer dead.');
    await writeAudit(request, {
      action: 'whatsapp.event.reprocess_queued',
      entityType: 'whatsapp_event',
      entityId: id,
      details: { previousAttempts: existing.attempts },
    });
    return sendOk(reply, { id: id.toString(), status: 'pending' });
  });

  app.post('/messages/:id/reprocess', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const existing = await prisma.whatsapp_messages.findUnique({
      where: { id },
      select: { id: true, status: true, direction: true, error_code: true },
    });
    if (!existing) notFound('WhatsApp message not found');
    if (existing.status !== 'failed' || existing.direction !== 'outbound') {
      conflict('Only failed outbound WhatsApp messages can be reprocessed.');
    }
    const updated = await prisma.whatsapp_messages.updateMany({
      where: { id, status: 'failed', direction: 'outbound' },
      data: {
        status: 'queued',
        attempts: 0,
        next_attempt_at: new Date(),
        locked_at: null,
        lock_token: null,
        failed_at: null,
        error_code: null,
        error_message: null,
      },
    });
    if (updated.count !== 1) conflict('This WhatsApp message is no longer failed.');
    await writeAudit(request, {
      action: 'whatsapp.message.reprocess_queued',
      entityType: 'whatsapp_message',
      entityId: id,
      details: { previousErrorCode: existing.error_code ?? null },
    });
    return sendOk(reply, { id, status: 'queued' });
  });
}
