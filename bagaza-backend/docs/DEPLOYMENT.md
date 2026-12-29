# BAGAZA — Deployment

Two supported paths: **Docker** (recommended, including Railway — see
[`RAILWAY.md`](./RAILWAY.md) for Root Directory, variables, and the guarded
fresh-database bootstrap) and **PM2 on a VPS**.

The API and its background workers are separate processes. Live WhatsApp
delivery is disabled until the official Meta Cloud API, durable inbox/outbox,
and Staging verification are complete.

---

## 1. Environment

Copy `.env.example` to `.env` and fill it in. The only mandatory values are:

| Variable | Notes |
| --- | --- |
| `DATABASE_URL` | MySQL URL. Keep `?connection_limit=2` (or lower); the runtime caps each process pool (API `3` + worker `1` in `ecosystem.config.cjs`) so the shared `max_user_connections=5` limit is respected. |
| `JWT_SECRET` | ≥ 32 chars. Generate with `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`. |
| `PORT` / `HOST` | `3000` / `0.0.0.0` behind a reverse proxy. |

Recommended in production:

| Variable | Purpose |
| --- | --- |
| `PUBLIC_BASE_URL=https://api.example.com` | Absolute URLs for uploaded product images. |
| `UPLOAD_DIR=/data/uploads` | Persistent volume for images. |
| `MAX_UPLOAD_MB=8` | Upload cap. |
| `SUPPLIER_CONFIRMATION_TTL_HOURS=168` | Lifetime of the public supplier confirmation link (1–720 hours). |
| `PAYMENT_WEBHOOK_SECRET` | Enables `POST /webhooks/payments/:provider` (HMAC-SHA256 of the raw body, `x-bagaza-signature`). |
| `AI_JOB_STORE_PATH=/data/ai-jobs.json` | Persists AI image jobs across restarts. Mount the folder as a volume; `:memory:` disables file persistence. |
| `METRICS_TOKEN` | Requires `Authorization: Bearer <token>` on `/metrics`. |
| `CORS_ORIGINS` | Exact comma-separated browser origins in production; unset/empty is same-origin only. Development allows all origins. |
| `WHATSAPP_PROVIDER=disabled` | Default. Use `meta-cloud-api` only after schema and isolated Staging approval. |
| `WHATSAPP_META_ENABLED=false` | Enables the public webhook/provider only after Meta app setup and HTTPS validation. |
| `WHATSAPP_LIVE_SEND_ENABLED=false` | Outbound delivery remains off unless separately approved and explicitly enabled. |
| `WHATSAPP_MESSAGE_CONTENT_RETENTION_DAYS` | Optional owner-approved message-content redaction window; unset means no automatic redaction. |
| `WHATSAPP_DELIVERY_METADATA_RETENTION_DAYS` | Optional owner-approved delivery-metadata redaction window. |
| `WHATSAPP_WEBHOOK_METADATA_RETENTION_DAYS` | Optional owner-approved normalized webhook metadata redaction window. |

Never commit `.env`.

---

## 2. Docker

```bash
docker build -t bagaza-backend .
docker run -d --name bagaza-api \
  --env-file .env \
  -p 3000:3000 \
  -v bagaza_uploads:/app/uploads \
  -v bagaza_data:/app/data \
  bagaza-backend
```

Mount `/app/data` if `AI_JOB_STORE_PATH` points inside it; otherwise AI jobs
still work but reset on container replacement.

The entrypoint never runs migrations. Any `RUN_MIGRATIONS` value other than
`false` causes startup to stop. Project migration npm scripts are disabled.
Database-targeting Prisma CLI commands use the repository config safety gate;
commands with an alternate `--config` are unsupported and must not be used.
Production deployment and migration workflows are separate and disabled here.

### Worker

The worker uses the same image but a different command:

```bash
docker run -d --name bagaza-worker \
  --env-file .env \
  bagaza-backend \
  node_modules/tsx/dist/cli.mjs scripts/whatsapp-worker.ts
```

The worker uses the official Meta Cloud API only; there is no QR pairing or session volume. It exits with code `78` unless `WHATSAPP_PROVIDER=meta-cloud-api` and `WHATSAPP_META_ENABLED=true`. With Meta enabled it processes the durable inbox; the outbox remains disabled while `WHATSAPP_LIVE_SEND_ENABLED=false` and is drained only after separate approval enables live sending and complete provider credentials are present. The target database must contain the schema-004 tables; a fresh database created with the reviewed fresh-install snapshot already includes them, while the legacy local development database received 004 manually and is not recorded in `_prisma_migrations`. Do not enable live delivery in Staging/Production until the migration and Meta gates are explicitly approved.

### Compose sketch

