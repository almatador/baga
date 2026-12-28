import { createHash, randomBytes } from 'node:crypto';
import bcrypt from 'bcrypt';
import jwt, { type JwtPayload } from 'jsonwebtoken';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../../core/database/index.js';
import { badRequest, serviceUnavailable, unauthorized } from '../../../core/http/route-utils.js';
import { env } from '../../../core/config/index.js';

const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
const REFRESH_TOKEN_TTL_DAYS = 30;
const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;

type AuthUserRecord = {
  id: bigint;
  username: string;
  email: string | null;
  password_hash: string;
  status: 'active' | 'disabled' | 'locked';
  failed_login_count: number;
  locked_until: Date | null;
};

type PermissionRecord = {
  role_name: string;
  permission_name: string;
};

type SessionRecord = {
  id: bigint;
  user_id: bigint;
  revoked_at: Date | null;
  expires_at: Date;
  refresh_token_hash: string;
};

export type AuthContext = {
  userId: bigint;
  sessionId: bigint;
  tenantId?: bigint;
  roles: string[];
  permissions: string[];
};

export async function login(input: {
  login: string;
  password: string;
  userAgent?: string;
  ipAddress?: string;
}) {
  const user = await findUserByLogin(input.login);
  if (!user) {
    await auditSecurityEvent('auth.login_failed', 'anonymous', { reason: 'invalid_credentials' });
    unauthorized('Invalid credentials');
  }

  enforceUserCanLogin(user);

  const validPassword = await bcrypt.compare(input.password, user.password_hash);
  if (!validPassword) {
    await recordFailedLogin(user.id);
    await auditSecurityEvent('auth.login_failed', user.id.toString(), { reason: 'invalid_credentials' });
    unauthorized('Invalid credentials');
  }

  await resetFailedLogins(user.id);
  const session = await createSession(user.id, input.userAgent, input.ipAddress);
  const grants = await loadUserGrants(user.id);
  await auditSecurityEvent('auth.login_success', user.id.toString(), { sessionId: session.id.toString() });

  return issueTokenPair(user.id, session.id, session.refreshToken, grants);
}

export async function refreshSession(refreshToken: string) {
  const tokenHash = hashRefreshToken(refreshToken);
  const now = new Date();

  return runAuthTransaction(async (tx) => {
    const [session] = await tx.$queryRaw<SessionRecord[]>`
      SELECT id, user_id, revoked_at, expires_at, refresh_token_hash
      FROM auth_sessions
      WHERE refresh_token_hash = ${tokenHash}
      LIMIT 1
    `;

    if (!session || session.revoked_at || session.expires_at <= now) {
      unauthorized('Invalid refresh token');
    }

    const [user] = await tx.$queryRaw<AuthUserRecord[]>`
      SELECT id, username, email, password_hash, status, failed_login_count, locked_until
      FROM auth_users
      WHERE id = ${session.user_id}
      LIMIT 1
    `;
    if (!user) unauthorized('Invalid refresh token');
    enforceUserCanLogin(user);

    const nextRefreshToken = createRefreshToken();
    const nextHash = hashRefreshToken(nextRefreshToken);
    const nextExpiry = refreshExpiryDate();

    const revokeCount = await tx.$executeRaw`
      UPDATE auth_sessions
      SET revoked_at = ${now}, rotated_to_hash = ${nextHash}, updated_at = ${now}
      WHERE id = ${session.id} AND revoked_at IS NULL
    `;
    if (revokeCount !== 1) unauthorized('Invalid refresh token');

    await tx.$executeRaw`
      INSERT INTO auth_sessions (user_id, refresh_token_hash, expires_at, created_at, updated_at)
      VALUES (${session.user_id}, ${nextHash}, ${nextExpiry}, ${now}, ${now})
    `;
    const inserted = await tx.$queryRaw<Array<{ id: bigint }>>`SELECT LAST_INSERT_ID() AS id`;

    const nextSessionId = inserted[0]?.id;
    if (!nextSessionId) serviceUnavailable('Auth session storage is unavailable');

    const grants = await loadUserGrants(session.user_id, tx);
    await auditSecurityEvent('auth.refresh', session.user_id.toString(), { sessionId: nextSessionId.toString() });
    return issueTokenPair(session.user_id, nextSessionId, nextRefreshToken, grants);
  });
}

export async function logout(context: AuthContext) {
  const now = new Date();
  await executeAuthSql(async () => {
    await prisma.$executeRaw`
      UPDATE auth_sessions
      SET revoked_at = ${now}, updated_at = ${now}
      WHERE id = ${context.sessionId} AND user_id = ${context.userId}
    `;
  });
  await auditSecurityEvent('auth.logout', context.userId.toString(), { sessionId: context.sessionId.toString() });
}

