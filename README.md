# BAGAZA

Backend for a WhatsApp-first handbag business: catalog and stock, orders coming
from WhatsApp messages, courier dispatch, cash collection and settlement, and a
bookkeeping ledger that stays balanced.

```
newbagaza/
└─ bagaza-backend/     Fastify + Prisma + MySQL API (the whole product today)
```

## Quick start

```powershell
cd bagaza-backend
npm install
Copy-Item .env.example .env     # then edit DATABASE_URL and JWT_SECRET
npx prisma migrate deploy
npm run db:seed                 # prints the first admin password ONCE
npm run dev
```

Health: <http://localhost:3000/health>

## Verify

```powershell
npm run build
npx vitest run
npx tsx scripts/smoke-commerce.ts <admin-password>
```

## Documentation

| Document | Purpose |
| --- | --- |
| [`bagaza-backend/docs/RUNBOOK.md`](bagaza-backend/docs/RUNBOOK.md) | install, migrate, run, WhatsApp worker, incidents |
| [`bagaza-backend/docs/IMPLEMENTATION-STATUS.md`](bagaza-backend/docs/IMPLEMENTATION-STATUS.md) | what is done, proven, missing |
| [`bagaza-backend/docs/PRD-vertical-slice.md`](bagaza-backend/docs/PRD-vertical-slice.md) | endpoint contract and flows |
| [`bagaza-backend/docs/GAP-ANALYSIS.md`](bagaza-backend/docs/GAP-ANALYSIS.md) | legacy gaps and blockers |

## Core rules

- Stock moves only through `stock_movements`, inside transactions.
- Money is `DECIMAL(10,2)` and `Prisma.Decimal` — never floats.
- Orders are the source of truth; legacy columns are mirrors of the first item.
- The WhatsApp intake parser is deterministic: it never takes the price from the
  message and asks instead of guessing colour/size.
