import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PRISMA_CONNECTION_LIMIT,
  MAX_PRISMA_CONNECTION_LIMIT,
  prismaDatasourceUrl,
  resolvePrismaConnectionLimit,
} from '../src/core/database/connection-url.js';

function queryParam(url: string | undefined, name: string): string | null {
  return new URL(url ?? '').searchParams.get(name);
}

describe('Prisma connection pool URL', () => {
  it('caps a per-process pool even when DATABASE_URL asks for 5', () => {
    const result = prismaDatasourceUrl(
      'mysql://app:secret@db.example:3306/bagaza?connection_limit=5&charset=utf8mb4',
    );
    const parsed = new URL(result ?? '');

    expect(parsed.searchParams.get('connection_limit')).toBe('2');
    expect(parsed.searchParams.get('charset')).toBe('utf8mb4');
    expect(parsed.hostname).toBe('db.example');
    expect(parsed.pathname).toBe('/bagaza');
  });

  it('keeps an explicitly lower URL limit', () => {
    expect(
      queryParam(prismaDatasourceUrl('mysql://u:p@host/db?connection_limit=1'), 'connection_limit'),
    ).toBe('1');
  });

  it('adds the default limit when DATABASE_URL has no query string', () => {
    expect(
      queryParam(prismaDatasourceUrl('mysql://u:p@host:3306/db'), 'connection_limit'),
    ).toBe(String(DEFAULT_PRISMA_CONNECTION_LIMIT));
  });

  it('supports a bounded per-process override for the API/worker split', () => {
    expect(resolvePrismaConnectionLimit('5', '3')).toBe(3);
    expect(resolvePrismaConnectionLimit('5', '99')).toBe(MAX_PRISMA_CONNECTION_LIMIT);
    expect(resolvePrismaConnectionLimit('5', 'not-a-number')).toBe(
      DEFAULT_PRISMA_CONNECTION_LIMIT,
    );
    expect(
      queryParam(
        prismaDatasourceUrl('mysql://u:p@host/db?connection_limit=5', '1'),
        'connection_limit',
      ),
    ).toBe('1');
  });

  it('leaves missing, malformed, or non-MySQL URLs untouched', () => {
    expect(prismaDatasourceUrl(undefined)).toBeUndefined();
    expect(prismaDatasourceUrl('not a url')).toBe('not a url');
    expect(prismaDatasourceUrl('postgresql://u:p@host/db?connection_limit=5')).toBe(
      'postgresql://u:p@host/db?connection_limit=5',
    );
  });
});
