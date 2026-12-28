import { describe, expect, it } from 'vitest';
import {
  CredentialCipherError,
  createCredentialKeyring,
  type CredentialCipherErrorCode,
  type CredentialKeyring,
} from '../src/core/security/credential-cipher.js';

const keyA = Buffer.alloc(32, 0x11).toString('base64');
const keyB = Buffer.alloc(32, 0x22).toString('base64');
const purpose = 'whatsapp:access_token';
const secret = 'EAAG-secret-token-value-1234567890';

function expectCipherError(
  operation: () => unknown,
  code: CredentialCipherErrorCode,
): CredentialCipherError {
  try {
    operation();
  } catch (error) {
    expect(error).toBeInstanceOf(CredentialCipherError);
    expect((error as CredentialCipherError).code).toBe(code);
    return error as CredentialCipherError;
  }
  throw new Error(`Expected CredentialCipherError(${code})`);
}

function flipFirstCharacter(value: string): string {
  const first = value.at(0);
  return `${first === 'A' ? 'B' : 'A'}${value.slice(1)}`;
}

describe('tenant-bound credential cipher', () => {
  it('encrypts and decrypts with a versioned envelope and unique IVs', () => {
    const cipher = createCredentialKeyring({ currentKeyId: 'k1', keys: { k1: keyA } });
    const first = cipher.encrypt(10n, purpose, secret);
    const second = cipher.encrypt(10n, purpose, secret);

    expect(first).toMatch(/^v1\.k1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(first).not.toBe(second);
    expect(first).not.toContain(secret);
    expect(first.split('.')).toHaveLength(5);
    expect(cipher.decrypt(10n, purpose, first)).toBe(secret);
    expect(cipher.decrypt(10n, purpose, second)).toBe(secret);
    expect(cipher.currentKeyId).toBe('k1');
    expect(cipher.keyIds).toEqual(['k1']);
  });

  it('supports UTF-8 credentials and raw byte keys', () => {
    const cipher = createCredentialKeyring({
      currentKeyId: 'raw',
      keys: { raw: new Uint8Array(32).fill(7) },
    });
    const value = 'رمز-واتساب-🔐-token';
    const envelope = cipher.encrypt(5n, 'whatsapp:verify_token', value);

    expect(envelope.startsWith('v1.raw.')).toBe(true);
    expect(cipher.decrypt(5n, 'whatsapp:verify_token', envelope)).toBe(value);
  });

  it('binds ciphertext to tenant and purpose through authenticated AAD', () => {
    const cipher = createCredentialKeyring({ currentKeyId: 'k1', keys: { k1: keyA } });
    const envelope = cipher.encrypt(10n, purpose, secret);

    const wrongTenant = expectCipherError(
      () => cipher.decrypt(11n, purpose, envelope),
      'DECRYPT_FAILED',
    );
    const wrongPurpose = expectCipherError(
      () => cipher.decrypt(10n, 'whatsapp:verify_token', envelope),
      'DECRYPT_FAILED',
    );
    expect(wrongTenant.message).not.toContain(secret);
    expect(wrongPurpose.message).not.toContain(secret);
  });

  it('rejects tampered envelope parts, malformed envelopes, and unknown keys', () => {
    const cipher = createCredentialKeyring({ currentKeyId: 'k1', keys: { k1: keyA } });
    const envelope = cipher.encrypt(10n, purpose, secret);
    const parts = envelope.split('.');

    expectCipherError(
      () => cipher.decrypt(10n, purpose, [...parts.slice(0, 4), flipFirstCharacter(parts[4])].join('.')),
      'DECRYPT_FAILED',
    );
    expectCipherError(
      () => cipher.decrypt(10n, purpose, [...parts.slice(0, 3), flipFirstCharacter(parts[3]), parts[4]].join('.')),
      'DECRYPT_FAILED',
    );
    expectCipherError(
      () => cipher.decrypt(10n, purpose, [...parts.slice(0, 2), flipFirstCharacter(parts[2]), ...parts.slice(3)].join('.')),
      'DECRYPT_FAILED',
    );
    expectCipherError(
      () => cipher.decrypt(10n, purpose, ['v2', ...parts.slice(1)].join('.')),
      'INVALID_ENVELOPE',
    );
    expectCipherError(
      () => cipher.decrypt(10n, purpose, ['v1', 'k9', ...parts.slice(2)].join('.')),
      'UNKNOWN_KEY',
    );

    for (const malformed of [
      '',
      'not-an-envelope',
      'v1.k1.only.three',
      'v1.k1.!!!!.AAAA.AAAA',
      ['v1', 'k1', parts[2], parts[3]].join('.'),
      ['v1', 'k1', 'AAAA', parts[3], parts[4]].join('.'),
      ['v1', 'bad key', parts[2], parts[3], parts[4]].join('.'),
    ]) {
      expectCipherError(() => cipher.decrypt(10n, purpose, malformed), 'INVALID_ENVELOPE');
    }
  });

  it('rotates to the current key while old envelopes remain decryptable', () => {
    const original = createCredentialKeyring({
      currentKeyId: 'k1',
      keys: { k1: keyA },
    });
    const oldEnvelope = original.encrypt(10n, purpose, secret);

    const rotating = createCredentialKeyring({
      currentKeyId: 'k2',
      keys: { k1: keyA, k2: keyB },
    });
    const rotated = rotating.rotate(10n, purpose, oldEnvelope);

    expect(rotated.startsWith('v1.k2.')).toBe(true);
    expect(rotated).not.toBe(oldEnvelope);
    expect(rotating.decrypt(10n, purpose, oldEnvelope)).toBe(secret);
    expect(rotating.decrypt(10n, purpose, rotated)).toBe(secret);
    expectCipherError(
      () => rotating.rotate(11n, purpose, oldEnvelope),
      'DECRYPT_FAILED',
    );

    const retired = createCredentialKeyring({ currentKeyId: 'k2', keys: { k2: keyB } });
    expectCipherError(() => retired.decrypt(10n, purpose, oldEnvelope), 'UNKNOWN_KEY');
    expect(retired.decrypt(10n, purpose, rotated)).toBe(secret);
  });

  it('rejects weak or malformed keyrings and context values', () => {
    expectCipherError(
      () => createCredentialKeyring({ currentKeyId: 'k1', keys: {} }),
      'INVALID_KEYRING',
    );
    expectCipherError(
      () => createCredentialKeyring({ currentKeyId: 'missing', keys: { k1: keyA } }),
      'INVALID_KEYRING',
    );
    expectCipherError(
      () => createCredentialKeyring({ currentKeyId: 'k1', keys: { k1: 'short' } }),
      'INVALID_KEYRING',
    );
    expectCipherError(
      () => createCredentialKeyring({ currentKeyId: 'k1', keys: { k1: Buffer.alloc(16).toString('base64') } }),
      'INVALID_KEYRING',
    );
    expectCipherError(
      () => createCredentialKeyring({ currentKeyId: 'k1', keys: { k1: 'not base64 at all!!' } }),
      'INVALID_KEYRING',
    );
    expectCipherError(
      () => createCredentialKeyring({ currentKeyId: 'bad key', keys: { 'bad key': keyA } }),
      'INVALID_KEYRING',
    );

    const cipher = createCredentialKeyring({ currentKeyId: 'k1', keys: { k1: keyA } });
    expectCipherError(() => cipher.encrypt(0n, purpose, secret), 'INVALID_CONTEXT');
    expectCipherError(() => cipher.encrypt(-1n, purpose, secret), 'INVALID_CONTEXT');
    expectCipherError(() => cipher.encrypt(10n, 'WhatsApp:Access', secret), 'INVALID_CONTEXT');
    expectCipherError(() => cipher.encrypt(10n, '', secret), 'INVALID_CONTEXT');
    expectCipherError(() => cipher.encrypt(10n, purpose, ''), 'INVALID_PLAINTEXT');
    expectCipherError(
      () => cipher.encrypt(10n, purpose, 'a'.repeat(64 * 1024 + 1)),
      'INVALID_PLAINTEXT',
    );
    expectCipherError(
      () => cipher.decrypt(0n, purpose, 'v1.k1.AAAA.AAAA.AAAA'),
      'INVALID_CONTEXT',
    );

    const envelope = cipher.encrypt(10n, purpose, secret);
    const leaked = expectCipherError(
      () => cipher.rotate(0n, purpose, envelope),
      'INVALID_CONTEXT',
    );
    expect(leaked.message).not.toContain(secret);
    expect((cipher as CredentialKeyring).currentKeyId).toBe('k1');
  });
});
