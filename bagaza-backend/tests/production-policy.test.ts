import { describe, expect, it } from 'vitest';
import {
  isWeakJwtSecret,
  liveSendConfigurationIssues,
  normalizeCorsOrigins,
  productionPolicyIssues,
} from '../src/core/config/production-policy.js';

const strongJwtSecret = 'K7mP9xQ2vR8tW4zN6bC3dF5gH1jL0sUe';

describe('production environment policy', () => {
  it('accepts a strong production configuration with an explicit HTTPS origin', () => {
    expect(
      productionPolicyIssues({
        nodeEnv: 'production',
        jwtSecret: strongJwtSecret,
        corsOrigins: 'https://admin.bagaza.test',
        liveSendEnabled: false,
        whatsappProvider: 'disabled',
        whatsappMetaEnabled: false,
      }),
    ).toEqual([]);
  });

  it('rejects weak or placeholder JWT secrets in production', () => {
    expect(isWeakJwtSecret('a'.repeat(64))).toBe(true);
    expect(isWeakJwtSecret('test-only-secret-that-is-long-enough-32chars')).toBe(true);
    expect(isWeakJwtSecret('change-me-change-me-change-me-change-me')).toBe(true);
    expect(isWeakJwtSecret('short')).toBe(true);
    expect(isWeakJwtSecret(strongJwtSecret)).toBe(false);
  });

  it('rejects wildcard, credentialed, path-bearing, and non-HTTPS production origins', () => {
    expect(() => normalizeCorsOrigins('*', { requireHttps: true })).toThrow(/Wildcard/);
    expect(() => normalizeCorsOrigins('http://admin.bagaza.test', { requireHttps: true })).toThrow(/https/);
    expect(() => normalizeCorsOrigins('https://user:pass@admin.bagaza.test', { requireHttps: true })).toThrow(/credentials/);
    expect(() => normalizeCorsOrigins('https://admin.bagaza.test/path', { requireHttps: true })).toThrow(/path/);
    expect(() => normalizeCorsOrigins('not a url', { requireHttps: true })).toThrow(/absolute/);
    expect(normalizeCorsOrigins(' https://admin.bagaza.test/ , https://ops.bagaza.test ', { requireHttps: true }))
      .toEqual(['https://admin.bagaza.test', 'https://ops.bagaza.test']);
  });

  it('reports CORS and secret issues through production policy', () => {
    const issues = productionPolicyIssues({
      nodeEnv: 'production',
      jwtSecret: 'weak',
      corsOrigins: '*',
      liveSendEnabled: false,
      whatsappProvider: 'disabled',
      whatsappMetaEnabled: false,
    });
    expect(issues).toHaveLength(2);
    expect(issues[0]).toMatch(/JWT_SECRET/);
    expect(issues[1]).toMatch(/CORS_ORIGINS: Wildcard/);
  });

  it('fails closed when live sending is enabled without the Meta Cloud API provider configuration', () => {
    expect(
      liveSendConfigurationIssues({
        liveSendEnabled: false,
        whatsappProvider: 'disabled',
        whatsappMetaEnabled: false,
      }),
    ).toEqual([]);

    expect(
      liveSendConfigurationIssues({
        liveSendEnabled: true,
        whatsappProvider: 'disabled',
        whatsappMetaEnabled: false,
      }),
    ).toEqual([
      'WHATSAPP_LIVE_SEND_ENABLED=true requires WHATSAPP_PROVIDER=meta-cloud-api',
      'WHATSAPP_LIVE_SEND_ENABLED=true requires WHATSAPP_META_ENABLED=true',
      'WHATSAPP_LIVE_SEND_ENABLED=true requires WHATSAPP_META_ACCESS_TOKEN',
      'WHATSAPP_LIVE_SEND_ENABLED=true requires WHATSAPP_META_PHONE_NUMBER_ID',
    ]);

    expect(
      liveSendConfigurationIssues({
        liveSendEnabled: true,
        whatsappProvider: 'meta-cloud-api',
        whatsappMetaEnabled: true,
        whatsappMetaAccessToken: 'configured-test-token',
        whatsappMetaPhoneNumberId: '123456789',
      }),
    ).toEqual([]);
  });
});
