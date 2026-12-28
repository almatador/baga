import jwt from 'jsonwebtoken';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { prisma } = vi.hoisted(() => ({
  prisma: {
    $transaction: vi.fn(),
    $queryRaw: vi.fn(),
    $executeRaw: vi.fn(),
    audit_logs: {
      create: vi.fn(),
    },
  },
}));

vi.mock('../src/core/database/index.js', () => ({
  prisma,
  transaction: (fn: (tx: unknown) => Promise<unknown>) => prisma.$transaction(fn),
}));

describe('auth service hardening', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prisma.$transaction.mockImplementation(async (operation) => operation(prisma));
  });

  it('rejects signed JWTs with malformed numeric identifiers without querying the database', async () => {
    const { verifyAccessToken } = await import('../src/domains/auth/services/auth.service.js');
    const token = jwt.sign(
      { type: 'access', sub: 'not-a-number', sid: '1' },
      process.env.JWT_SECRET!,
      { algorithm: 'HS256' },
    );

    await expect(verifyAccessToken(token)).rejects.toMatchObject({
      statusCode: 401,
      code: 'UNAUTHORIZED',
    });
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('rejects malformed signed tenant claims before querying the database', async () => {
    const { verifyAccessToken } = await import('../src/domains/auth/services/auth.service.js');
    for (const tid of ['0', '-1', '1.5', 'abc', '01']) {
      const token = jwt.sign(
        { type: 'access', sub: '1', sid: '1', tid },
        process.env.JWT_SECRET!,
        { algorithm: 'HS256' },
      );
      await expect(verifyAccessToken(token)).rejects.toMatchObject({ statusCode: 401 });
    }
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('propagates a valid signed tenant claim to the auth context', async () => {
    const { verifyAccessToken } = await import('../src/domains/auth/services/auth.service.js');
    const future = new Date(Date.now() + 60_000);
    prisma.$queryRaw
      .mockResolvedValueOnce([{
        id: 2n,
        username: 'admin',
        email: null,
        password_hash: 'hash',
        status: 'active',
        failed_login_count: 0,
        locked_until: null,
      }])
      .mockResolvedValueOnce([]);
    const token = jwt.sign(
      { type: 'access', sub: '2', sid: '3', tid: '15' },
      process.env.JWT_SECRET!,
      { algorithm: 'HS256', expiresIn: 60 },
    );
    const context = await verifyAccessToken(token);
    expect(context).toMatchObject({
      userId: 2n,
      sessionId: 3n,
      tenantId: 15n,
    });
  });

  it('rejects expired JWTs without leaking verification details', async () => {
    const { verifyAccessToken } = await import('../src/domains/auth/services/auth.service.js');
    const token = jwt.sign(
      { type: 'access', sub: '1', sid: '1' },
      process.env.JWT_SECRET!,
      { algorithm: 'HS256', expiresIn: -1 },
    );

    await expect(verifyAccessToken(token)).rejects.toMatchObject({
      statusCode: 401,
      code: 'UNAUTHORIZED',
      message: 'Invalid access token',
    });
  });

  it('does not create a rotated refresh session when revocation update affects no rows', async () => {
    const { refreshSession } = await import('../src/domains/auth/services/auth.service.js');
    const future = new Date(Date.now() + 60_000);
    prisma.$queryRaw
      .mockResolvedValueOnce([{ id: 1n, user_id: 2n, revoked_at: null, expires_at: future, refresh_token_hash: 'hash' }])
      .mockResolvedValueOnce([{ id: 2n, username: 'admin', email: null, password_hash: 'hash', status: 'active', failed_login_count: 0, locked_until: null }]);
    prisma.$executeRaw.mockResolvedValueOnce(0);

    await expect(refreshSession('refresh-token-value')).rejects.toMatchObject({
      statusCode: 401,
      code: 'UNAUTHORIZED',
    });

    const executeSql = prisma.$executeRaw.mock.calls.map((call) => String(call[0]));
    expect(executeSql.some((sql) => sql.includes('INSERT INTO auth_sessions'))).toBe(false);
  });
});
