import { describe, expect, it } from 'vitest';
import {
  validateDownloadedMedia,
  validateMediaDescriptor,
  validateMetaMediaDownloadUrl,
  sniffMediaMimeType,
  WHATSAPP_MEDIA_MAX_BYTES,
} from '../src/domains/whatsapp/services/media-policy.js';

const bytes = (...parts: Array<number[] | string>) =>
  new Uint8Array(
    Buffer.concat(parts.map((part) => (typeof part === 'string' ? Buffer.from(part) : Buffer.from(part)))),
  );

const jpeg = bytes([0xff, 0xd8, 0xff, 0xe0], [0x00, 0x10], 'JFIF');
const png = bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], [0, 0, 0, 0]);
const webp = bytes('RIFF', [0, 0, 0, 0], 'WEBP', [0, 0, 0, 0]);
const ogg = bytes('OggS', [0, 2], 'opus');
const mp3Id3 = bytes('ID3', [4, 0, 0], 'frame');
const mp3Sync = bytes([0xff, 0xfb, 0x90, 0x64]);
const mp4Video = bytes([0, 0, 0, 0x18], 'ftypisom', [0, 0, 0, 0]);
const m4aAudio = bytes([0, 0, 0, 0x18], 'ftypM4A ', [0, 0, 0, 0]);
const pdf = bytes('%PDF-1.7', [0x0a]);
const unknownMp4 = bytes([0, 0, 0, 0x18], 'ftypqt  ', [0, 0, 0, 0]);

