import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '../../../core/database/index.js';
import { sendOk } from '../../../core/http/route-utils.js';

const settingSchema = z.object({
  value: z.string().trim().min(1).max(100),
});

export async function registerSettingsRoutes(app: FastifyInstance) {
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
    return sendOk(reply, setting);
  });
}