```yaml
services:
  api:
    build: .
    env_file: .env
    ports: ['3000:3000']
    volumes: ['uploads:/app/uploads', 'data:/app/data']
    restart: unless-stopped

  worker:
    build: .
    env_file: .env
    command: ['node_modules/tsx/dist/cli.mjs', 'scripts/whatsapp-worker.ts']
    depends_on: [api]
    restart: unless-stopped

volumes:
  uploads:
```

---

## 3. PM2 (VPS without Docker)

```bash
npm ci
npm run build
# `npm run db:seed` is Staging-gated; production seed/bootstrap is disabled here.
pm2 start ecosystem.config.cjs
pm2 save
pm2 startup
```

`ecosystem.config.cjs` runs `bagaza-api` (`dist/server.js`) and `bagaza-worker`
(`tsx scripts/whatsapp-worker.ts`). Logs go to `logs/`.

Put Nginx/Caddy in front and terminate TLS there:

```nginx
server {
  server_name api.example.com;
  client_max_body_size 10m;

  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
  }
}
```

The admin SPA is served at `https://api.example.com/admin/` by the same process.

---

## 4. Releases (GitHub Actions)

- `.github/workflows/ci.yml` runs on every push: install → `prisma generate` →
  `npm run build` → `vitest run`.
- `.github/workflows/release.yml` builds and pushes
  `ghcr.io/<owner>/<repo>/bagaza-backend` on `v*` tags.

```bash
git tag v1.1.0
git push origin v1.1.0
```

---

## 5. Health & observability

| Endpoint | Auth | Purpose |
| --- | --- | --- |
| `GET /health` | public | DB round-trip; `degraded` if MySQL is unreachable. |
| `GET /metrics` | optional bearer | Prometheus counters (orders by status, unread notifications, queue, failed deliveries, pending payments). |
| `GET /dashboard/health` | admin | Last order / last WhatsApp event timestamps. |

Example scrape config:

```yaml
scrape_configs:
  - job_name: bagaza
    authorization:
      credentials: <METRICS_TOKEN>
    static_configs:
      - targets: ['api.example.com']
```

---

## 6. Uploads

- Stored on disk under `UPLOAD_DIR` (default `uploads/`), served from `/uploads/`.
- Validate the volume is mounted and backed up with the database.
- To move to object storage later, only
  `src/domains/products/services/upload.service.ts` changes.

---

## 7. Payment webhooks

1. Set `PAYMENT_WEBHOOK_SECRET` (≥ 16 chars).
2. Configure the provider to POST JSON to
   `https://api.example.com/webhooks/payments/<provider>`.
3. The provider (or your middleware) must send
   `x-bagaza-signature: sha256=<hex hmac of the raw body>`.

Payload:

```json
{ "reference": "INSTAPAY-12-AB12CD", "status": "paid", "paid_at": "2026-11-15T10:00:00Z" }
```

`status` may be `paid`, `failed` or `pending`. Replays are accepted and never
post cash twice.

Historical online-payment webhooks are outside the current COD-only release;
do not configure gateway secrets for release readiness. If retained for legacy
reconciliation, unsigned webhooks get `401`; when no secret is configured the endpoint returns
`503` instead of accepting anything.

---

## 8. Backups

- Database: use the hosting provider's automated backups and an isolated restore drill.
- The legacy JSON snapshot script is disabled because it exported business/customer PII; it was not a full physical backup
  or restore proof. Configure provider-managed encrypted backups or `mysqldump`
  with a dedicated backup identity, retention, and off-host storage. Never put
  production credentials in a shell history or tracked file.
- Uploads: snapshot the `UPLOAD_DIR` volume together with the database.
- AI job metadata: include the volume containing `AI_JOB_STORE_PATH` if job
  continuity matters. These jobs expire after 24 hours and are not shared across
  API replicas.
- WhatsApp: Meta credentials belong in a secret manager; do not store provider tokens in a session directory or source tree.

### Restore drill

Restore a recent backup into a new, empty, isolated database and separate file
volumes. Verify table counts, foreign keys, product-image readability, app
startup, health check, and a read-only dashboard query. Run commerce smoke tests
only against this isolated target. Record backup timestamp, source identity,
restore target, duration, and verification results. Do not prove restore by
overwriting the source database.

---

## 9. Post-deploy checklist

- [ ] `GET /health` returns `ok`.
- [ ] `/admin/` loads over HTTPS and login works.
- [ ] `npm run smoke:admin` passes against an explicitly identified Staging instance (password via hidden prompt or protected secret injection).
- [ ] `npm run smoke:commerce` passes against an approved disposable Staging database; it creates and deletes tagged synthetic records.
- [ ] Official Meta Cloud API webhook, durable outbox, and authenticated Staging message round trip are verified before enabling delivery.
- [ ] `/metrics` is scraped successfully.
