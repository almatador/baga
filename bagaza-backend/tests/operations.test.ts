import { describe, expect, it } from 'vitest';
import { toCsv } from '../src/core/utils/csv.js';
import { detectImageType } from '../src/domains/products/services/upload.service.js';
import {
  assertWebhookPaymentMatch,
  assertPaymentIntentAllowed,
  signWebhookPayload,
  verifyWebhookSignature,
} from '../src/domains/payments/services/payments.service.js';
import {
  extractAddress,
  isCancelMessage,
  looksLikeAddress,
} from '../src/domains/whatsapp/services/conversation.service.js';
import { phoneFromJid } from '../src/domains/whatsapp/services/inbound.service.js';
import { codCollectionAmounts } from '../src/domains/orders/services/cod.service.js';
import { money } from '../src/core/utils/money.js';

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

  it('matches provider and supplied amount against the payment intent', () => {
    const intent = { provider: 'paymob', amount: '75.00' };
    expect(() => assertWebhookPaymentMatch(intent, 'paymob', '75.00')).not.toThrow();
    expect(() => assertWebhookPaymentMatch(intent, 'stripe', '75.00')).toThrow(/provider mismatch/i);
    expect(() => assertWebhookPaymentMatch(intent, 'paymob', '74.99')).toThrow(/amount mismatch/i);
    expect(() => assertWebhookPaymentMatch(intent, 'paymob', 'bad')).toThrow(/amount mismatch/i);
  });
});

describe('COD-only payment scope', () => {
  it('blocks new online payment intents for COD orders and retains legacy prepaid handling', () => {
    expect(() => assertPaymentIntentAllowed('cod')).toThrow(/COD-only release scope/i);
    expect(() => assertPaymentIntentAllowed('prepaid')).not.toThrow();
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

describe('COD collection amounts', () => {
  it('defaults to full collection and computes no remaining balance', () => {
    const amounts = codCollectionAmounts(money('125.00'));
    expect(amounts.collected.toFixed(2)).toBe('125.00');
    expect(amounts.uncollected.toFixed(2)).toBe('0.00');
  });

  it('tracks partial or zero collection as a remaining customer receivable', () => {
    expect(codCollectionAmounts(money('125.00'), '80.25').uncollected.toFixed(2)).toBe('44.75');
    expect(codCollectionAmounts(money('125.00'), 0).uncollected.toFixed(2)).toBe('125.00');
  });

  it('rejects negative, over-total, and malformed collection values', () => {
    expect(() => codCollectionAmounts(money('125.00'), -1)).toThrow(/cannot be negative/i);
    expect(() => codCollectionAmounts(money('125.00'), 125.01)).toThrow(/exceeds order total/i);
    expect(() => codCollectionAmounts(money('125.00'), 'invalid')).toThrow(/invalid collected amount/i);
  });
});
