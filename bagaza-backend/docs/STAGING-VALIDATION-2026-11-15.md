# BAGAZA Staging Validation — 2026-11-15

> Historical procedure below is superseded for migration execution by the
> centralized gate described in `docs/database.md`. Do not use its old direct
> `migrate deploy` or seed commands: the current approved migration scripts and
> startup hook are disabled, and seed now requires the explicit staging gate.

## Outcome

**Phase 2 resume attempt: BLOCKED before any database connection.** On the
resume attempt, process-environment presence checks reported that
`STAGING_DATABASE_URL`, `STAGING_EXPECTED_HOST`, `STAGING_EXPECTED_SCHEMA` and
`STAGING_EXPECTED_ENVIRONMENT` are all absent. The combined host/schema identity
check therefore failed closed. The URL was not read from `.env`, and neither
`DATABASE_URL` nor another fallback was used. No database command, Prisma
migration, seed, smoke test, snapshot, backup or restore was run. Production was
not contacted, and no application or database data was changed.

**Staging Go/No-Go: NO-GO.** This is a safety stop before connection, not a failed
migration result. The required staging identity and isolated credentials must be
provided before integration validation can proceed.

## Environment configuration status

| Check | Result | Evidence |
|---|---|---|
| Prisma datasource | MySQL; URL comes from `DATABASE_URL` | `prisma/schema.prisma` |
| Prisma CLI config | `prisma.config.js` reads `process.env.DATABASE_URL` after dotenv config | File inspection only |
| API environment validation | `DATABASE_URL` required; no distinction between staging and production | `src/core/config/env.ts` |
| Process environment `DATABASE_URL` | Not present | Checked variable presence only; value not read |
| Process environment `STAGING_DATABASE_URL` / `BAGAZA_STAGING_DATABASE_URL` | Neither present | Checked variable presence only; value not read |
| Local `.env` | Present; contents not inspected | Existence check only |
| Separate staging credentials | Not supplied / not verified | No secret or URL source identified |
| Docker / MySQL CLI | Not available on PATH | Command discovery |
| Compose staging definition | None found | No compose file in repository root |
| CI workflows | None found | `.github/workflows` absent |
| Database access attempted | No | Explicitly stopped before Prisma/DB commands |

### Resume attempt checks

| Required value / check | Result | Action |
|---|---|---|
| `STAGING_DATABASE_URL` present | No | Stop; URL not available to parse |
| Expected staging host present | No | Cannot establish host identity |
| Expected staging schema present | No | Cannot establish schema identity |
| Expected staging environment label present | No | Cannot independently label environment |
| Host and schema match | No | Fail closed; no network/database call |
| Production/shared DB exclusion | Not verifiable without target identity | No connection attempted |
| Staging-only DB user privileges | Not verifiable without authenticated connection and grant inspection | No connection attempted |

No URL component, host, schema, username, password or credential was printed.
The application/process environment variable values were not substituted from
`DATABASE_URL` or `.env`.

`DATABASE_URL` has no environment guard against a production hostname. Do not
run Prisma, seed or smoke commands until a staging-only value is explicitly set
in the command process and its target database is verified.

## Schema and migration discovery (static only)

The Prisma schema uses MySQL and contains three ordered migration directories:

| Migration | SQL file | Static DROP token scan | Applied/valid against MySQL? |
|---|---|---:|---|
| `20261114000000_baseline` | Present, 40,652 bytes | 0 | Not checked; no DB connection |
| `20261114010000_auth_and_commerce_core` | Present, 15,485 bytes | 0 | Not checked; no DB connection |
| `20261115000000_operations_extensions` | Present, 2,705 bytes | 0 | Not checked; no DB connection |

The token scan only checked migration SQL text for `DROP TABLE`, `DROP DATABASE`
and `DROP COLUMN`; it does not prove correctness or absence of other destructive
behaviour. No migration history, tables, columns, foreign keys, indexes or Prisma
Client queries were checked against a database. The migrations were not applied.

## Test and fixture discovery

- `vitest.config.ts` sets a synthetic local MySQL URL (`bagaza_test`) for tests,
  and the existing unit/route tests are mocked/in-process per the runbook. This
  is not evidence that a MySQL server exists or is isolated here.
- `prisma/seed.ts` provisions permissions, roles and an admin account. It is
  not a full synthetic commerce fixture for suppliers, products, customers,
  inventory, orders, payments and deliveries. Do not run it before verifying the
  target database; it performs writes and can print an initial password.
- Smoke scripts instantiate Prisma against configured environment and call the
  API/database. They were not run because target identity is unknown.
