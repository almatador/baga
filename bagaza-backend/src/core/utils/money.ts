import { Prisma } from '@prisma/client';

/**
 * Money helpers.
 *
 * Rule: money never touches `number` arithmetic. Use Prisma.Decimal end-to-end.
 * The database stores DECIMAL(10,2); converting through JS floats loses cents.
 */
export type Money = Prisma.Decimal;

export const ZERO: Money = new Prisma.Decimal(0);

export function money(value: string | number | Prisma.Decimal): Money {
  if (value instanceof Prisma.Decimal) return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(`Invalid money value: ${value}`);
    return new Prisma.Decimal(value.toFixed(2));
  }
  return new Prisma.Decimal(value);
}

export function addMoney(...values: Money[]): Money {
  return values.reduce((acc, value) => acc.plus(value), ZERO);
}

export function subtractMoney(a: Money, b: Money): Money {
  return a.minus(b);
}

export function multiplyMoney(value: Money, quantity: number): Money {
  return value.mul(quantity);
}

export function isNegative(value: Money): boolean {
  return value.isNegative();
}

export function maxMoney(...values: Money[]): Money {
  return values.reduce((max, value) => (value.gt(max) ? value : max), values[0] ?? ZERO);
}

/** Rounds to 2 decimals using half-up, the same rule MySQL applies on DECIMAL(10,2) writes. */
export function roundMoney(value: Money): Money {
  return value.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

export function moneyToString(value: Money): string {
  return roundMoney(value).toFixed(2);
}

/** Accepts "123", "123.4", 123.4 or a Decimal from an API payload. */
export function parseMoneyInput(value: unknown): Money | null {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Prisma.Decimal) return roundMoney(value);
  const text = String(value).trim();
  if (!/^-?\d+(\.\d{1,2})?$/.test(text)) return null;
  return roundMoney(new Prisma.Decimal(text));
}
