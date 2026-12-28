import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const appJs = readFileSync(new URL('../public/admin/app.js', import.meta.url), 'utf8');
const ecosystem = readFileSync(new URL('../ecosystem.config.cjs', import.meta.url), 'utf8');

describe('admin UI Arabic API error handling', () => {
  it('maps schema, Meta, 409, and 500/connection errors to Arabic messages', () => {
    expect(appJs).toContain('function apiErrorMessage');
    expect(appJs).toContain("code === 'SCHEMA_NOT_READY'");
    expect(appJs).toContain("code === 'META_NOT_CONFIGURED'");
    expect(appJs).toContain('max_user_connections');
    expect(appJs).toContain('Free-form attachments.*24 hours');
    expect(appJs).toContain('انتهت نافذة الـ24 ساعة للمحادثة');
    expect(appJs).toContain('ضغط على اتصالات قاعدة البيانات');
    expect(appJs).not.toContain('toast(error.message');
  });

  it('keeps initial admin and WhatsApp loads sequential', () => {
    expect(appJs).not.toContain(
      'const [summary, trend, recent] = await Promise.all([',
    );
    expect(appJs).not.toContain(
      'const [threadsResult, quickRepliesResult, templates, orderOptions] = await Promise.all([',
    );
    expect(appJs).not.toContain('const [catalog, threadsResult] = await Promise.all([');
  });

  it('keeps per-process Prisma pools inside the shared max_user_connections budget', () => {
    expect(ecosystem).toContain("PRISMA_CONNECTION_LIMIT: '3'");
    expect(ecosystem).toContain("PRISMA_CONNECTION_LIMIT: '1'");
  });
});
