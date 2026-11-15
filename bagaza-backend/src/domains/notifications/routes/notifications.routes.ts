import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { sendOk } from '../../../core/http/route-utils.js';
import {
  listNotifications,
  markAllRead,
  markRead,
  unreadCount,
} from '../services/notifications.service.js';

const listQuerySchema = z.object({
  unread: z.coerce.boolean().optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

const idSchema = z.object({ id: z.coerce.bigint().positive() });

export async function registerNotificationsRoutes(app: FastifyInstance) {
  app.get('/', async (request, reply) => {
    const query = listQuerySchema.parse(request.query);
    const [items, unread] = await Promise.all([
      listNotifications({ unreadOnly: query.unread, limit: query.limit }),
      unreadCount(),
    ]);
    return sendOk(reply, { items, unread });
  });

  app.get('/unread-count', async (_request, reply) => {
    return sendOk(reply, { unread: await unreadCount() });
  });

  app.post('/read-all', async (_request, reply) => {
    return sendOk(reply, await markAllRead());
  });

  app.post('/:id/read', async (request, reply) => {
    const { id } = idSchema.parse(request.params);
    return sendOk(reply, await markRead(id));
  });
}
