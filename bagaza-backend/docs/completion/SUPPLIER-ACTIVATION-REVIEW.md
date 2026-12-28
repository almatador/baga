# Supplier Activation Migration — Technical Review

**Status:** Code implemented against the proposed schema; migration is still proposed and unapplied. Review date: 2026-12-12.

**Final revalidation (2026-12-12):** Generated a schema-to-schema diff from a temporary copy of the current Prisma schema with only `suppliers.is_active`, `suppliers.updated_at`, and `idx_suppliers_is_active` removed. Prisma regenerated the same two added columns/defaults and named non-unique index shown in `001_supplier_is_active.sql`. The command used schema files only and a synthetic loopback URL; no database connection or SQL execution occurred. The rollback file was read again and still drops the index before dropping both columns; it remains lossy after status values are used.

**Current execution gate:** Only read-only Staging preflight/status commands are enabled. The supplier proposal is outside `prisma/migrations/`; do not use `prisma migrate deploy` because it can apply every pending migration, not only this proposal. No supplier migration path is currently enabled.

## Prisma change reviewed

A schema-to-schema diff was generated with Prisma 6.16.2 from the current `prisma/schema.prisma` to a temporary schema copy changing only `suppliers`:

```prisma
is_active Boolean  @default(true)
updated_at DateTime @default(now()) @updatedAt @db.DateTime(0)
@@index([is_active], map: "idx_suppliers_is_active")
```

The exact generated SQL is recorded in `prisma/proposed-migrations/001_supplier_is_active.sql`. Prisma emitted two added columns and one non-unique index. It did **not** emit an `ON UPDATE CURRENT_TIMESTAMP` clause; `@updatedAt` is maintained by Prisma Client updates. The current proposal was corrected to match the generated diff.

## Objects and data effects

- Table: `suppliers` only. Existing primary key and foreign keys/relations are unchanged.
- Columns: `is_active BOOLEAN NOT NULL DEFAULT true`; `updated_at DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP(0)`.
- Index: non-unique `idx_suppliers_is_active(is_active)`.
- Existing rows: MySQL fills `true` for each existing row due to the non-null default. This is a schema-semantic conclusion, **not** a read of any current database. The previously recorded count of one supplier is historical and was not re-queried; current rows cannot be verified without a staging connection.
- New rows: Prisma's default makes them active unless a later API explicitly sets false.
- Foreign-key references in supplier orders, debts, payments, reservations, confirmations and product links are unaffected; there are no cascades added.

## Forward and rollback SQL

Forward SQL is in `prisma/proposed-migrations/001_supplier_is_active.sql`. Rollback SQL is in `prisma/proposed-migrations/001_supplier_is_active.rollback.sql`; rollback drops the index then both columns. Neither file has been run.

## Risk and operation notes

Forward change is additive and does not delete or rewrite business records. It may take metadata/table locks or rebuild the table depending on MySQL version, engine, table size and online-DDL support; those deployment characteristics are unknown. Rollback is lossy after operators begin using the feature: it discards all active/inactive choices and `updated_at` values. Back up and measure/plan a maintenance window before approval.

## API/UI behavior found in current code

`src/domains/stores/routes/stores.routes.ts` now supports `status=active|inactive|all` (default `all`), exposes `PATCH /:id/status`, and audits activation/deactivation. It rejects new supplier orders and new product-supplier links when inactive, with a transactional conditional update to serialize eligibility against deactivation. It does not block reading or processing existing supplier orders or paying their outstanding balances. Supplier detail continues returning orders, payments, debts and confirmations. `public/admin/app.js` shows state, provides the three-state filter and a permission-gated toggle. The migration remains unapplied, so these database-backed paths cannot run until the owner approves and applies the proposed schema on an authorized environment.

## Verification outcome

Prisma schema validation passed. The generated SQL was produced without a datasource connection. Route tests cover inactive rejection, active order/link creation, open-order payment continuity, historical payments/debts, audit events and permission denial. Browser interaction and DB behavior against a migrated Staging DB remain unverified. No migration was executed.

## SQL artifacts

- Forward: prisma/proposed-migrations/001_supplier_is_active.sql.
- Rollback: prisma/proposed-migrations/001_supplier_is_active.rollback.sql.

## Prisma gate revalidation — 2026-12-12

The current Prisma schema was copied to a temporary schema file with only the
three supplier additions removed. Prisma 6.16.2 generated a schema-to-schema
diff against the current schema; after normalizing formatting and generated SQL
comments, it matched the proposed forward SQL. This comparison made no database
connection. `prisma validate` and `prisma generate` also passed with a synthetic
loopback `DATABASE_URL`; neither command connected to that address.

Rollback review: drop `idx_suppliers_is_active` before dropping either column.
The order avoids leaving an index that references a missing field. It is
irreversible for all activation state and `updated_at` values written after
forward application. Rollback has not been executed.

## Staging-only execution procedure — PREPARED, NOT EXECUTED

1. Provision a separate, empty/non-production MySQL Staging schema on an
   explicitly approved hostname. Do not clone production data. Create a
   dedicated user; have the database owner verify its grants are restricted to
   this Staging schema. The code gate checks the configured user name and a
   staging-only attestation, but cannot prove grants without a database review.
2. Verify a full Staging backup and perform a restore drill into a second
   disposable Staging schema. Do not use the JSON application snapshot as a
   schema backup.
3. In an isolated migration runner, inject these variables through a protected
   secret/environment facility, never `.env`, shell history, or command-line
   arguments: `BAGAZA_ENVIRONMENT=STAGING`,
   `STAGING_EXPECTED_ENVIRONMENT=staging`, `STAGING_MIGRATION_APPROVED=true`,
   `STAGING_CREDENTIALS_STAGING_ONLY=true`, matching `DATABASE_URL` and
   `STAGING_DATABASE_URL`, `STAGING_EXPECTED_HOST`,
   `STAGING_EXPECTED_PORT`, `STAGING_EXPECTED_SCHEMA`,
   `STAGING_EXPECTED_DB_USER`, and a complete
   `PRODUCTION_DATABASE_HOSTS` list. Ensure no production URL aliases or dotenv
   preload are present. The gate prints no URL or secret.
4. Run the gate's pure identity configuration check
   (`node --input-type=module -e "import { validateMigrationEnvironment } from './scripts/prisma-migration-gate.mjs'; validateMigrationEnvironment(process.env); console.log('Staging configuration accepted')"`), then perform an authorized
   read-only identity/grants check against the isolated target and compare the
   observed schema, server identity, and DB user to the provisioning record.
   Stop for any mismatch or uncertainty.
5. Recheck backup/restore evidence and review both SQL files. The proposal is
   not yet in `prisma/migrations/`; after a separately approved execution
   window, create a timestamped migration folder containing only the exact
   forward SQL. Run `npx prisma migrate status` through the repository config
   and stop unless the supplier migration is the only pending migration.
6. In that isolated runner only, run `npx prisma migrate deploy` using the
   default repository `prisma.config.js` (never `--config`). It applies all
   pending migrations, so the preceding status check is mandatory. Verify the
   recorded migration and columns/defaults/index afterward.
7. Use synthetic Staging records to verify supplier filters, toggle audit and
   permissions, inactive order/link rejection, and continued open-order,
   debt/payment/history access. Remove only those identified synthetic records
   after verification; preserve all existing records.

The migration scripts and Docker startup hook are currently disabled. This
procedure is documentation only; no staging connection, SQL execution, or
migration has occurred. Automation migration `002_automation_rules` is out of
scope and must not be run. Prisma CLI `--config <alternate-file>` bypasses this
repository config and remains unsupported/disabled.
