import type { FastifyInstance } from 'fastify';
import bcrypt from 'bcrypt';
import { z } from 'zod';
import { prisma } from '../../../core/database/index.js';
import { writeAudit } from '../../../core/audit/index.js';
import {
  badRequest,
  bigIdParamSchema,
  conflict,
  notFound,
  pageArgs,
  paginationSchema,
  sendOk,
} from '../../../core/http/route-utils.js';

const createUserSchema = z.object({
  username: z
    .string()
    .trim()
    .min(3)
    .max(100)
    .regex(/^[A-Za-z0-9._-]+$/, 'Username may only contain letters, numbers, dot, dash and underscore'),
  email: z.string().trim().email().max(255).optional().nullable(),
  password: z.string().min(10).max(200),
  roles: z.array(z.string().trim().min(1).max(100)).min(1),
});

const updateUserSchema = z.object({
  email: z.string().trim().email().max(255).optional().nullable(),
  password: z.string().min(10).max(200).optional(),
  status: z.enum(['active', 'disabled', 'locked']).optional(),
  roles: z.array(z.string().trim().min(1).max(100)).min(1).optional(),
});

const listQuerySchema = paginationSchema.extend({
  status: z.enum(['active', 'disabled', 'locked']).optional(),
  role: z.string().trim().max(100).optional(),
});

export async function registerUsersRoutes(app: FastifyInstance) {
  app.get('/', async (request, reply) => {
    const query = listQuerySchema.parse(request.query);
    const where = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.q ? { username: { contains: query.q } } : {}),
      ...(query.role ? { user_roles: { some: { roles: { name: query.role } } } } : {}),
    };

    const [items, total] = await prisma.$transaction([
      prisma.auth_users.findMany({
        where,
        select: {
          id: true,
          username: true,
          email: true,
          status: true,
          last_login_at: true,
          created_at: true,
          user_roles: { select: { roles: { select: { name: true } } } },
          delivery_profile: { select: { phone: true, zone: true, is_active: true } },
        },
        orderBy: { created_at: query.sortDir },
        ...pageArgs(query.page, query.limit),
      }),
      prisma.auth_users.count({ where }),
    ]);

    return sendOk(reply, {
      items: items.map(({ user_roles, ...user }) => ({
        ...user,
        roles: user_roles.map((row) => row.roles.name),
      })),
      total,
      page: query.page,
      limit: query.limit,
    });
  });

  app.get('/roles', async (_request, reply) => {
    const roles = await prisma.auth_roles.findMany({
      select: {
        name: true,
        description: true,
        _count: { select: { user_roles: true } },
        role_permissions: { select: { permissions: { select: { name: true } } } },
      },
      orderBy: { name: 'asc' },
    });
    return sendOk(
      reply,
      roles.map(({ role_permissions, ...role }) => ({
        ...role,
        permissions: role_permissions.map((row) => row.permissions.name).sort(),
      })),
    );
  });

  app.post('/', async (request, reply) => {
    const body = createUserSchema.parse(request.body);

    const existing = await prisma.auth_users.findUnique({ where: { username: body.username } });
    if (existing) conflict('Username is already taken');

    const roles = await prisma.auth_roles.findMany({ where: { name: { in: body.roles } } });
    if (roles.length !== body.roles.length) {
      badRequest('One or more roles do not exist', {
        requested: body.roles,
        known: roles.map((role) => role.name),
      });
    }

    const user = await prisma.auth_users.create({
      data: {
        username: body.username,
        email: body.email ?? null,
        password_hash: await bcrypt.hash(body.password, 12),
        status: 'active',
        user_roles: { create: roles.map((role) => ({ role_id: role.id })) },
      },
      select: { id: true, username: true, email: true, status: true, created_at: true },
    });

    await writeAudit(request, {
      action: 'user.create',
      entityType: 'auth_user',
      entityId: user.id,
      details: { username: user.username, roles: body.roles },
    });

    return sendOk(reply, { ...user, roles: body.roles }, 201);
  });

  app.patch('/:id', async (request, reply) => {
    const { id } = bigIdParamSchema.parse(request.params);
    const body = updateUserSchema.parse(request.body);

    const user = await prisma.auth_users.findUnique({ where: { id } });
    if (!user) notFound('User not found');

    if (body.status && body.status !== 'active' && request.auth?.userId === id) {
      conflict('You cannot disable or lock your own account');
    }

    let roleIds: bigint[] | undefined;
    if (body.roles) {
      const roles = await prisma.auth_roles.findMany({ where: { name: { in: body.roles } } });
      if (roles.length !== body.roles.length) badRequest('One or more roles do not exist');
      roleIds = roles.map((role) => role.id);
    }

    const updated = await prisma.$transaction(async (tx) => {
      if (roleIds) {
        await tx.auth_user_roles.deleteMany({ where: { user_id: id } });
        if (roleIds.length) {
          await tx.auth_user_roles.createMany({
            data: roleIds.map((roleId) => ({ user_id: id, role_id: roleId })),
          });
        }
      }

      return tx.auth_users.update({
        where: { id },
        data: {
          ...(body.email !== undefined ? { email: body.email } : {}),
          ...(body.status ? { status: body.status, failed_login_count: 0, locked_until: null } : {}),
          ...(body.password ? { password_hash: await bcrypt.hash(body.password, 12) } : {}),
        },
        select: { id: true, username: true, email: true, status: true },
      });
    });

    // Password change or deactivation must invalidate existing sessions.
    if (body.password || body.status) {
      await prisma.auth_sessions.updateMany({
        where: { user_id: id, revoked_at: null },
        data: { revoked_at: new Date() },
      });
    }

    await writeAudit(request, {
      action: 'user.update',
      entityType: 'auth_user',
      entityId: id,
      details: {
        email: body.email,
        status: body.status,
        roles: body.roles,
        password_changed: Boolean(body.password),
      },
    });

    return sendOk(reply, updated);
  });
}
