import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '../../../core/database/index.js';
import { writeAudit } from '../../../core/audit/index.js';
import {
  badRequest,
  pageArgs,
  paginationSchema,
  sendOk,
} from '../../../core/http/route-utils.js';

const settingSchema = z.object({
  value: z.string().trim().min(1).max(100),
});

const whatsappSettingsSchema = z.object({
  group_name: z.string().trim().max(255).optional().nullable(),
  retry_days: z.coerce.number().int().min(0).max(365).optional(),
  auto_send_whatsapp_enabled: z.boolean().optional(),
});

const auditQuerySchema = paginationSchema.extend({
  action: z.string().trim().max(100).optional(),
  entity_type: z.string().trim().max(100).optional(),
  actor_id: z.string().trim().max(64).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

export async function registerSettingsRoutes(app: FastifyInstance) {
  /** Conversation bot settings (key/value). */
  app.get('/conversation', async (_request, reply) => {
    const settings = await prisma.conversation_settings.findMany({ orderBy: { key: 'asc' } });
    return sendOk(reply, settings);
  });

  app.put('/conversation/:key', async (request, reply) => {
    const params = z.object({ key: z.string().trim().min(1).max(50) }).parse(request.params);
    const body = settingSchema.parse(request.body);
    const setting = await prisma.conversation_settings.upsert({
      where: { key: params.key },
      update: { value: body.value, updated_at: new Date() },
      create: { key: params.key, value: body.value },
    });
    await writeAudit(request, {
      action: 'settings.conversation.update',
      entityType: 'conversation_setting',
      entityId: params.key,
      details: { value: body.value },
    });
    return sendOk(reply, setting);
  });

  /** WhatsApp business settings shown on the settings screen. */
  app.get('/whatsapp', async (_request, reply) => {
    const settings = await prisma.whatsapp_settings.findFirst({ orderBy: { id: 'asc' } });
    return sendOk(reply, settings);
  });

  app.put('/whatsapp', async (request, reply) => {
    const body = whatsappSettingsSchema.parse(request.body);
    const current = await prisma.whatsapp_settings.findFirst({ orderBy: { id: 'asc' } });

    const settings = current
      ? await prisma.whatsapp_settings.update({
          where: { id: current.id },
          data: { ...body, updated_at: new Date() },
        })
      : await prisma.whatsapp_settings.create({
          data: {
            group_name: body.group_name ?? 'Bagaza',
            retry_days: body.retry_days ?? 7,
            auto_send_whatsapp_enabled: body.auto_send_whatsapp_enabled ?? false,
          },
        });

    await writeAudit(request, {
      action: 'settings.whatsapp.update',
      entityType: 'whatsapp_setting',
      entityId: settings.id,
      details: body,
    });

    return sendOk(reply, settings);
  });

  /** One call for the settings screen: conversation, WhatsApp and audit summary. */
  app.get('/overview', async (_request, reply) => {
    const [conversation, whatsapp, auditTotal, lastAudit] = await Promise.all([
      prisma.conversation_settings.findMany({ orderBy: { key: 'asc' } }),
      prisma.whatsapp_settings.findFirst({ orderBy: { id: 'asc' } }),
      prisma.audit_logs.count(),
      prisma.audit_logs.findFirst({ orderBy: { created_at: 'desc' } }),
    ]);

    return sendOk(reply, {
      conversation,
      whatsapp,
      audit: {
        total: auditTotal,
        last_at: lastAudit?.created_at ?? null,
        last_action: lastAudit?.action ?? null,
      },
    });
  });

  /** Paginated, filterable audit trail. */
  app.get('/audit-logs', async (request, reply) => {
    const query = auditQuerySchema.parse(request.query);
    if (query.from && query.to && query.from > query.to) {
      badRequest('from must be before or equal to to');
    }

    const where = {
      ...(query.action ? { action: { contains: query.action } } : {}),
      ...(query.entity_type ? { entity_type: { contains: query.entity_type } } : {}),
      ...(query.actor_id ? { actor_id: query.actor_id } : {}),
      ...(query.q
        ? {
            OR: [
              { action: { contains: query.q } },
              { entity_type: { contains: query.q } },
              { entity_id: { contains: query.q } },
              { actor_id: { contains: query.q } },
            ],
          }
        : {}),
      ...((query.from || query.to) && {
        created_at: {
          ...(query.from ? { gte: query.from } : {}),
          ...(query.to ? { lte: query.to } : {}),
        },
      }),
    };

    const [items, total] = await Promise.all([
      prisma.audit_logs.findMany({
        where,
        orderBy: { created_at: query.sortDir },
        ...pageArgs(query.page, query.limit),
      }),
      prisma.audit_logs.count({ where }),
    ]);

    return sendOk(reply, {
      items,
      total,
      page: query.page,
      limit: query.limit,
    });
  });
}
