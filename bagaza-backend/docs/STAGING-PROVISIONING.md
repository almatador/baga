# Isolated Staging provisioning guide

**Current status:** configuration and read-only preflight are prepared; Docker/MySQL availability, Staging credentials, backup, and restore are not verified. No database connection was made for this guide.

## Provision isolated database

The checked-in `compose.staging.yml` defines only a MySQL 8.4 service. It binds the host port to loopback (`127.0.0.1`), uses a separate `bagaza_mysql_staging` volume, requires database/user/password inputs, and contains no app or Production DB URL. Its healthcheck takes the root password from the container environment instead of a command-line `-p` argument.

Set `STAGING_VOLUME_NAME` to a unique, explicitly disposable volume name; the compose file refuses an omitted value and does not use a fixed container name. Do not point it at a volume containing business data.

Provision Staging in a disposable local environment or an isolated Staging account/network. Do not reuse a Production hostname, database user, password, secret file, backup destination, or cloud account role. If using Compose, provide an explicit protected environment file with `docker compose --env-file <protected-staging-file> -f compose.staging.yml ...`; Compose otherwise reads a default `.env` file. Never use the tracked `.env.example` as credentials.

Create two separate identities if the operator's policy supports it:

1. A read-only preflight identity for `SELECT` on schema objects plus `SHOW GRANTS` and server identity/version inspection. It must not have data/schema write grants.
2. A staging migration identity restricted to the one Staging schema and reachable only from the approved Staging host/runner. Grant only what the approved migration requires; never grant access to Production.

The current preflight command uses the configured `DATABASE_URL`; it is read-only in code, but the account's actual grants must be inspected and recorded. If `SHOW GRANTS` indicates write privileges, treat that identity as migration-capable and ensure the host/network controls still isolate it. Do not claim a verified backup until an administrator supplies a backup artifact and completes a restore drill into a second isolated target.

## Runtime environment template

Set variables in a secret manager or protected process environment only:

```text
BAGAZA_ENVIRONMENT=STAGING
STAGING_EXPECTED_ENVIRONMENT=staging
STAGING_CREDENTIALS_STAGING_ONLY=true
STAGING_EXPECTED_HOST=<approved-staging-host>
STAGING_EXPECTED_PORT=<approved-staging-port>
STAGING_EXPECTED_SCHEMA=<approved-staging-schema>
STAGING_EXPECTED_DB_USER=<staging-only-user>
STAGING_DATABASE_URL=<secret-manager-supplied-mysql-url>
DATABASE_URL=<exact-same-value-as-STAGING_DATABASE_URL>
PRODUCTION_DATABASE_HOSTS=<comma-separated-production-hosts-and-wildcards>
STAGING_VOLUME_NAME=<unique-disposable-local-volume-name>
STAGING_ADMIN_PASSWORD=<secret-manager-supplied-synthetic-admin-password>
```

For a future mutation flow, require a separate owner approval and `STAGING_MIGRATION_APPROVED=true`. Do not set it just to run a read-only preflight. Never set production URL aliases or dotenv preload flags in the migration process.

## Read-only preflight

Once Staging is provisioned and independently identified, run `npm run staging:preflight`. It checks the configured environment before creating a Prisma client, then reports server hostname, schema, database user, MySQL version, grant summary, and migration history. It executes only read-only queries. Run `npm run prisma:staging:status` separately if the project migration status is needed.

Do not run these commands as part of this preparation task. They require a user-provided, verified Staging endpoint and credentials.

## Backup and recovery evidence

Administrator must provide:

- Backup timestamp, source Staging identity, artifact location, encryption/access policy, and checksum.
- Restore target identity proving it is a separate Staging-only database.
- Restore command/procedure and observed result, including row counts/integrity checks relevant to suppliers, orders, debts, payments, and audit history.
- Retention/cleanup policy for the test copy.

Until evidence is recorded, backup readiness remains **unverified**. A local JSON export is not a database backup; the legacy PII snapshot script is disabled.