- `scripts/snapshot-data.mjs` instantiates Prisma against `DATABASE_URL`, reads
  business tables and writes their contents under `backups/`. It is not a full
  schema-and-data backup suitable for proving restore, and was not run.
- No isolated database integration suite, concurrent DB test, or synthetic
  end-to-end fixture was executed.

## Database integration results

| Scenario | Result | Exit code / evidence |
|---|---|---|
| Identify database server/schema as staging | BLOCKED | No staging URL; no connection attempted |
| Verify credentials/connectivity | NOT RUN | Intentionally blocked |
| Apply all migrations in order | NOT RUN | Intentionally blocked |
| Inspect migration history and schema drift | NOT RUN | Intentionally blocked |
| Verify tables, relations, indexes and constraints | NOT RUN | Intentionally blocked |
| Prisma Client query against MySQL | NOT RUN | Intentionally blocked |
| Synthetic fixture creation | NOT RUN | Intentionally blocked |
| Auth/RBAC and commerce integration scenarios | NOT RUN | Intentionally blocked |
| Concurrency/idempotency scenarios against DB | NOT RUN | Intentionally blocked |
| Backup integrity and isolated restore | NOT RUN | No staging DB or backup tooling available |

There are no failed test scenarios in this phase; the DB-dependent scenarios
were not attempted. No fixes were made because no runtime defect was established.

## Safe staging setup required to resume

### Local disposable MySQL option

The repository now has `compose.staging.yml`, which binds the database port to
`127.0.0.1` and stores data in a separate `bagaza_mysql_staging` volume. Start it
only when Docker Compose is available and you have supplied fresh staging-only
credentials as environment variables. Do not put these credentials into the
tracked repository. This local service has not been started in the current
environment because Docker/MySQL executables are unavailable.

The commerce smoke script retains its identity guard. Prisma migration commands
now use the stronger centralized gate in `prisma.config.js`; no `.env` fallback
is loaded. The gate requires `BAGAZA_ENVIRONMENT=STAGING`,
`STAGING_EXPECTED_ENVIRONMENT=staging`, explicit migration and staging-only
credential attestations, identical staging/configured URLs, expected host,
schema and DB user, and a valid production host/domain denylist. The expected
user and grants still require independent provisioning evidence.

When Docker Compose is available, set the local staging-only DB variables and
start only the isolated MySQL service:

```powershell
$env:STAGING_EXPECTED_SCHEMA = 'bagaza_staging'
$env:STAGING_DB_USER = 'bagaza_stage'
$env:STAGING_DB_PASSWORD = '<fresh-local-secret>'
$env:STAGING_DB_ROOT_PASSWORD = '<fresh-local-root-secret>'
docker compose -f compose.staging.yml up -d mysql-staging
```

The compose file binds `3307` to `127.0.0.1`; it does not start the application
or run migrations. Migration npm scripts and startup migration are currently
disabled. Follow `docs/completion/SUPPLIER-ACTIVATION-REVIEW.md` for the
prepared, unexecuted, staging-only supplier procedure. Do not use the historical
direct migration/seed commands that appeared in earlier versions of this guide.

1. Provision a **new, empty MySQL 8.x database** on a staging instance/account
   that is separate from production. Do not clone production customer data.
2. Create a dedicated staging DB user/password with privileges only on that
   staging schema. Do not reuse production credentials or a production hostname.
3. Supply its URL through a secure secret mechanism or one-off process
   environment variable named `STAGING_DATABASE_URL`; do not paste it into chat,
   commit it, or put it in a tracked file. Include a clear staging schema name.
4. Provide a non-secret way to identify the expected staging server/schema (for
   example, expected schema name and hosting environment label). Validation must
   inspect server/database identity before any write and stop if it does not
   match the expected staging target.
5. Ensure an isolated restore target is available, also staging-only, plus a
   trusted MySQL backup/restore tool. Never use `snapshot-data.mjs` as the
   migration backup or full restore artifact.
6. Once that is in place, the safe order is: verify identity/read-only metadata →
   capture pre-migration staging backup → apply migrations to the empty staging
   schema → verify schema/client → seed only synthetic identities → execute DB
   scenarios → backup staging → restore into a second empty staging schema →
   compare schema and synthetic record counts.

## Remaining blockers

- Staging URL, server/schema identity and credentials are unavailable.
- No database client/container runtime or checked-in staging compose configuration
  is available in this environment.
- No complete synthetic commerce fixture exists yet.
- No verified full backup/restore procedure is configured for a disposable DB.
- Migration validity and all database integration behaviours remain unknown.

**Next owner action:** provide an isolated staging-only `STAGING_DATABASE_URL`
through a secure environment/secret channel and the expected staging schema name.
After that, validation can continue without touching production.
