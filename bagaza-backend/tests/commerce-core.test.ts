import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  addMoney,
  money,
  moneyToString,
  multiplyMoney,
  parseMoneyInput,
  roundMoney,
  subtractMoney,
  ZERO,
} from '../src/core/utils/money.js';
import { normalizePhone } from '../src/core/utils/phone.js';
import {
  canTransition,
  ORDER_STATUS,
  ORDER_TRANSITIONS,
  STOCK_HOLDING_STATUSES,
} from '../src/domains/orders/constants/order-state.js';
import {
  normalizeText,
  parseOrderMessage,
  type CatalogProduct,
} from '../src/domains/orders/services/intake.parser.js';

describe('money helpers', () => {
  it('never uses float arithmetic for cents', () => {
    const total = addMoney(money('0.10'), money('0.20'));
    expect(total.toFixed(2)).toBe('0.30');
    expect(total instanceof Prisma.Decimal).toBe(true);
  });

  it('multiplies and rounds half-up like MySQL DECIMAL(10,2)', () => {
    expect(moneyToString(multiplyMoney(money('19.995'), 1))).toBe('20.00');
    expect(moneyToString(roundMoney(money('2.345')))).toBe('2.35');
  });

  it('subtracts without drift', () => {
    expect(moneyToString(subtractMoney(money('100.00'), money('33.33')))).toBe('66.67');
  });

  it('accepts string and number money input and rejects garbage', () => {
    expect(parseMoneyInput('120')?.toFixed(2)).toBe('120.00');
    expect(parseMoneyInput(120.5)?.toFixed(2)).toBe('120.50');
    expect(parseMoneyInput('12.345')).toBeNull();
    expect(parseMoneyInput('abc')).toBeNull();
    expect(parseMoneyInput('')).toBeNull();
    expect(parseMoneyInput(null)).toBeNull();
  });

  it('keeps a zero constant', () => {
    expect(ZERO.isZero()).toBe(true);
  });
});

describe('phone normalisation', () => {
  it('normalises local, international and 00-prefixed numbers to one form', () => {
    for (const input of [
      '01012345678',
      '+201012345678',
      '00201012345678',
      '20 101 234 5678',
      '0101 234 5678',
    ]) {
      expect(normalizePhone(input)).toBe('+201012345678');
    }
  });

  it('rejects numbers that are too short', () => {
    expect(() => normalizePhone('12345')).toThrow();
  });
});

describe('order state machine', () => {
  it('covers every status in the transition table', () => {
    for (const status of ORDER_STATUS) {
      expect(ORDER_TRANSITIONS[status]).toBeDefined();
    }
  });

  it('allows only the documented forward path', () => {
    expect(canTransition('awaiting_admin', 'confirmed')).toBe(true);
    expect(canTransition('confirmed', 'preparing')).toBe(true);
    expect(canTransition('preparing', 'ready')).toBe(true);
    expect(canTransition('ready', 'out_for_delivery')).toBe(true);
    expect(canTransition('out_for_delivery', 'delivered')).toBe(true);
  });

  it('blocks skipping straight to delivered or leaving a final state', () => {
    expect(canTransition('awaiting_admin', 'delivered')).toBe(false);
    expect(canTransition('draft', 'delivered')).toBe(false);
    expect(canTransition('delivered', 'confirmed')).toBe(false);
    expect(canTransition('cancelled', 'confirmed')).toBe(false);
    expect(canTransition('returned', 'delivered')).toBe(false);
  });

  it('treats only stock-holding statuses as requiring a release on cancel', () => {
    expect([...STOCK_HOLDING_STATUSES]).toEqual([
      'confirmed',
      'preparing',
      'ready',
      'out_for_delivery',
    ]);
  });
});

describe('deterministic WhatsApp intake', () => {
  const catalog: CatalogProduct[] = [
    {
      id: 1,
      code: 'BGZ-P12',
      name: 'حقيبة جلد',
      availability_mode: 'stock',
      variants: [
        { id: 11, color: 'أسود', size: 'M', stock_qty: 5, reserved_qty: 0 },
        { id: 12, color: 'أسود', size: 'L', stock_qty: 2, reserved_qty: 0 },
        { id: 13, color: 'بيج', size: 'M', stock_qty: 0, reserved_qty: 0 },
      ],
    },
  ];

  it('folds Arabic orthography and Arabic-Indic digits', () => {
    expect(normalizeText('أسود ٣')).toBe('اسود 3');
    expect(normalizeText('بِيج')).toBe('بيج');
  });

  it('resolves the exact variant from code + colour + size', () => {
    const result = parseOrderMessage('BGZ-P12 أسود مقاس L عدد 2', catalog);
    expect(result.matched).toBe(true);
    if (!result.matched) return;
    expect(result.variantId).toBe(12);
    expect(result.quantity).toBe(2);
    expect(result.missing).toEqual([]);
  });

  it('defaults quantity to one and infers a size when only one exists for the colour', () => {
    const result = parseOrderMessage('bgz-p12 بيج', catalog);
    expect(result.matched).toBe(true);
    if (!result.matched) return;
    expect(result.variantId).toBe(13);
    expect(result.quantity).toBe(1);
    expect(result.missing).toEqual([]);
  });

  it('asks for the colour instead of guessing when several colours exist', () => {
    const result = parseOrderMessage('محتاجة BGZ-P12 مقاس M', catalog);
    expect(result.matched).toBe(true);
    if (!result.matched) return;
    expect(result.missing).toContain('اللون');
  });

  it('asks for the size instead of guessing when the colour has several sizes', () => {
    const result = parseOrderMessage('BGZ-P12 أسود', catalog);
    expect(result.matched).toBe(true);
    if (!result.matched) return;
    expect(result.missing).toContain('المقاس');
  });

  it('ignores messages without a known product code', () => {
    const result = parseOrderMessage('عندكم شنطة سوداء؟', catalog);
    expect(result.matched).toBe(false);
  });
});
