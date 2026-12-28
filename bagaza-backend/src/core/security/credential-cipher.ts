import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const ENVELOPE_VERSION = 'v1';
const ALGORITHM = 'aes-256-gcm';
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const MAX_PLAINTEXT_BYTES = 64 * 1024;

const KEY_ID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;
const PURPOSE_PATTERN = /^[a-z0-9][a-z0-9:._-]{0,63}$/;
const BASE64_PATTERN = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;

export type CredentialCipherErrorCode =
  | 'INVALID_KEYRING'
  | 'INVALID_CONTEXT'
  | 'INVALID_PLAINTEXT'
  | 'INVALID_ENVELOPE'
  | 'UNKNOWN_KEY'
  | 'DECRYPT_FAILED';

/** Safe cipher error: messages never include key material, plaintext, or envelopes. */
export class CredentialCipherError extends Error {
  readonly code: CredentialCipherErrorCode;

  constructor(code: CredentialCipherErrorCode, message: string) {
    super(message);
    this.name = 'CredentialCipherError';
    this.code = code;
  }
}

export type CredentialKeyringOptions = {
  /** Key id used for new encryptions; must exist in `keys`. */
  currentKeyId: string;
  /** 32-byte AES-256 keys as base64 strings or raw byte arrays, keyed by id. */
  keys: Record<string, string | Uint8Array>;
};

export type CredentialKeyring = {
  readonly currentKeyId: string;
  readonly keyIds: readonly string[];
  encrypt(tenantId: bigint, purpose: string, plaintext: string): string;
  decrypt(tenantId: bigint, purpose: string, envelope: string): string;
  /** Decrypt with the envelope's key and re-encrypt with the current key. */
  rotate(tenantId: bigint, purpose: string, envelope: string): string;
};

function cipherError(code: CredentialCipherErrorCode, message: string): CredentialCipherError {
  return new CredentialCipherError(code, message);
}

function decodeKey(keyId: string, value: string | Uint8Array): Buffer {
  let buffer: Buffer;

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed || !BASE64_PATTERN.test(trimmed)) {
      throw cipherError('INVALID_KEYRING', `Credential key "${keyId}" must be valid base64`);
    }
    buffer = Buffer.from(trimmed, 'base64');
  } else if (value instanceof Uint8Array) {
    buffer = Buffer.from(value);
  } else {
    throw cipherError('INVALID_KEYRING', `Credential key "${keyId}" must be base64 or bytes`);
  }

  if (buffer.length !== KEY_BYTES) {
    buffer.fill(0);
    throw cipherError(
      'INVALID_KEYRING',
      `Credential key "${keyId}" must decode to exactly ${KEY_BYTES} bytes`,
    );
  }

  return buffer;
}

function assertScope(tenantId: bigint, purpose: string): Buffer {
  if (typeof tenantId !== 'bigint' || tenantId <= 0n) {
    throw cipherError('INVALID_CONTEXT', 'Tenant id must be a positive bigint');
  }
  if (typeof purpose !== 'string' || !PURPOSE_PATTERN.test(purpose)) {
    throw cipherError('INVALID_CONTEXT', 'Credential purpose is invalid');
  }

  return Buffer.from(
    `bagaza:credential:${ENVELOPE_VERSION}:tenant:${tenantId.toString()}:purpose:${purpose}`,
    'utf8',
  );
}

function decodeBase64UrlPart(
  part: string,
  expectedBytes: number | null,
  label: string,
): Buffer {
  if (!part || !BASE64URL_PATTERN.test(part)) {
    throw cipherError('INVALID_ENVELOPE', `Credential envelope ${label} is invalid`);
  }
  const buffer = Buffer.from(part, 'base64url');
  if (buffer.toString('base64url') !== part) {
    throw cipherError('INVALID_ENVELOPE', `Credential envelope ${label} is invalid`);
  }
  if (expectedBytes !== null && buffer.length !== expectedBytes) {
    throw cipherError('INVALID_ENVELOPE', `Credential envelope ${label} is invalid`);
  }
  if (!buffer.length) {
    throw cipherError('INVALID_ENVELOPE', `Credential envelope ${label} is invalid`);
  }
  return buffer;
}

/**
 * Creates a tenant-bound credential cipher backed by a rotating AES-256-GCM
 * keyring. Ciphertext is authenticated with AAD binding the tenant id and
 * purpose, so a value copied to another tenant or field fails authentication.
 */
