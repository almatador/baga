import { badRequest } from '../../../core/http/route-utils.js';
import { money, parseMoneyInput, subtractMoney, ZERO, type Money } from '../../../core/utils/money.js';

/** Normalize courier COD collection and derive the still-uncollected balance. */
export function codCollectionAmounts(
  orderTotal: Money | string | number,
  collectedInput?: string | number | null,
): { collected: Money; uncollected: Money } {
  const total = money(orderTotal);
  const collected =
    collectedInput === null || collectedInput === undefined || collectedInput === ''
      ? total
      : parseMoneyInput(collectedInput);

  if (!collected) badRequest('Invalid collected amount');
  if (collected.lt(ZERO)) badRequest('Collected amount cannot be negative');
  if (collected.gt(total)) {
    badRequest(`Collected amount ${collected.toFixed(2)} exceeds order total ${total.toFixed(2)}`);
  }

  return { collected, uncollected: subtractMoney(total, collected) };
}