export async function changePassword(
  context: AuthContext,
  input: { currentPassword: string; newPassword: string },
) {
  if (input.currentPassword === input.newPassword) {
    badRequest('New password must differ from the current password');
  }

  const [user] = await executeAuthSql(() => prisma.$queryRaw<AuthUserRecord[]>`
    SELECT id, username, email, password_hash, status, failed_login_count, locked_until
    FROM auth_users
    WHERE id = ${context.userId}
    LIMIT 1
  `);
  if (!user) unauthorized('Invalid access token');

  const validPassword = await bcrypt.compare(input.currentPassword, user.password_hash);
  if (!validPassword) {
    await auditSecurityEvent('auth.change_password_failed', context.userId.toString(), {
      reason: 'invalid_current_password',
    });
    badRequest('Current password is incorrect');
  }

  const nextHash = await bcrypt.hash(input.newPassword, 12);
  const now = new Date();
  await runAuthTransaction(async (tx) => {
    const updated = await tx.$executeRaw`
      UPDATE auth_users
      SET password_hash = ${nextHash}, failed_login_count = 0, locked_until = NULL, updated_at = ${now}
      WHERE id = ${context.userId}
    `;
    if (updated !== 1) unauthorized('Invalid access token');

    await tx.$executeRaw`
      UPDATE auth_sessions
      SET revoked_at = ${now}, updated_at = ${now}
      WHERE user_id = ${context.userId} AND revoked_at IS NULL AND id <> ${context.sessionId}
    `;
  });

  await auditSecurityEvent('auth.change_password', context.userId.toString(), {
    sessionId: context.sessionId.toString(),
    otherSessionsRevoked: true,
  });
  return { changed: true };
}

export async function verifyAccessToken(token: string): Promise<AuthContext> {
  let payload: string | JwtPayload;
  try {
    payload = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] });
  } catch {
    unauthorized('Invalid access token');
  }

  if (
    typeof payload === 'string' ||
    payload.type !== 'access' ||
    typeof payload.sub !== 'string' ||
    typeof payload.sid !== 'string'
  ) {
    unauthorized('Invalid access token');
  }

  if (!isPositiveIntegerString(payload.sub) || !isPositiveIntegerString(payload.sid)) {
    unauthorized('Invalid access token');
  }

  let tenantId: bigint | undefined;
  if (payload.tid !== undefined) {
    if (typeof payload.tid !== 'string' || !isPositiveIntegerString(payload.tid)) {
      unauthorized('Invalid access token');
    }
    tenantId = BigInt(payload.tid);
  }

  const userId = BigInt(payload.sub);
  const sessionId = BigInt(payload.sid);

  // Session validity and user status in a single round-trip (per-request latency matters).
  const [user] = await executeAuthSql(() => prisma.$queryRaw<AuthUserRecord[]>`
    SELECT u.id, u.username, u.email, u.password_hash, u.status, u.failed_login_count, u.locked_until
    FROM auth_sessions s
    JOIN auth_users u ON u.id = s.user_id
    WHERE s.id = ${sessionId} AND s.user_id = ${userId}
      AND s.revoked_at IS NULL AND s.expires_at > NOW()
    LIMIT 1
  `);
  if (!user) unauthorized('Invalid access token');
  enforceUserCanLogin(user);

  const grants = await loadUserGrants(userId);
  return {
    userId,
    sessionId,
    ...(tenantId === undefined ? {} : { tenantId }),
    ...grants,
  };
}

export async function getMe(context: AuthContext) {
  const [user] = await executeAuthSql(() => prisma.$queryRaw<Array<{
    id: bigint;
    username: string;
    email: string | null;
    status: string;
    last_login_at: Date | null;
    created_at: Date;
    updated_at: Date;
  }>>`
    SELECT id, username, email, status, last_login_at, created_at, updated_at
    FROM auth_users
    WHERE id = ${context.userId}
    LIMIT 1
  `);

  if (!user) unauthorized('Invalid access token');
  return { ...user, roles: context.roles, permissions: context.permissions };
}

async function findUserByLogin(loginName: string) {
  const [user] = await executeAuthSql(() => prisma.$queryRaw<AuthUserRecord[]>`
    SELECT id, username, email, password_hash, status, failed_login_count, locked_until
    FROM auth_users
    WHERE username = ${loginName} OR email = ${loginName}
    LIMIT 1
  `);
  return user;
}

function enforceUserCanLogin(user: AuthUserRecord): void {
  if (user.status !== 'active') unauthorized('Invalid credentials');
  if (user.locked_until && user.locked_until > new Date()) unauthorized('Invalid credentials');
}

