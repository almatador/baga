import { describe, expect, it } from 'vitest';
import { matchesProductionHost, verifyStagingIdentity } from '../scripts/staging-safety.js';

const base = {
  stagingUrl: 'mysql://user:secret@stage.example.net:3306/bagaza_stage',
  expectedHost: 'stage.example.net',
  expectedPort: '3306',
  expectedSchema: 'bagaza_stage',
  expectedDbUser: 'user',
  expectedEnvironment: 'staging',
  configuredUrl: 'mysql://user:secret@stage.example.net:3306/bagaza_stage',
  productionHosts: ['prod.example.net'],
};

describe('staging identity guard', () => {
  it('accepts a matching non-production MySQL staging identity', () => {
    expect(verifyStagingIdentity(base)).toEqual({ host: 'stage.example.net', schema: 'bagaza_stage' });
  });
  it('rejects a production host and its subdomains', () => {
    expect(matchesProductionHost('prod.example.net', ['prod.example.net'])).toBe(true);
    expect(matchesProductionHost('db.prod.example.net', ['prod.example.net'])).toBe(true);
    expect(() => verifyStagingIdentity({ ...base, stagingUrl: 'mysql://user:p@db.prod.example.net:3306/bagaza_stage', expectedHost: 'db.prod.example.net', configuredUrl: 'mysql://user:p@db.prod.example.net:3306/bagaza_stage' })).toThrow('production-host denylist entry');
  });
  it('supports wildcard and case-insensitive denylist entries', () => {
    expect(matchesProductionHost('DB.PROD.EXAMPLE.NET', ['*.prod.example.net'])).toBe(true);
  });
  it('rejects host/schema and configured URL mismatches', () => {
    expect(() => verifyStagingIdentity({ ...base, expectedHost: 'other.example.net' })).toThrow('host/schema do not match');
    expect(() => verifyStagingIdentity({ ...base, configuredUrl: 'mysql://u:p@other.example.net/bagaza_stage' })).toThrow('must exactly match');
    expect(() => verifyStagingIdentity({ ...base, expectedSchema: 'other' })).toThrow('host/schema do not match');
  });
  it('fails closed for missing or malformed denylist entries', () => {
    expect(() => verifyStagingIdentity({ ...base, productionHosts: [] })).toThrow('production-host denylist');
    expect(() => verifyStagingIdentity({ ...base, productionHosts: ['bad/path'] })).toThrow('Invalid host');
  });
  it('rejects non-MySQL database URLs', () => {
    expect(() => verifyStagingIdentity({ ...base, stagingUrl: 'postgresql://u:p@stage.example.net/bagaza_stage', configuredUrl: 'postgresql://u:p@stage.example.net/bagaza_stage' })).toThrow('must use MySQL');
  });
  it('rejects a wrong port, user, empty denylist item, or broad wildcard', () => {
    expect(() => verifyStagingIdentity({ ...base, expectedPort: '3307' })).toThrow('host/schema do not match');
    expect(() => verifyStagingIdentity({ ...base, expectedDbUser: 'other' })).toThrow('host/schema do not match');
    expect(() => verifyStagingIdentity({ ...base, productionHosts: ['prod.example.net', ''] })).toThrow('missing or malformed');
    expect(() => verifyStagingIdentity({ ...base, productionHosts: ['*.com'] })).toThrow('too broad');
  });
  it('normalizes an IPv6 host and rejects an encoded wrong database user', () => {
    const ipv6 = {
      ...base,
      stagingUrl: 'mysql://stage%5Fuser:secret@[::1]:3306/bagaza_stage',
      configuredUrl: 'mysql://stage%5Fuser:secret@[::1]:3306/bagaza_stage',
      expectedHost: '[::1]',
      expectedDbUser: 'stage_user',
      productionHosts: ['prod.example.net'],
    };
    expect(verifyStagingIdentity(ipv6)).toEqual({ host: '[::1]', schema: 'bagaza_stage' });
    expect(() => verifyStagingIdentity({ ...ipv6, expectedDbUser: 'wrong' })).toThrow('host/schema do not match');
  });
});
