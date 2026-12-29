# Prisma migration and database safety

## Enforced repository paths

- `prisma.config.js` gates Prisma commands that target a datasource. It requires an explicit Staging identity, exact MySQL host/port/schema/user, matching `DATABASE_URL` and `STAGING_DATABASE_URL`, a valid Production-host denylist, and a staging-only credential attestation. The config unconditionally rejects mutations and interactive database tools, even if a caller forges the runner marker or approval environment values.
- Direct Prisma CLI invocations using the repository config are rejected unless launched by the controlled runner. The only datasource operation enabled is read-only `migrate status`. No implicit `.env` loader is used by Prisma config.
- `npm run prisma:staging:status` accepts only the exact read-only migration status command. `npm run staging:preflight` runs only read-only identity, grants, version, and migration-state queries. Neither applies SQL.
- `npm run prisma:migrate`, `npm run prisma:deploy`, `npm run prisma:studio`, and `npm run db:seed` are disabled. Direct seed is always rejected because no protected seed runner exists. Seed no longer generates or prints an initial password.
- `RUN_MIGRATIONS` must remain exactly `false`; Docker application startup rejects migration flags.
- `scripts/db-inspect.mjs` is now an offline-disabled stub; `scripts/snapshot-data.mjs` is disabled because it exported customer/order PII to a local JSON file.
- `scripts/smoke-admin.ts` and `scripts/smoke-auth.ts` reject password arguments, verify Staging identity first, use a hidden terminal prompt or protected `STAGING_ADMIN_PASSWORD`, and disable implicit dotenv fallback before importing the app. `smoke-commerce.ts` follows the same identity and no-argument policy.

## Limits and remaining risk

An administrator controlling the host can invoke an arbitrary Prisma CLI with an external `--config`, use another SQL client, modify repository code, or launch custom code. Repository files cannot prevent that. The controlled Staging runner rejects alternate config arguments, and the project config rejects mutations on the repository config path, but this is not an operating-system sandbox. Restrict database network reachability and grants so the staging migration identity cannot authenticate to or write Production; use a separate isolated CI runner/host with credentials scoped only to Staging. Keep production credentials out of Staging environments.

Existing databases still have **no SQL-apply command** in the controlled migration workflow. The supplier SQL exists only under `prisma/proposed-migrations/`, outside Prisma's deployable migration directory. `prisma migrate deploy` would apply every pending migration in `prisma/migrations/`, not one named proposal, so it is not an acceptable way to apply supplier activation. The owner must approve moving a reviewed migration into the managed migration sequence and the isolated Staging procedure before a mutation command can be enabled.

The only exception is the explicit **fresh empty-database bootstrap** for a brand-new deployment (see `docs/RAILWAY.md`). `scripts/bootstrap-fresh-database.ts --apply` requires `BAGAZA_FRESH_DB_BOOTSTRAP_APPROVED=true`, refuses to run if the target schema contains any table, applies the reviewed snapshot `prisma/bootstrap/fresh-install.sql`, verifies the 72 tables from the current schema, and never runs at application startup. It cannot upgrade an existing database, and the app still rejects `RUN_MIGRATIONS` values other than `false`.

## Required non-secret environment identity

Inject values in a protected process/secret manager. Do not put credentials in tracked files, shell command arguments, terminal history, logs, or process command lines.

- `BAGAZA_ENVIRONMENT=STAGING`
- `STAGING_EXPECTED_ENVIRONMENT=staging`
- `STAGING_CREDENTIALS_STAGING_ONLY=true`
- `STAGING_EXPECTED_HOST`, `STAGING_EXPECTED_PORT`, `STAGING_EXPECTED_SCHEMA`, `STAGING_EXPECTED_DB_USER`
- `PRODUCTION_DATABASE_HOSTS` with every production host/domain, wildcard subdomain pattern, and prohibited alias; malformed/empty values reject.
- `DATABASE_URL` exactly equal to `STAGING_DATABASE_URL`, with MySQL scheme and approved username/host/port/schema.
- `STAGING_MIGRATION_APPROVED` is not currently consumed to enable a mutation path; no migration apply command exists. Read-only preflight/status does not need this flag.
- No production URL aliases, conflicting database URLs, dotenv preloads, or ambiguous environment labels.

## Read-only commands (not executed in this task)

After Staging is provisioned and its identity settings are delivered through the protected environment, an operator may run:

```powershell
npm run staging:preflight
npm run prisma:staging:status
```

The first connects and issues only SELECT/SHOW queries. It displays the verified target host/schema and MySQL server/user/version, summarized grants, and `_prisma_migrations` state. The second asks Prisma for migration status. Both suppress provider/database errors to avoid leaking connection information. Neither is a backup or restore verification.

## Migration approval checklist

Before a future Staging mutation: independently verify the endpoint and resolved server identity; ensure the DB user cannot access Production; inspect `SHOW GRANTS`; provide a recent Staging-only backup and a successful isolated restore drill; review the exact migration directory/pending set; check forward and rollback SQL; approve one exact migration; run the controlled migration workflow; verify schema/data/API/UI with synthetic fixtures; record result. Production migration remains separately prohibited without explicit owner authorization.
