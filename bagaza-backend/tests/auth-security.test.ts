import { beforeEach, describe, expect, it, vi } from 'vitest';

const authMocks = vi.hoisted(() => ({
  login: vi.fn(),
  logout: vi.fn(),
  refreshSession: vi.fn(),
  verifyAccessToken: vi.fn(),
  getMe: vi.fn(),
  changePassword: vi.fn(),
}));

const dbMocks = vi.hoisted(() => ({
  queryRaw: vi.fn(),
}));

vi.mock('../src/domains/auth/services/auth.service.js', () => authMocks);
vi.mock('../src/core/database/index.js', () => ({
  prisma: { $queryRaw: dbMocks.queryRaw },
  transaction: vi.fn(),
}));

describe('auth and authorization enforcement', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    dbMocks.queryRaw.mockResolvedValue([{ '1': 1 }]);
  });

  it('keeps health public', async () => {
    const { buildApp } = await import('../src/app.js');
    const app = await buildApp();

    const response = await app.inject({ method: 'GET', url: '/health' });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      success: true,
      status: 'ok',
      service: 'bagaza-backend',
      database: 'ok',
    });
    await app.close();
  });

  it('reports degraded without leaking details when the database is unreachable', async () => {
    dbMocks.queryRaw.mockRejectedValue(new Error('connect ECONNREFUSED 127.0.0.1:3306'));
    const { buildApp } = await import('../src/app.js');
    const app = await buildApp();

    const response = await app.inject({ method: 'GET', url: '/health' });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body).toMatchObject({ success: false, status: 'degraded', database: 'down' });
    expect(response.body).not.toContain('ECONNREFUSED');
    await app.close();
  });

  it('blocks business routes without authentication', async () => {
    const { buildApp } = await import('../src/app.js');
    const app = await buildApp();

    const response = await app.inject({ method: 'GET', url: '/products' });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toMatchObject({
      success: false,
      error: { code: 'UNAUTHORIZED' },
    });
    expect(authMocks.verifyAccessToken).not.toHaveBeenCalled();
    await app.close();
  });

  it('blocks valid users without the required permission', async () => {
    authMocks.verifyAccessToken.mockResolvedValue({
      userId: 1n,
      sessionId: 1n,
      roles: ['sales'],
      permissions: ['products.read'],
    });
    const { buildApp } = await import('../src/app.js');
    const app = await buildApp();

    const response = await app.inject({
      method: 'POST',
      url: '/products',
      headers: { authorization: 'Bearer valid-token' },
      payload: {
        name: 'Shirt',
        buy_price: 100,
        sell_price: 150,
        size: 'L',
        quantity: 1,
        userId: 999,
        role: 'admin',
      },
    });

    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({
      success: false,
      error: { code: 'FORBIDDEN' },
    });
    await app.close();
  });

  it('logs in through the auth service without exposing the password', async () => {
    authMocks.login.mockResolvedValue({
      accessToken: 'access',
      refreshToken: 'refresh',
      tokenType: 'Bearer',
      expiresIn: 900,
      roles: ['admin'],
      permissions: ['products.read'],
    });
    const { buildApp } = await import('../src/app.js');
    const app = await buildApp();

    const response = await app.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { login: 'admin', password: 'secret-password' },
    });

    const body = response.json();
    expect(response.statusCode).toBe(200);
    expect(body).toMatchObject({ success: true, data: { tokenType: 'Bearer' } });
    expect(JSON.stringify(body)).not.toContain('secret-password');
    expect(authMocks.login).toHaveBeenCalledWith(expect.objectContaining({ login: 'admin' }));
    await app.close();
  });

  it('rejects reused or invalid refresh tokens through the auth service', async () => {
    authMocks.refreshSession.mockRejectedValue(
      Object.assign(new Error('Invalid refresh token'), {
        statusCode: 401,
        code: 'UNAUTHORIZED',
      }),
    );
    const { buildApp } = await import('../src/app.js');
    const app = await buildApp();

    const response = await app.inject({
      method: 'POST',
      url: '/auth/refresh',
      payload: { refreshToken: 'old-refresh-token-that-is-long-enough' },
    });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toMatchObject({
      success: false,
      error: { code: 'UNAUTHORIZED', message: 'Invalid refresh token' },
    });
    await app.close();
  });

  it('logs out only an authenticated session', async () => {
    authMocks.verifyAccessToken.mockResolvedValue({
      userId: 1n,
      sessionId: 2n,
      roles: ['admin'],
      permissions: [],
    });
    authMocks.logout.mockResolvedValue(undefined);
    const { buildApp } = await import('../src/app.js');
    const app = await buildApp();

    const response = await app.inject({
      method: 'POST',
      url: '/auth/logout',
      headers: { authorization: 'Bearer valid-token' },
    });

    expect(response.statusCode).toBe(200);
    expect(authMocks.logout).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 1n, sessionId: 2n }),
    );
    await app.close();
  });

  it('changes the authenticated user password and rejects short new passwords', async () => {
    authMocks.verifyAccessToken.mockResolvedValue({
      userId: 1n,
      sessionId: 2n,
      roles: ['admin'],
      permissions: [],
    });
    authMocks.changePassword.mockResolvedValue({ changed: true });
    const { buildApp } = await import('../src/app.js');
    const app = await buildApp();

    const unchanged = await app.inject({
      method: 'POST',
      url: '/auth/change-password',
      headers: { authorization: 'Bearer valid-token' },
      payload: { currentPassword: 'old-password-value', newPassword: 'short' },
    });
    expect(unchanged.statusCode).toBe(400);
    expect(authMocks.changePassword).not.toHaveBeenCalled();

    const response = await app.inject({
      method: 'POST',
      url: '/auth/change-password',
      headers: { authorization: 'Bearer valid-token' },
      payload: { currentPassword: 'old-password-value', newPassword: 'new-password-value' },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ success: true, data: { changed: true } });
    expect(response.body).not.toContain('old-password-value');
    expect(response.body).not.toContain('new-password-value');
    expect(authMocks.changePassword).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 1n, sessionId: 2n }),
      { currentPassword: 'old-password-value', newPassword: 'new-password-value' },
    );
    await app.close();
  });
});