async function recordFailedLogin(userId: bigint) {
  const now = new Date();
  const lockedUntil = new Date(now.getTime() + LOCK_MINUTES * 60_000);
  await executeAuthSql(() => prisma.$executeRaw`
    UPDATE auth_users
    SET failed_login_count = failed_login_count + 1,
        locked_until = CASE
          WHEN failed_login_count + 1 >= ${MAX_FAILED_LOGINS} THEN ${lockedUntil}
          ELSE locked_until
        END,
        updated_at = ${now}
    WHERE id = ${userId}
  `);
}

async function resetFailedLogins(userId: bigint) {
  const now = new Date();
  await executeAuthSql(() => prisma.$executeRaw`
    UPDATE auth_users
    SET failed_login_count = 0, locked_until = NULL, last_login_at = ${now}, updated_at = ${now}
    WHERE id = ${userId}
  `);
}

async function createSession(userId: bigint, userAgent?: string, ipAddress?: string) {
  return runAuthTransaction(async (tx) => {
    const refreshToken = createRefreshToken();
    const refreshTokenHash = hashRefreshToken(refreshToken);
    const expiresAt = refreshExpiryDate();
    const now = new Date();
    await tx.$executeRaw`
      INSERT INTO auth_sessions (user_id, refresh_token_hash, user_agent, ip_address, expires_at, created_at, updated_at)
      VALUES (${userId}, ${refreshTokenHash}, ${userAgent ?? null}, ${ipAddress ?? null}, ${expiresAt}, ${now}, ${now})
    `;
    const inserted = await tx.$queryRaw<Array<{ id: bigint }>>`SELECT LAST_INSERT_ID() AS id`;

    const id = inserted[0]?.id;
    if (!id) serviceUnavailable('Auth session storage is unavailable');
    return { id, refreshToken };
  });
}

async function loadUserGrants(userId: bigint, client: Prisma.TransactionClient | typeof prisma = prisma) {
  const rows = await executeAuthSql(() => client.$queryRaw<PermissionRecord[]>`
    SELECT r.name AS role_name, p.name AS permission_name
    FROM auth_user_roles ur
    JOIN auth_roles r ON r.id = ur.role_id
    JOIN auth_role_permissions rp ON rp.role_id = r.id
    JOIN auth_permissions p ON p.id = rp.permission_id
    WHERE ur.user_id = ${userId}
  `);

  return {
    roles: [...new Set(rows.map((row) => row.role_name))],
    permissions: [...new Set(rows.map((row) => row.permission_name))],
  };
}

function issueTokenPair(
  userId: bigint,
  sessionId: bigint,
  refreshToken: string,
  grants: { roles: string[]; permissions: string[] },
) {
  const accessToken = jwt.sign(
    { sub: userId.toString(), sid: sessionId.toString(), type: 'access' },
    env.JWT_SECRET,
    { algorithm: 'HS256', expiresIn: ACCESS_TOKEN_TTL_SECONDS },
  );

  return {
    accessToken,
    refreshToken,
    tokenType: 'Bearer',
    expiresIn: ACCESS_TOKEN_TTL_SECONDS,
    roles: grants.roles,
    permissions: grants.permissions,
  };
}

function createRefreshToken() {
  return randomBytes(48).toString('base64url');
}

function hashRefreshToken(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

function refreshExpiryDate() {
  const date = new Date();
  date.setDate(date.getDate() + REFRESH_TOKEN_TTL_DAYS);
  return date;
}

function isPositiveIntegerString(value: string) {
  return /^[1-9]\d*$/.test(value);
}

async function runAuthTransaction<T>(operation: (tx: Prisma.TransactionClient) => Promise<T>) {
  try {
    return await prisma.$transaction(operation);
  } catch (error) {
    if (isMissingAuthStorage(error)) serviceUnavailable('Auth storage is not initialized');
    throw error;
  }
}

async function executeAuthSql<T>(operation: () => Promise<T>) {
  try {
    return await operation();
  } catch (error) {
    if (isMissingAuthStorage(error)) serviceUnavailable('Auth storage is not initialized');
    throw error;
  }
}

function isMissingAuthStorage(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return /auth_users|auth_sessions|auth_roles|auth_permissions|doesn't exist|does not exist|ER_NO_SUCH_TABLE/i.test(message);
}

async function auditSecurityEvent(action: string, actorId: string, details?: unknown) {
  try {
    await prisma.audit_logs.create({
      data: {
        actor_id: actorId,
        actor_role: 'system',
        action,
        entity_type: 'auth',
        details: details === undefined ? undefined : JSON.parse(JSON.stringify(details)),
      },
    });
  } catch {
    // Audit logging must not reveal credentials or block auth responses if storage is unavailable.
  }
}
