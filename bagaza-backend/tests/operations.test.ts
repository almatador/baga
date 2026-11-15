import { describe, expect, it } from 'vitest';
import { toCsv } from '../src/core/utils/csv.js';
import { detectImageType } from '../src/domains/products/services/upload.service.js';
import {
  signWebhookPayload,
  verifyWebhookSignature,
} from '../src/domains/payments/services/payments.service.js';
import {
  extractAddress,
  isCancelMessage,
  looksLikeAddress,
} from '../src/domains/whatsapp/services/conversation.service.js';
import { phoneFromJid } from '../src/domains/whatsapp/services/inbound.service.js';

describe('payment webhook signatures', () => {
  const secret = 'a-very-secret-webhook-key';
  const body = '{"reference":"INSTAPAY-1-ABC","status":"paid"}';

  it('accepts a valid hex signature', () => {
    expect(verifyWebhookSignature(body, signWebhookPayload(body, secret), secret)).toBe(true);
  });

  it('accepts the sha256= header shape', () => {
    expect(
      verifyWebhookSignature(body, `sha256=${signWebhookPayload(body, secret)}`, secret),
    ).toBe(true);
  });

  it('rejects a tampered body, a wrong secret and malformed signatures', () => {
    const signature = signWebhookPayload(body, secret);
    expect(verifyWebhookSignature(`${body} `, signature, secret)).toBe(false);
    expect(verifyWebhookSignature(body, signature, 'another-secret')).toBe(false);
    expect(verifyWebhookSignature(body, 'deadbeef', secret)).toBe(false);
    expect(verifyWebhookSignature(body, undefined, secret)).toBe(false);
  });
});

describe('CSV export', () => {
  it('starts with a BOM so Excel renders Arabic', () => {
    const csv = toCsv(['الاسم'], [['حقيبة']]);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv).toContain('الاسم');
  });

  it('escapes quotes, commas and newlines', () => {
    const csv = toCsv(['a'], [['x,"y"\nz']], { bom: false });
    expect(csv).toContain('"x,""y""\nz"');
  });

  it('neutralises spreadsheet formula injection', () => {
    const csv = toCsv(['a'], [['=SUM(A1:A2)'], ['+2010'], ['-5'], ['@cmd']], { bom: false });
    expect(csv).toContain("'=SUM(A1:A2)");
    expect(csv).toContain("'+2010");
    expect(csv).toContain("'-5");
    expect(csv).toContain("'@cmd");
  });
});

describe('image byte sniffing', () => {
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
  const jpeg = Buffer.from('ffd8ffe000104a464946000101010060', 'hex');
  const webp = Buffer.from('524946461200000057454250565038', 'hex');

  it('detects the formats we accept', () => {
    expect(detectImageType(png)).toBe('image/png');
    expect(detectImageType(jpeg)).toBe('image/jpeg');
    expect(detectImageType(webp)).toBe('image/webp');
  });

  it('rejects anything else, however it is labelled', () => {
    expect(detectImageType(Buffer.from('<svg></svg>'))).toBeNull();
    expect(detectImageType(Buffer.alloc(4))).toBeNull();
  });
});

describe('conversation helpers', () => {
  it('recognises cancel messages in Arabic and English', () => {
    expect(isCancelMessage('الغاء')).toBe(true);
    expect(isCancelMessage('  إلغاء ')).toBe(true);
    expect(isCancelMessage('cancel')).toBe(true);
    expect(isCancelMessage('أسود')).toBe(false);
  });

  it('strips polite prefixes from an address', () => {
    expect(extractAddress('العنوان: القاهرة - مدينة نصر - شارع عباس - عمارة 12')).toBe(
      'القاهرة - مدينة نصر - شارع عباس - عمارة 12',
    );
  });

  it('never mistakes a colour or a price question for an address', () => {
    expect(extractAddress('أسود')).toBeNull();
    expect(extractAddress('بكام؟')).toBeNull();
    expect(looksLikeAddress('بكام؟')).toBe(false);
    expect(looksLikeAddress('شارع عباس العقاد عمارة 12')).toBe(true);
  });

  it('resolves phones from personal and group JIDs', () => {
    expect(phoneFromJid('201012345678@s.whatsapp.net')).toBe('+201012345678');
    expect(phoneFromJid('201012345678:12@s.whatsapp.net')).toBe('+201012345678');
    expect(phoneFromJid('123@g.us')).toBeNull();
  });
});
