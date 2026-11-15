import type { Prisma } from '@prisma/client';
import { addMoney, money, moneyToString, ZERO, type Money } from '../../../core/utils/money.js';

type Tx = Prisma.TransactionClient;

export type LedgerLine = {
  account: string;
  debit?: Money;
  credit?: Money;
  note?: string;
};

/**
 * Third-party balance ledger.
 *
 * Scope decision (documented in PRD §9): this ledger tracks balances we owe or are owed
 * (customers, suppliers, delivery agents, cash). It is NOT a full double-entry P&L —
 * revenue and COGS are computed from orders/order_items snapshots.
 *
 * Every posting is balanced: sum(debit) === sum(credit). Unbalanced postings throw.
 */
export async function postLedger(
  tx: Tx,
  input: { refType: string; refId: bigint; lines: LedgerLine[]; note?: string },
) {
  const totalDebit = addMoney(...input.lines.map((l) => l.debit ?? ZERO));
  const totalCredit = addMoney(...input.lines.map((l) => l.credit ?? ZERO));

  if (!totalDebit.equals(totalCredit)) {
    throw new Error(
      `Unbalanced ledger posting for ${input.refType}:${input.refId} — debit ${moneyToString(totalDebit)} vs credit ${moneyToString(totalCredit)}`,
    );
  }

  const rows = input.lines
    .filter((line) => !(line.debit ?? ZERO).isZero() || !(line.credit ?? ZERO).isZero())
    .map((line) => ({
      account: line.account,
      debit: money(line.debit ?? ZERO),
      credit: money(line.credit ?? ZERO),
      ref_type: input.refType,
      ref_id: input.refId,
      note: line.note ?? input.note,
    }));

  if (rows.length === 0) return;
  await tx.ledger_entries.createMany({ data: rows });
}

export const accounts = {
  customerReceivable: (customerId: number | bigint) => `receivable:customer:${customerId}`,
  supplier: (supplierId: number | bigint) => `supplier:${supplierId}`,
  agentCash: (agentId: number | bigint) => `agent_cash:${agentId}`,
  revenue: 'revenue',
  cash: 'cash',
  purchases: 'purchases',
} as const;

/**
 * Postings for the full order lifecycle. Each pair is balanced on its own:
 *   approve  : DR receivable / CR revenue         (+ DR purchases / CR supplier when sourced)
 *   collect  : DR agent_cash  / CR receivable
 *   settle   : DR cash        / CR agent_cash
 *   cancel   : reverse of approve
 *   return   : reverse of approve (refund handled operationally)
 */
export const orderPostings = {
  approved: (input: {
    customerId: number;
    total: Money;
    cost: Money;
    supplierId?: bigint | null;
  }): LedgerLine[] => {
    const lines: LedgerLine[] = [
      { account: accounts.customerReceivable(input.customerId), debit: input.total },
      { account: accounts.revenue, credit: input.total },
    ];
    if (!input.cost.isZero()) {
      lines.push({ account: accounts.purchases, debit: input.cost });
      lines.push({
        account: input.supplierId ? accounts.supplier(input.supplierId) : accounts.cash,
        credit: input.cost,
      });
    }
    return lines;
  },

  collected: (input: { customerId: number; agentId: bigint; amount: Money }): LedgerLine[] => [
    { account: accounts.agentCash(input.agentId), debit: input.amount },
    { account: accounts.customerReceivable(input.customerId), credit: input.amount },
  ],

  /** Prepaid money lands in company cash before/without a courier. */
  prepaidReceived: (input: { customerId: number; amount: Money }): LedgerLine[] => [
    { account: accounts.cash, debit: input.amount },
    { account: accounts.customerReceivable(input.customerId), credit: input.amount },
  ],

  settled: (input: { agentId: bigint; amount: Money }): LedgerLine[] => [
    { account: accounts.cash, debit: input.amount },
    { account: accounts.agentCash(input.agentId), credit: input.amount },
  ],

  reversed: (input: {
    customerId: number;
    total: Money;
    cost: Money;
    supplierId?: bigint | null;
  }): LedgerLine[] => {
    const lines: LedgerLine[] = [
      { account: accounts.revenue, debit: input.total },
      { account: accounts.customerReceivable(input.customerId), credit: input.total },
    ];
    if (!input.cost.isZero()) {
      lines.push({
        account: input.supplierId ? accounts.supplier(input.supplierId) : accounts.cash,
        debit: input.cost,
      });
      lines.push({ account: accounts.purchases, credit: input.cost });
    }
    return lines;
  },

  /**
   * Money going back to the customer after a delivery.
   * The receivable is already cleared at that point, so the credit lands on the
   * account the cash actually leaves from: the courier's cash or the company cash.
   */
  refunded: (input: {
    total: Money;
    cost: Money;
    refundAccount: string;
    costAccount?: string;
  }): LedgerLine[] => {
    const lines: LedgerLine[] = [
      { account: accounts.revenue, debit: input.total },
      { account: input.refundAccount, credit: input.total },
    ];
    if (!input.cost.isZero()) {
      lines.push({ account: input.costAccount ?? accounts.cash, debit: input.cost });
      lines.push({ account: accounts.purchases, credit: input.cost });
    }
    return lines;
  },
};

export async function accountBalance(account: string, tx?: Tx) {
  const client = tx ?? (await import('../../../core/database/index.js')).prisma;
  const agg = await client.ledger_entries.aggregate({
    where: { account },
    _sum: { debit: true, credit: true },
  });
  return money(agg._sum.debit ?? 0).minus(money(agg._sum.credit ?? 0));
}

/** Cash currently in the agent's hands: debits to agent_cash minus settled credits. */
export function agentCashBalance(agentId: bigint, tx?: Tx) {
  return accountBalance(accounts.agentCash(agentId), tx);
}

/**
 * Records cash handed back by an agent.
 * The amount can never exceed what the ledger says the agent is holding, so a
 * settlement can never invent money.
 */
export async function createSettlement(
  input: { agentId: bigint; amount: Money; method?: string; note?: string },
  actor: { type: string; id?: bigint | null },
) {
  const { prisma } = await import('../../../core/database/index.js');
  const { conflict } = await import('../../../core/http/route-utils.js');

  return prisma.$transaction(async (tx) => {
    const due = await agentCashBalance(input.agentId, tx);
    if (due.lte(ZERO)) conflict('This agent has no outstanding cash to settle');
    if (input.amount.gt(due)) {
      conflict(
        `Settlement ${moneyToString(input.amount)} exceeds outstanding cash ${moneyToString(due)}`,
      );
    }

    const settlement = await tx.cash_settlements.create({
      data: {
        agent_id: input.agentId,
        amount: input.amount,
        method: input.method ?? 'cash',
        note: input.note ?? null,
      },
    });

    await postLedger(tx, {
      refType: 'settlement',
      refId: BigInt(settlement.id),
      lines: orderPostings.settled({ agentId: input.agentId, amount: input.amount }),
      note: `Cash settlement by ${actor.type}${actor.id ? ` ${actor.id}` : ''}`,
    });

    return settlement;
  });
}
