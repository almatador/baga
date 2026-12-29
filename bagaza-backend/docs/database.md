# Database

MySQL 8, accessed through Prisma. The live model definitions are in
[`prisma/schema.prisma`](../prisma/schema.prisma); Prisma validate is the
schema syntax gate. Generated model count changes with the checked-in schema;
consult that file rather than relying on a hard-coded count.

## Migrations (forward-only)

| Migration | Contents |
| --- | --- |
| `20261114000000_baseline` | freezes the legacy 37-table schema |
| `20261114010000_auth_and_commerce_core` | auth, variants, order items, history, deliveries, settlements, ledger, WhatsApp, distribution |
| `20261115000000_operations_extensions` | conversation state, admin notifications, order returns, payment intents, `orders.idempotency_key` |

`docs/completion/MASTER_PLAN.md` and `docs/completion/BLOCKERS.md` track the
SQL under `prisma/proposed-migrations/`. These files are not Prisma migrations
and must not be applied as part of normal deploys. Exception in status only:
`004_whatsapp_inbox_outbox.sql` was applied manually to the local development
database on 2026-12-26 and is not recorded in `_prisma_migrations`; do not re-run
it there. It has not been applied to Staging or Production. The other proposals
remain unapplied.

The third migration was designed as additive, but that is not authorization to
apply it to a live database. Validate migrations on isolated staging first and
obtain explicit approval before any production application. Container startup
rejects migration requests entirely in the current workflow.

### Fresh empty database

Replaying the historical migration files from zero is not valid: the baseline
file already contains some columns that a later migration adds again. For a
brand-new empty database only (for example a new Railway MySQL service), use the
reviewed snapshot `prisma/bootstrap/fresh-install.sql` generated from the current
`prisma/schema.prisma`, via the guarded one-time script described in
[`RAILWAY.md`](./RAILWAY.md). The script requires explicit approval, refuses any
schema containing existing tables, verifies the 72 expected tables, and is never
called by application startup. Existing databases must not use it.

Migration commands are disabled in the approved workflow. `npm run prisma:migrate`,
`npm run prisma:deploy`, and Docker startup fail closed. Direct Prisma database
commands load `prisma.config.js`, which requires explicit Staging identity,
matching URLs, a staging-only database-user attestation, approval flags, and a
valid production-host denylist. Prisma CLI does not load `.env` implicitly.
Using `--config` to select another configuration is unsupported and outside the
protected workflow; do not use it for database commands. The supplier proposal
is not yet installed under `prisma/migrations/`.

`npx prisma generate` and `npx prisma validate` are non-connecting schema tools;
the Prisma schema still requires `DATABASE_URL` to be set, so use an explicitly
synthetic URL for those commands when no real environment is intended.

Never edit an applied migration or apply a production migration without explicit
approval. Prepare schema changes as additive proposals until reviewed. A backup
does not replace approval or staging validation.

## Important tables

| Area | Tables |
| --- | --- |
| Auth | `auth_users`, `auth_roles`, `auth_permissions`, `auth_user_roles`, `auth_role_permissions`, `auth_sessions`, `auth_audit_logs` |
| Catalog | `products`, `product_variants`, `product_images`, `categories` |
| Stock | `stock_movements` (append-only; the only legal way to change stock) |
| Orders | `orders`, `order_items`, `order_status_history`, `order_returns` |
| Fulfilment | `deliveries`, `delivery_agents`, `cash_settlements` |
| Money | `ledger_entries` (third-party balances), `invoices`, `payment_intents` |
| WhatsApp | `whatsapp_events` (idempotency), `whatsapp_messages`, `whatsapp_sessions`, `whatsapp_groups`, `whatsapp_conversations` (multi-turn state, 30-min TTL) |
| Distribution | `platform_targets`, `distribution_jobs`, `distribution_attempts`, `product_group_sends` |
| Operations | `admin_notifications` (unread badge polling) |
| Settings / audit | `conversation_settings`, `whatsapp_settings`, `audit_logs` |
| Analytics / AI | Existing order, delivery, ledger, conversation tables; AI job metadata is local JSON, not a DB table |

### Concurrency & idempotency columns

| Column | Purpose |
| --- | --- |
| `orders.idempotency_key` (unique) | manual order creation replays instead of duplicating |
| `whatsapp_events.wa_message_id` (unique) | a WhatsApp message is processed once |
| `payment_intents.reference` (unique) | a provider reference maps to one intent |
| `payment_intents.status` | `pending` → `paid` / `failed`, flipped by compare-and-set so replayed webhooks never post cash twice |
| `distribution_jobs.idempotency_key` (unique) | one broadcast job per target per run |
| `whatsapp_conversations.phone` (unique) | one in-flight conversation per customer |

### `whatsapp_conversations`

| Column | Meaning |
| --- | --- |
| `phone` | `+20…`, the key for a DM conversation |
| `chat_jid` | the chat the customer is writing from (`…@s.whatsapp.net`) |
| `stage` | `awaiting_variant`, `awaiting_address` |
| `draft_json` | parsed items + resolved customer, replayed when the reply arrives |
| `expires_at` | 30 minutes after the last message; expired rows are ignored |

Rows are deleted when the flow completes, is cancelled, or expires.

## Compatibility rules

- `orders.product_id`, `orders.quantity`, `orders.total_price` are still `NOT NULL`
  legacy columns. The service writes them from the first order item.
- Legacy enum columns are `String` in Prisma; new tables use Prisma enums.
- `reservations` and `conversation_state` remain untouched for the old screens.

## Safe inspection

Use the centralized read-only Staging preflight only after the dedicated target
is provisioned and its environment identity is explicitly supplied:

```powershell
npm run staging:preflight
npm run prisma:staging:status
```

These commands connect to the database, so they were not run without verified
Staging credentials. Preflight runs only SELECT/SHOW statements and reports
identity, grants, MySQL version, and migration state. Migration status does not
apply SQL. The old `db-inspect.mjs`/`snapshot-data.mjs` entrypoints are disabled;
the latter exported PII and is not backup evidence. No recent Staging backup or
restore drill is verified. Before mutation, use an encrypted provider backup
and prove restore into a second isolated Staging target.

## Connection limits

The managed MySQL plan allows very few simultaneous connections (observed:
`max_user_connections = 5`). `connection_limit` is per Prisma client process, so
the old shared `connection_limit=5` let the API and the WhatsApp worker attempt
up to ten connections and hit the account cap. Always use the shared Prisma
singleton; `src/core/database/connection-url.ts` caps each process pool (default
`2`; `ecosystem.config.cjs` sets API `3` + worker `1` = `4`, leaving headroom for
one preflight/read-only script). Keep `DATABASE_URL`'s `connection_limit` at `2`
or lower for Prisma CLI/tools. Details, safe MySQL checks, and PM2 steps:
[`RUNBOOK.md`](./RUNBOOK.md) §9.

## Proposed supplier and automation schema changes

`suppliers.is_active` and `suppliers.updated_at` are present in Prisma schema; forward/rollback SQL is in `prisma/proposed-migrations/001_supplier_is_active.sql` and `001_supplier_is_active.rollback.sql`. They have not been applied to any database.

`automation_rules`, `automation_events`, and `automation_runs` are present in Prisma schema with proposed SQL and rollback in `prisma/proposed-migrations/002_automation_rules.sql` and `002_automation_rules.rollback.sql`. These models are design/storage only; no event producer, fan-out worker, rule executor, or UI is implemented. Do not run either migration without owner approval.
