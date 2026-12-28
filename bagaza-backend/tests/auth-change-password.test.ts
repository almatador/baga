import { beforeEach, describe, expect, it, vi } from 'vitest';

const { prisma, bcryptMock } = vi.hoisted(() => ({
  prisma: {
    $queryRaw: vi.fn(),
    $executeRaw: vi.fn(),
    $transaction: vi.fn(),
    audit_logs: { create: vi.fn() },
  },
  bcryptMock: {
    compare: vi.fn(),
    hash: vi.fn(),
  },
}));

vi.mock('../src/core/database/index.js', () => ({
  prisma,
  transaction: (fn: (tx: unknown) => Promise<unknown>) => prisma.$transaction(fn),
}));
vi.mock('bcrypt', () => ({
  default: bcryptMock,
  compare: bcryptMock.compare,
  hash: bcryptMock.hash,
}));

const context = {
  userId: 7n,
  sessionId: 11n,
  roles: ['admin'],
  permissions: ['users.manage'],
};

const userRow = {
  id: 7n,
  username: 'admin',
  email: null,
  password_hash: 'old-hash',
  status: 'active',
  failed_login_count: 0,
  locked_until: null,
};

describe('auth.changePassword', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prisma.$transaction.mockImplementation(async (fn: (tx: typeof prisma) => Promise<unknown>) => fn(prisma));
    prisma.$queryRaw.mockResolvedValue([userRow]);
    prisma.$executeRaw.mockResolvedValue(1);
    prisma.audit_logs.create.mockResolvedValue({});
    bcryptMock.compare.mockResolvedValue(true);
    bcryptMock.hash.mockResolvedValue('new-hash');
  });

  it('changes the password, revokes other sessions, and audits without secrets', async () => {
    const { changePassword } = await import('../src/domains/auth/services/auth.service.js');
    const result = await changePassword(context, {
      currentPassword: 'old-password-value',
      newPassword: 'new-password-value',
    });

    expect(result).toEqual({ changed: true });
    expect(bcryptMock.compare).toHaveBeenCalledWith('old-password-value', 'old-hash');
    expect(bcryptMock.hash).toHaveBeenCalledWith('new-password-value', 12);
    expect(prisma.$executeRaw).toHaveBeenCalledTimes(2);
    expect(prisma.audit_logs.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          actor_id: '7',
          action: 'auth.change_password',
        }),
      }),
    );
    const auditJson = JSON.stringify(prisma.audit_logs.create.mock.calls);
    expect(auditJson).not.toContain('old-password-value');
    expect(auditJson).not.toContain('new-password-value');
    expect(auditJson).not.toContain('new-hash');
  });

  it('rejects an incorrect current password without changing data', async () => {
    bcryptMock.compare.mockResolvedValue(false);
    const { changePassword } = await import('../src/domains/auth/services/auth.service.js');

    await expect(
      changePassword(context, {
        currentPassword: 'wrong-password',
        newPassword: 'new-password-value',
      }),
    ).rejects.toMatchObject({ statusCode: 400, code: 'BAD_REQUEST' });

    expect(bcryptMock.hash).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.audit_logs.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ action: 'auth.change_password_failed' }),
      }),
    );
  });

  it('rejects reusing the same password before querying the user', async () => {
    const { changePassword } = await import('../src/domains/auth/services/auth.service.js');

    await expect(
      changePassword(context, {
        currentPassword: 'same-password-value',
        newPassword: 'same-password-value',
      }),
    ).rejects.toMatchObject({ statusCode: 400, code: 'BAD_REQUEST' });

    expect(prisma.$queryRaw).not.toHaveBeenCalled();
    expect(bcryptMock.hash).not.toHaveBeenCalled();
  });
});
