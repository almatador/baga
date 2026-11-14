import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '../../../core/database/index.js';
import { idParamSchema, pageArgs, paginationSchema, sendOk, toInputJson } from '../../../core/http/route-utils.js';
import { handleInbound, phoneFromJid } from '../services/inbound.service.js';

const groupSchema = z.object({
  group_jid: z.string().trim().min(1).max(100),
  group_name: z.string().trim().max(255).optional().nullable(),
  is_active: z.boolean().optional(),
});

const messageSchema = z.object({
  phone: z.string().trim().regex(/^\+?[1-9]\d{7,14}$/).max(50).optional().nullable(),
  message: z.string().min(1),
  message_type: z.enum(['text', 'image', 'media_group']).default('text'),
  sender: z.enum(['bot']).default('bot'),
  status: z.enum(['pending']).default('pending'),
  metadata: z.unknown().optional(),
});

export async function registerWhatsappRoutes(app: FastifyInstance) {
  app.get('/groups', async (request, reply) => {
    const query = paginationSchema.parse(request.query);
    const [items, total] = await prisma.$transaction([
      prisma.whatsapp_groups.findMany({
        orderBy: { id: query.sortDir },
        ...pageArgs(query.page, query.limit),
      }),
      prisma.whatsapp_groups.count(),
    ]);
    return sendOk(reply, { items, total, page: query.page, limit: query.limit });
  });

  app.post('/groups', async (request, reply) => {
    const data = groupSchema.parse(request.body);
    const group = await prisma.whatsapp_groups.create({ data });
    return sendOk(reply, group, 201);
  });

  app.patch('/groups/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const data = groupSchema.partial().parse(request.body);
    const group = await prisma.whatsapp_groups.update({ where: { id }, data });
    return sendOk(reply, group);
  });

  app.get('/messages', async (request, reply) => {
    const query = paginationSchema.parse(request.query);
    const [items, total] = await prisma.$transaction([
      prisma.whatsapp_messages.findMany({
        orderBy: { created_at: query.sortDir },
        ...pageArgs(query.page, query.limit),
      }),
      prisma.whatsapp_messages.count(),
    ]);
    return sendOk(reply, { items, total, page: query.page, limit: query.limit });
  });

  app.post('/messages', async (request, reply) => {
    const data = messageSchema.parse(request.body);
    const message = await prisma.whatsapp_messages.create({
      data: { ...data, metadata: toInputJson(data.metadata) },
    });
    return sendOk(reply, message, 201);
  });

  app.get('/settings', async (_request, reply) => {
    const settings = await prisma.whatsapp_settings.findFirst({ orderBy: { id: 'asc' } });
    return sendOk(reply, settings);
  });

  /**
   * Feeds a message through the exact same handler the Baileys worker uses.
   * Lets the team test the bot without a phone, and gives us end-to-end coverage.
   */
  app.post('/simulate', async (request, reply) => {
    const body = simulateSchema.parse(request.body);
    const replies: Array<{ chatJid: string; text: string }> = [];

    const result = await handleInbound(
      {
        waMessageId: body.wa_message_id ?? `sim-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        chatJid: body.chat_jid,
        senderJid: body.sender_jid,
        text: body.text,
        isGroup: body.is_group,
        fromMe: body.from_me,
        pushName: body.push_name,
      },
      async (chatJid, text) => {
        replies.push({ chatJid, text });
      },
      { type: 'admin', id: request.auth?.userId ?? null },
    );

    return sendOk(reply, { result, replies });
  });

  app.get('/events', async (request, reply) => {
    const query = paginationSchema.extend({
      direction: z.enum(['in', 'out']).optional(),
      only_errors: z.coerce.boolean().optional(),
    }).parse(request.query);

    const where = {
      ...(query.direction ? { direction: query.direction } : {}),
      ...(query.only_errors ? { error: { not: null } } : {}),
    };

    const [items, total] = await prisma.$transaction([
      prisma.whatsapp_events.findMany({
        where,
        orderBy: { id: 'desc' },
        ...pageArgs(query.page, query.limit),
      }),
      prisma.whatsapp_events.count({ where }),
    ]);

    return sendOk(reply, { items, total, page: query.page, limit: query.limit });
  });

  app.get('/sessions', async (_request, reply) => {
    const sessions = await prisma.whatsapp_sessions.findMany({ orderBy: { id: 'asc' } });
    return sendOk(reply, sessions);
  });

  app.get('/phone-preview', async (request, reply) => {
    const { jid } = z.object({ jid: z.string().trim().min(3).max(100) }).parse(request.query);
    return sendOk(reply, { jid, phone: phoneFromJid(jid) });
  });
}

const simulateSchema = z.object({
  text: z.string().min(1).max(4000),
  chat_jid: z.string().trim().min(3).max(100).default('201012345678@s.whatsapp.net'),
  sender_jid: z.string().trim().min(3).max(100).default('201012345678@s.whatsapp.net'),
  wa_message_id: z.string().trim().min(3).max(120).optional(),
  is_group: z.boolean().optional(),
  from_me: z.boolean().optional(),
  push_name: z.string().trim().max(100).optional(),
});
