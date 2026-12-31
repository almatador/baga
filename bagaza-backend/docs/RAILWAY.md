# BAGAZA on Railway

This guide covers the repository-side setup for deploying `bagaza-backend` to
Railway. Railway account login, plan selection, and payment are done by the
account owner; no credentials or secrets belong in this repository.

## 1. Service build settings

Create/select the API service, connect the GitHub repository, and set:

| Setting | Value |
| --- | --- |
| Root Directory | `/bagaza-backend` |
| Builder | `Dockerfile` (do not use Railpack) |
| Dockerfile Path | leave default (`Dockerfile` at the Root Directory) |
| Healthcheck Path | `/ready` |
| Start Command | leave empty (uses the Dockerfile `CMD`) |
| Restart Policy | `ON_FAILURE` |

With the CLI, after `railway login` and `railway link`, set Root Directory with:

```text
railway environment edit --service-config <service> source.rootDirectory /bagaza-backend
```

Set the builder to Dockerfile in **Settings → Build** if the service was
previously created with Railpack. The old root-level build failed because
Railpack ran at the repository root where there is no application.

The runtime `entrypoint.sh` never runs migrations. Keep `RUN_MIGRATIONS=false`.
The application startup does not execute Prisma migrations by design.

### Environment variables for the API service

Add a MySQL service to the Railway project, then configure the API service:

| Variable | Value / notes |
| --- | --- |
| `DATABASE_URL` | Reference the MySQL service: `${{MySQL.MYSQL_URL}}`. The runtime caps the per-process Prisma pool (default `2`, API override up to `5`). |
| `JWT_SECRET` | Random value of at least 32 characters, set only in Railway variables, never committed. Generate with `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"` (64 characters). |
| `NODE_ENV` | `production` (the image also sets this). |
| `WHATSAPP_PROVIDER` | `disabled` initially. |
| `WHATSAPP_META_ENABLED` | `false` initially. |
| `WHATSAPP_LIVE_SEND_ENABLED` | `false` — keep disabled until Meta credentials, approved templates, and explicit later approval exist. |
| `RUN_MIGRATIONS` | `false`. |

Optional recommended variables:

- `PUBLIC_BASE_URL=https://${{RAILWAY_PUBLIC_DOMAIN}}` for absolute upload URLs.
- `UPLOAD_DIR=/data/uploads` with a Railway volume mounted at `/data` for
  persistent product images.
- `METRICS_TOKEN` random value to expose `/metrics` with bearer auth.
- `CORS_ORIGINS` empty is same-origin only (the admin SPA is served by this same
  service). If set, use exact HTTPS origins separated by commas; wildcards are
  rejected in production.
- `AI_JOB_STORE_PATH=/data/ai-jobs.json` with the `/data` volume if AI job
  persistence is needed.

Generate a public domain for the API service; Railway injects `PORT` and the
app binds `0.0.0.0`. Do not set `PORT` manually unless required.

## 2. One-time bootstrap of a fresh empty database

The app intentionally does not run migrations on startup. A brand-new Railway
MySQL database starts empty, so run the guarded one-time bootstrap exactly once
before creating business data.

The bootstrap script:

- requires `BAGAZA_FRESH_DB_BOOTSTRAP_APPROVED=true` and an explicit
  `DATABASE_URL` (no implicit `.env` loading);
- refuses to run unless the target schema has **zero** tables;
- applies the reviewed snapshot `prisma/bootstrap/fresh-install.sql` generated
  from `prisma/schema.prisma` (72 tables);
- verifies every expected table exists;
- optionally creates the 56 permissions, `admin`/`delivery_agent` roles, and the
  first admin user (`--with-admin`), never printing or overwriting the password.

Why a snapshot instead of replaying the historical migration folder? The old
baseline SQL already contains some columns that a later migration adds again,
so replaying it on an empty database fails. Existing databases must not use this
snapshot; they keep their approved upgrade path, and proposed 005/005b tenancy
files remain excluded because the current schema has no tenant models.

### Recommended private-network procedure

1. Temporarily add the seed variables to the API service variables in Railway
   (not to git):
   - `SEED_ADMIN_USERNAME` (defaults to `admin` if unset)
   - `SEED_ADMIN_PASSWORD` (at least 16 characters, use a strong unique value)
