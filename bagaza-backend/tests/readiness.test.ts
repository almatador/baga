import { beforeEach, describe, expect, it, vi } from 'vitest';

const { prisma, rawResults } = vi.hoisted(() => ({
  prisma: {
    $queryRaw: vi.fn(),
    $executeRaw: vi.fn(),
    $transaction: vi.fn(),
    audit_logs: { create: vi.fn() },
  },
  rawResults: {
    query: [] as unknown[],
    execute: 1,
  },
}));

vi.mock('../src/core/database/index.js', () => ({
  prisma,
  transaction: (fn: (tx: unknown) => Promise<unknown>) => prisma.$transaction(fn),
}));

describe('/ready and /health endpoints', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prisma.$queryRaw.mockImplementation(async () => rawResults.query);
  });

  it('reports ready when the database answers', async () => {
    const { buildApp } = await import('../src/app.js');
    const app = await buildApp();
    const response = await app.inject({ method: 'GET', url: '/ready' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      success: true,
      status: 'ready',
      service: 'bagaza-backend',
      checks: { database: 'ok' },
    });
    await app.close();
  });

  it('returns 503 and hides connection details when the database is down', async () => {
    prisma.$queryRaw.mockRejectedValue(new Error('connect ECONNREFUSED mysql://user:secret@db'));
    const { buildApp } = await import('../src/app.js');
    const app = await buildApp();
    const response = await app.inject({ method: 'GET', url: '/ready' });
    expect(response.statusCode).toBe(503);
    const body = response.json();
    expect(body).toMatchObject({
      success: false,
      status: 'not_ready',
      checks: { database: 'down' },
    });
    expect(response.body).not.toContain('ECONNREFUSED');
    expect(response.body).not.toContain('secret');
    await app.close();
  });

  it('keeps /health as a liveness response while exposing degraded database state', async () => {
    prisma.$queryRaw.mockRejectedValue(new Error('db unavailable'));
    const { buildApp } = await import('../src/app.js');
    const app = await buildApp();
    const response = await app.inject({ method: 'GET', url: '/health' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ status: 'degraded', database: 'down' });
    expect(response.body).not.toContain('db unavailable');
    await app.close();
  });
});
