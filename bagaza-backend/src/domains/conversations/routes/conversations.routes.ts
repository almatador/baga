import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '../../../core/database/index.js';
import { idParamSchema, notFound, pageArgs, paginationSchema, sendOk, toInputJson } from '../../../core/http/route-utils.js';

const messageSchema = z.object({
  customer_id: z.number().int().positive(),
  platform: z.string().trim().max(20).default('whatsapp'),
  direction: z.enum(['incoming', 'outgoing']),
  message_type: z.string().trim().max(20).default('text'),
  message_text: z.string().optional().nullable(),
  stage: z.string().trim().max(50).optional().nullable(),
  intent_type: z.string().trim().max(50).optional().nullable(),
  metadata: z.unknown().optional(),
  status: z.string().trim().max(20).optional(),
  message_hash: z.string().trim().max(64).optional().nullable(),
});

const stateSchema = z.object({
  customer_id: z.number().int().positive(),
  current_stage: z.string().trim().max(50).default('welcome'),
  stage_data: z.unknown().optional(),
});

export async function registerConversationsRoutes(app: FastifyInstance) {
  app.get('/messages', async (request, reply) => {
    const query = paginationSchema.parse(request.query);
    const [items, total] = await prisma.$transaction([
      prisma.conversation_messages.findMany({
        include: { customers: true },
        orderBy: { created_at: query.sortDir },
        ...pageArgs(query.page, query.limit),
      }),
      prisma.conversation_messages.count(),
    ]);
    return sendOk(reply, { items, total, page: query.page, limit: query.limit });
  });

  app.post('/messages', async (request, reply) => {
    const body = messageSchema.parse(request.body);
    const message = await prisma.conversation_messages.create({
      data: { ...body, metadata: toInputJson(body.metadata) },
    });
    return sendOk(reply, message, 201);
  });

  app.get('/state/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const state = await prisma.conversation_state.findUnique({ where: { customer_id: id } });
    if (!state) notFound('Conversation state not found');
    return sendOk(reply, state);
  });

  app.put('/state/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const body = stateSchema.omit({ customer_id: true }).parse(request.body);
    const state = await prisma.conversation_state.upsert({
      where: { customer_id: id },
      update: { ...body, stage_data: toInputJson(body.stage_data), last_update: new Date() },
      create: { customer_id: id, ...body, stage_data: toInputJson(body.stage_data) },
    });
    return sendOk(reply, state);
  });
}