export function createCredentialKeyring(options: CredentialKeyringOptions): CredentialKeyring {
  if (!options || typeof options !== 'object') {
    throw cipherError('INVALID_KEYRING', 'Credential keyring options are required');
  }
  if (typeof options.currentKeyId !== 'string' || !KEY_ID_PATTERN.test(options.currentKeyId)) {
    throw cipherError('INVALID_KEYRING', 'Current credential key id is invalid');
  }
  if (!options.keys || typeof options.keys !== 'object' || Array.isArray(options.keys)) {
    throw cipherError('INVALID_KEYRING', 'Credential keys mapping is required');
  }

  const entries = Object.entries(options.keys);
  if (!entries.length) {
    throw cipherError('INVALID_KEYRING', 'Credential keyring must contain at least one key');
  }

  const keys = new Map<string, Buffer>();
  try {
    for (const [keyId, material] of entries) {
      if (!KEY_ID_PATTERN.test(keyId)) {
        throw cipherError('INVALID_KEYRING', 'Credential key id is invalid');
      }
      keys.set(keyId, decodeKey(keyId, material));
    }
  } catch (error) {
    for (const key of keys.values()) key.fill(0);
    throw error;
  }

  const currentKey = keys.get(options.currentKeyId);
  if (!currentKey) {
    for (const key of keys.values()) key.fill(0);
    throw cipherError('INVALID_KEYRING', 'Current credential key id is missing from keyring');
  }
  const encryptionKey: Buffer = currentKey;

  const keyIds = Object.freeze([...keys.keys()]);
  const currentKeyId = options.currentKeyId;

  function encrypt(tenantId: bigint, purpose: string, plaintext: string): string {
    const aad = assertScope(tenantId, purpose);
    if (typeof plaintext !== 'string') {
      throw cipherError('INVALID_PLAINTEXT', 'Credential value must be a string');
    }
    const byteLength = Buffer.byteLength(plaintext, 'utf8');
    if (byteLength === 0) {
      throw cipherError('INVALID_PLAINTEXT', 'Credential value must not be empty');
    }
    if (byteLength > MAX_PLAINTEXT_BYTES) {
      throw cipherError('INVALID_PLAINTEXT', 'Credential value is too large');
    }

    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv(ALGORITHM, encryptionKey, iv);
    cipher.setAAD(aad);
    const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();

    return [
      ENVELOPE_VERSION,
      currentKeyId,
      iv.toString('base64url'),
      tag.toString('base64url'),
      ciphertext.toString('base64url'),
    ].join('.');
  }

  function decrypt(tenantId: bigint, purpose: string, envelope: string): string {
    const aad = assertScope(tenantId, purpose);
    if (typeof envelope !== 'string') {
      throw cipherError('INVALID_ENVELOPE', 'Credential envelope is invalid');
    }

    const parts = envelope.split('.');
    if (parts.length !== 5 || parts[0] !== ENVELOPE_VERSION) {
      throw cipherError('INVALID_ENVELOPE', 'Credential envelope is invalid');
    }

    const [, keyId, ivPart, tagPart, ciphertextPart] = parts;
    if (!KEY_ID_PATTERN.test(keyId)) {
      throw cipherError('INVALID_ENVELOPE', 'Credential envelope key id is invalid');
    }
    const key = keys.get(keyId);
    if (!key) {
      throw cipherError('UNKNOWN_KEY', 'Credential encryption key is not available');
    }

    const iv = decodeBase64UrlPart(ivPart, IV_BYTES, 'iv');
    const tag = decodeBase64UrlPart(tagPart, TAG_BYTES, 'tag');
    const ciphertext = decodeBase64UrlPart(ciphertextPart, null, 'ciphertext');

    try {
      const decipher = createDecipheriv(ALGORITHM, key, iv);
      decipher.setAAD(aad);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    } catch {
      throw cipherError('DECRYPT_FAILED', 'Credential could not be decrypted');
    }
  }

  function rotate(tenantId: bigint, purpose: string, envelope: string): string {
    return encrypt(tenantId, purpose, decrypt(tenantId, purpose, envelope));
  }

  return Object.freeze({ currentKeyId, keyIds, encrypt, decrypt, rotate });
}
