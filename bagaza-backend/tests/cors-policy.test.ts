import { describe, expect, it } from 'vitest';
import { corsOriginPolicy } from '../src/core/plugins/cors.js';

describe('CORS origin policy', () => {
  it('allows browser origins in development', () => {
    expect(corsOriginPolicy('development')).toBe(true);
  });

  it('disables cross-origin browser access by default outside development', () => {
    expect(corsOriginPolicy('production')).toBe(false);
    expect(corsOriginPolicy('test', '')).toBe(false);
  });

  it('allows only the explicit production origin allowlist', () => {
    expect(corsOriginPolicy('production', 'https://admin.example.com, https://ops.example.com ')).toEqual([
      'https://admin.example.com',
      'https://ops.example.com',
    ]);
  });

  it('rejects wildcard and non-HTTPS origins in production', () => {
    expect(() => corsOriginPolicy('production', '*')).toThrow(/Wildcard/);
    expect(() => corsOriginPolicy('production', 'http://admin.example.com')).toThrow(/https/);
  });
});