describe('WhatsApp media policy', () => {
  it('allows only explicit media types and normalizes declared MIME parameters', () => {
    const allowed: Array<[string, string]> = [
      ['image/jpeg', 'jpg'],
      ['image/png', 'png'],
      ['image/webp', 'webp'],
      ['audio/ogg', 'ogg'],
      ['audio/mpeg', 'mp3'],
      ['audio/mp4', 'm4a'],
      ['video/mp4', 'mp4'],
      ['application/pdf', 'pdf'],
    ];
    for (const [mimeType, extension] of allowed) {
      expect(
        validateMediaDescriptor({ mimeType, sizeBytes: 1234 }),
      ).toEqual({ ok: true, mimeType, extension, sizeBytes: 1234 });
    }

    expect(
      validateMediaDescriptor({ mimeType: 'Audio/OGG; codecs=opus', sizeBytes: 10 }),
    ).toEqual({ ok: true, mimeType: 'audio/ogg', extension: 'ogg', sizeBytes: 10 });

    for (const mimeType of [
      'text/html',
      'image/svg+xml',
      'image/gif',
      'application/javascript',
      'application/octet-stream',
      '',
      null,
      undefined,
    ]) {
      expect(validateMediaDescriptor({ mimeType, sizeBytes: 10 })).toEqual({
        ok: false,
        code: 'unsupported_media_type',
      });
    }
  });

  it('enforces size limits and rejects empty or malformed sizes', () => {
    for (const sizeBytes of [0]) {
      expect(validateMediaDescriptor({ mimeType: 'image/jpeg', sizeBytes })).toEqual({
        ok: false,
        code: 'empty_media',
      });
    }
    for (const sizeBytes of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '10', null]) {
      expect(validateMediaDescriptor({ mimeType: 'image/jpeg', sizeBytes })).toEqual({
        ok: false,
        code: 'invalid_size',
      });
    }
    expect(
      validateMediaDescriptor({ mimeType: 'image/jpeg', sizeBytes: WHATSAPP_MEDIA_MAX_BYTES + 1 }),
    ).toEqual({ ok: false, code: 'media_too_large' });
    expect(
      validateMediaDescriptor({ mimeType: 'application/pdf', sizeBytes: 11, maxBytes: 10 }),
    ).toEqual({ ok: false, code: 'media_too_large' });
    expect(
      validateMediaDescriptor({ mimeType: 'application/pdf', sizeBytes: 10, maxBytes: 10 }),
    ).toEqual({ ok: true, mimeType: 'application/pdf', extension: 'pdf', sizeBytes: 10 });

    for (const maxBytes of [0, -1, 1.5, Number.NaN]) {
      expect(() =>
        validateMediaDescriptor({ mimeType: 'image/jpeg', sizeBytes: 10, maxBytes }),
      ).toThrow(RangeError);
    }
  });

  it('sniffs allowlisted media signatures from bytes', () => {
    expect(sniffMediaMimeType(jpeg)).toBe('image/jpeg');
    expect(sniffMediaMimeType(png)).toBe('image/png');
    expect(sniffMediaMimeType(webp)).toBe('image/webp');
    expect(sniffMediaMimeType(ogg)).toBe('audio/ogg');
    expect(sniffMediaMimeType(mp3Id3)).toBe('audio/mpeg');
    expect(sniffMediaMimeType(mp3Sync)).toBe('audio/mpeg');
    expect(sniffMediaMimeType(mp4Video)).toBe('video/mp4');
    expect(sniffMediaMimeType(m4aAudio)).toBe('audio/mp4');
    expect(sniffMediaMimeType(pdf)).toBe('application/pdf');

    expect(sniffMediaMimeType(unknownMp4)).toBeNull();
    expect(sniffMediaMimeType(bytes('plain text'))).toBeNull();
    expect(sniffMediaMimeType(bytes([0xff, 0xd8]))).toBeNull();
    expect(sniffMediaMimeType('not bytes' as unknown as Uint8Array)).toBeNull();
  });

  it('requires downloaded bytes to match the declared allowlisted type', () => {
    expect(validateDownloadedMedia({ declaredMimeType: 'image/jpeg', bytes: jpeg })).toEqual({
      ok: true,
      mimeType: 'image/jpeg',
      extension: 'jpg',
      sizeBytes: jpeg.byteLength,
    });
    expect(validateDownloadedMedia({ declaredMimeType: 'image/png', bytes: jpeg })).toEqual({
      ok: false,
      code: 'media_type_mismatch',
    });
    expect(validateDownloadedMedia({ declaredMimeType: 'application/pdf', bytes: bytes('unknown') })).toEqual({
      ok: false,
      code: 'unverified_media_type',
    });
    expect(validateDownloadedMedia({ declaredMimeType: 'text/html', bytes: jpeg })).toEqual({
      ok: false,
      code: 'unsupported_media_type',
    });
    expect(validateDownloadedMedia({ declaredMimeType: 'image/jpeg', bytes: new Uint8Array() })).toEqual({
      ok: false,
      code: 'empty_media',
    });
    expect(
      validateDownloadedMedia({ declaredMimeType: 'image/jpeg', bytes: jpeg, maxBytes: 2 }),
    ).toEqual({ ok: false, code: 'media_too_large' });
  });

  it('accepts only HTTPS Meta media URLs on the explicit host allowlist', () => {
    const valid = validateMetaMediaDownloadUrl(
      'https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=abc123&ext=1',
    );
    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.url.hostname).toBe('lookaside.fbsbx.com');
      expect(valid.url.searchParams.get('mid')).toBe('abc123');
    }

    const upper = validateMetaMediaDownloadUrl('HTTPS://LOOKASIDE.FBSBX.COM/media/1?mid=1');
    expect(upper.ok).toBe(true);

    const cases: Array<[unknown, string]> = [
      ['http://lookaside.fbsbx.com/media/1', 'insecure_protocol'],
      ['ftp://lookaside.fbsbx.com/media/1', 'insecure_protocol'],
      ['https://user:pass@lookaside.fbsbx.com/media/1', 'credentials_not_allowed'],
      ['https://lookaside.fbsbx.com.evil.test/media/1', 'disallowed_host'],
      ['https://evil.test/lookaside.fbsbx.com/media/1', 'disallowed_host'],
      ['https://graph.facebook.com/media/1', 'disallowed_host'],
      ['https://lookaside.fbsbx.com:8443/media/1', 'disallowed_port'],
      ['https://lookaside.fbsbx.com/', 'invalid_url'],
      ['https://lookaside.fbsbx.com', 'invalid_url'],
      ['not a url', 'invalid_url'],
      ['', 'invalid_url'],
      [null, 'invalid_url'],
      [123, 'invalid_url'],
      [`https://lookaside.fbsbx.com/${'a'.repeat(4100)}`, 'invalid_url'],
    ];
    for (const [url, code] of cases) {
      expect(validateMetaMediaDownloadUrl(url), String(url)).toEqual({ ok: false, code });
    }
  });

  it('supports an explicit custom host allowlist without implicit subdomains', () => {
    expect(
      validateMetaMediaDownloadUrl('https://cdn.example.com/media/1', {
        allowedHosts: ['cdn.example.com'],
      }).ok,
    ).toBe(true);
    expect(
      validateMetaMediaDownloadUrl('https://lookaside.fbsbx.com/media/1', {
        allowedHosts: ['cdn.example.com'],
      }),
    ).toEqual({ ok: false, code: 'disallowed_host' });
    expect(
      validateMetaMediaDownloadUrl('https://cdn.example.com/media/1', { allowedHosts: [] }),
    ).toEqual({ ok: false, code: 'disallowed_host' });
  });
});
