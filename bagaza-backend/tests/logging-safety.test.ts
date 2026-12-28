import { describe, expect, it } from 'vitest';
import { safeErrorContext } from '../src/core/errors/safe-error.js';
import { buildLoggerOptions, LOG_REDACT_PATHS } from '../src/core/logger/logger.js';
import { isAllowedUploadPath } from '../src/core/plugins/static.js';

describe('log and upload safety helpers', () => {
  it('describes errors without message, stack, meta, or embedded secrets', () => {
    const error = Object.assign(
      new Error('connect failed mysql://user:top-secret@db.example/app?password=leak'),
      { code: 'P1001', meta: { password: 'top-secret' } },
    );
    const context = safeErrorContext(error);
    expect(context).toEqual({ errorName: 'Error', prismaCode: 'P1001' });
    expect(JSON.stringify(context)).not.toContain('top-secret');
    expect(JSON.stringify(context)).not.toContain('connect failed');
  });

  it('keeps only identifier-like custom error codes', () => {
    expect(
      safeErrorContext(Object.assign(new Error('boom'), { name: 'WhatsAppProviderError', code: 'rate_limited' })),
    ).toEqual({ errorName: 'WhatsAppProviderError', errorCode: 'rate_limited' });
    expect(safeErrorContext({ name: 'bad name with spaces', code: 'secret value: abc' })).toEqual({
      errorName: 'Error',
    });
  });

  it('configures redaction for credentials, tokens, cookies, and database URLs', () => {
    const options = buildLoggerOptions();
    expect(options.redact).toMatchObject({ censor: '[REDACTED]', remove: false });
    const paths = (options.redact as { paths: string[] }).paths;
    expect(paths).toBe(LOG_REDACT_PATHS);
    for (const expected of [
      'req.headers.authorization',
      'req.headers.cookie',
      'password',
      'refreshToken',
      'accessToken',
      '*.secret',
      'DATABASE_URL',
    ]) {
      expect(paths).toContain(expected);
    }
  });

  it('serves only validated image extensions from the upload directory', () => {
    expect(isAllowedUploadPath('/photo.jpg')).toBe(true);
    expect(isAllowedUploadPath('/photo.JPEG')).toBe(true);
    expect(isAllowedUploadPath('/photo.png')).toBe(true);
    expect(isAllowedUploadPath('/photo.webp')).toBe(true);
    expect(isAllowedUploadPath('/photo.svg')).toBe(false);
    expect(isAllowedUploadPath('/photo.html')).toBe(false);
    expect(isAllowedUploadPath('/../secret.jpg')).toBe(false);
    expect(isAllowedUploadPath('/nested\\secret.jpg')).toBe(false);
    expect(isAllowedUploadPath('/notes.txt')).toBe(false);
    expect(isAllowedUploadPath('/.env')).toBe(false);
  });
});
