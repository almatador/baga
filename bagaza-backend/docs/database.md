# Database

MySQL 8, accessed through Prisma. 58 models in `prisma/schema.prisma`.

## Migrations (forward-only)

| Migration | Contents |
| --- | --- |
| `20261114000000_baseline` | freezes the legacy 37-table schema |
| `20261114010000_auth_and_commerce_core` | auth, variants, order items, history, deliveries, settlements, ledger, WhatsApp, distribution |
| `20261115000000_operations_extensions` | conversation state, admin notifications, order returns, payment intents, `orders.idempotency_key` |

The third migration is **purely additive**: it creates four tables and one unique
column/index. It contains no `DROP`, no column type change and no data rewrite,
so it is safe to apply on a live database with `npx prisma migrate deploy`.

```powershell
npx prisma migrate deploy     # apply
npx prisma generate           # regenerate client
```

Never edit an applied migration and never add a `DROP` without a backup and
explicit approval. Add a new migration instead.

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

`prisma db pull` hangs on this instance. Use:

```powershell
node scripts/db-inspect.mjs      # tables, columns, indexes via $queryRawUnsafe
node scripts/snapshot-data.mjs   # JSON export into backups/
```

Before any data-touching migration, take a snapshot first. Restore is manual
(`backups/db-snapshot-2026-11.sql` is the known-good artefact).

## Connection limits

The managed MySQL plan allows very few connections. Always use the shared Prisma
singleton and keep `connection_limit=5` (or lower) in `DATABASE_URL`. Details and
symptoms: [`RUNBOOK.md`](./RUNBOOK.md) §9.
