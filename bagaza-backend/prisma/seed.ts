import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import bcrypt from 'bcrypt';
import { PrismaClient } from '@prisma/client';
import { allPermissionNames, permissions } from '../src/core/security/permissions.js';

const prisma = new PrismaClient();

const ROLES: Record<string, string[]> = {
  admin: allPermissionNames(),
  delivery_agent: [permissions.deliveries.read, permissions.deliveries.update],
};

async function main() {
  // 1) permissions
  for (const name of allPermissionNames()) {
    await prisma.auth_permissions.upsert({
      where: { name },
      update: {},
      create: { name, description: `Auto-seeded permission: ${name}` },
    });
  }

  const allPermissions = await prisma.auth_permissions.findMany({
    select: { id: true, name: true },
  });
  const permissionId = new Map(allPermissions.map((p) => [p.name, p.id]));

  // 2) roles + grants
  for (const [roleName, grants] of Object.entries(ROLES)) {
    const role = await prisma.auth_roles.upsert({
      where: { name: roleName },
      update: {},
      create: {
        name: roleName,
        description:
          roleName === 'admin'
            ? 'Full access to every BAGAZA operation'
            : 'Delivery agent — restricted to own assigned orders',
      },
    });

    for (const grant of grants) {
      const id = permissionId.get(grant);
      if (!id) continue;
      await prisma.auth_role_permissions.upsert({
        where: { role_id_permission_id: { role_id: role.id, permission_id: id } },
        update: {},
        create: { role_id: role.id, permission_id: id },
      });
    }
  }

  // 3) bootstrap admin user (created once; password never overwritten by re-runs)
  const username = process.env.SEED_ADMIN_USERNAME ?? 'admin';
  const existing = await prisma.auth_users.findUnique({ where: { username } });

  let generatedPassword: string | undefined;
  if (!existing) {
    const password = process.env.SEED_ADMIN_PASSWORD ?? randomBytes(12).toString('base64url');
    if (!process.env.SEED_ADMIN_PASSWORD) generatedPassword = password;

    const user = await prisma.auth_users.create({
      data: {
        username,
        email: process.env.SEED_ADMIN_EMAIL ?? null,
        password_hash: await bcrypt.hash(password, 12),
        status: 'active',
      },
    });

    const adminRole = await prisma.auth_roles.findUniqueOrThrow({ where: { name: 'admin' } });
    await prisma.auth_user_roles.create({
      data: { user_id: user.id, role_id: adminRole.id },
    });
  }

  console.log('\n─── BAGAZA seed ───────────────────────────────');
  console.log(`permissions : ${allPermissionNames().length}`);
  console.log(`roles       : ${Object.keys(ROLES).join(', ')}`);
  console.log(`admin user  : ${username}`);

  if (generatedPassword) {
    console.log('\n  INITIAL ADMIN PASSWORD (shown once):');
    console.log(`  ${generatedPassword}`);
    console.log('\n  Copy it now, then change it after first login.');
  } else if (existing) {
    console.log('admin user already existed — password left unchanged.');
  }

  console.log('───────────────────────────────────────────────\n');
}

main()
  .catch((error) => {
    console.error('Seed failed:', error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