2. Let the service deploy. `/ready` may return `200` on the empty database
   because it only runs `SELECT 1`; that is expected until bootstrap.
3. Open a shell inside the running API service (`railway ssh --service <api>`,
   or the Railway service shell) and run:

   ```sh
   BAGAZA_FRESH_DB_BOOTSTRAP_APPROVED=true npx tsx scripts/bootstrap-fresh-database.ts --apply --with-admin
   ```

   This uses the private `DATABASE_URL` already present in the service and does
   not print credentials. A dry-run that makes no database connection is
   available with `--plan`.
4. Remove `SEED_ADMIN_PASSWORD` (and optionally `SEED_ADMIN_USERNAME`) from the
   service variables after the admin account is created. Do not keep the seed
   password in the running service.

If the bootstrap fails midway, MySQL DDL is non-transactional: do not rerun
blindly. Inspect the database, recreate/drop the empty database if needed, and
rerun only after review. Running the script on a non-empty schema fails closed.

### Alternative local procedure

If you temporarily enable the MySQL service's **Public Access** TCP proxy, run
the same script locally with `DATABASE_URL` set to the provided public URL and
`BAGAZA_FRESH_DB_BOOTSTRAP_APPROVED=true`. Disable Public Access after the
bootstrap and avoid pasting the URL into shell history or logs. Never commit the
public URL.

## 3. Verify the deployment

After the bootstrap and deploy restart:

- `GET /ready` → HTTP `200`, `{ "status": "ready", "checks": { "database": "ok" } }`
- `GET /health` → `success: true`, `status: "ok"`
- `/admin/` loads and the seeded admin can log in.
- `WHATSAPP_LIVE_SEND_ENABLED` remains `false`; `/dashboard/health` or the
  Control Center health endpoint reports live sending disabled.

## 4. WhatsApp worker service (required for inbox and automatic replies)

The API service only serves HTTP. Meta webhook events, inbound message
persistence, automatic replies, and outbound sending are all processed by a
separate worker service.

Create a second Railway service from the same repository, with the same Root
Directory and Dockerfile, but override the start command:

```text
node node_modules/tsx/dist/cli.mjs scripts/whatsapp-worker.ts
```

Share the API's `DATABASE_URL`, `JWT_SECRET` (the shared env loader requires it),
and the WhatsApp variables. The worker needs at minimum
`WHATSAPP_PROVIDER=meta-cloud-api` and `WHATSAPP_META_ENABLED=true` to start;
when those are disabled it exits with code `78`, so do not start it as an
always-restarting service until Meta is configured. Set the canonical Meta names
on the worker (aliases are not used by the provider):

- `WHATSAPP_META_VERIFY_TOKEN`
- `WHATSAPP_META_APP_SECRET`
- `WHATSAPP_META_WABA_ID`
- `WHATSAPP_META_PHONE_NUMBER_ID`
- `WHATSAPP_META_ACCESS_TOKEN`
- `WHATSAPP_META_GRAPH_VERSION`
- `WHATSAPP_APPROVED_TEMPLATES` (for template replies; `name:language,...`)

Keep `WHATSAPP_LIVE_SEND_ENABLED=false` until receiving is verified and Meta
credentials/templates are ready; inbound messages and queued automatic replies
will still be recorded, but nothing is sent. Set
`WHATSAPP_LIVE_SEND_ENABLED=true` only when you want the worker to send queued
replies/messages. The runtime image includes `src/` and `tsconfig.json` so the
worker can import the application modules.

Then in the Meta app dashboard configure the WhatsApp webhook callback URL as
`https://<api-service-domain>/webhooks/whatsapp` with the same verify token and
subscribe to the `messages` webhook field. Verify `/whatsapp/health` in the admin
Control Center shows the worker heartbeat as `alive` after both services start.

## 5. Maintenance

If an approved schema change is applied to `prisma/schema.prisma` later, update
`prisma/bootstrap/fresh-install.sql` from the schema (schema-only Prisma diff,
no database connection) and rerun the migration gate, build, lint, and tests.
Never apply the fresh-install snapshot to a non-empty database.
