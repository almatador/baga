import { badRequest } from '../http/route-utils.js';

/**
 * Canonicalizes Egyptian phone numbers so CRM de-duplication actually works.
 *
 * Examples (all → +201012345678):
 *   01012345678
 *   +201012345678
 *   00201012345678
 *   20 101 234 5678
 */
export function normalizePhone(input: string): string {
  let digits = String(input).replace(/[^\d]/g, '');

  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.startsWith('0') && digits.length === 11) digits = `20${digits.slice(1)}`;
  if (digits.startsWith('20') && digits.length === 12) {
    // already international
  } else if (digits.length < 10) {
    throw badRequest('Invalid phone number');
  }

  if (!/^\d{10,15}$/.test(digits)) throw badRequest('Invalid phone number');
  return `+${digits}`;
}

/** Last 9 digits — used for fuzzy matching when historical data has mixed formats. */
export function phoneSuffix(phone: string): string {
  return String(phone).replace(/[^\d]/g, '').slice(-9);
}
