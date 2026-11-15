# BAGAZA — Deployment

Two supported paths: **Docker** (recommended) and **PM2 on a VPS**.

The API and the WhatsApp worker are separate processes. Both need the same
`.env`; the worker additionally needs a writable folder for the Baileys session.

---

## 1. Environment

Copy `.env.example` to `.env` and fill it in. The only mandatory values are:

| Variable | Notes |
| --- | --- |
| `DATABASE_URL` | MySQL URL. Keep `?connection_limit=5` on small plans. |
| `JWT_SECRET` | ≥ 32 chars. Generate with `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`. |
| `PORT` / `HOST` | `3000` / `0.0.0.0` behind a reverse proxy. |

Recommended in production:

| Variable | Purpose |
| --- | --- |
| `PUBLIC_BASE_URL=https://api.example.com` | Absolute URLs for uploaded product images. |
| `UPLOAD_DIR=/data/uploads` | Persistent volume for images. |
| `MAX_UPLOAD_MB=8` | Upload cap. |
| `PAYMENT_WEBHOOK_SECRET` | Enables `POST /webhooks/payments/:provider` (HMAC-SHA256 of the raw body, `x-bagaza-signature`). |
| `METRICS_TOKEN` | Requires `Authorization: Bearer <token>` on `/metrics`. |
| `WHATSAPP_TRANSPORT=baileys` | Real WhatsApp Web session for the worker. |

Never commit `.env`.

---

## 2. Docker

```bash
docker build -t bagaza-backend .
docker run -d --name bagaza-api \
  --env-file .env \
  -p 3000:3000 \
  -v bagaza_uploads:/app/uploads \
  bagaza-backend
```

The entrypoint runs `prisma migrate deploy` before starting the server. Set
`RUN_MIGRATIONS=false` if you prefer to migrate from a release job instead.

### Worker

The worker uses the same image but a different command:

```bash
docker run -d --name bagaza-worker \
  --env-file .env \
  -v bagaza_wa_session:/app/.wa-session-main \
  bagaza-backend \
  node_modules/tsx/dist/cli.mjs scripts/whatsapp-worker.ts
```

First run prints a QR code in `docker logs -f bagaza-worker`. Scan it once with
the bot phone; credentials persist in the mounted volume.

### Compose sketch

```yaml
services:
  api:
    build: .
    env_file: .env
    ports: ['3000:3000']
    volumes: ['uploads:/app/uploads']
    restart: unless-stopped

  worker:
    build: .
    env_file: .env
    command: ['node_modules/tsx/dist/cli.mjs', 'scripts/whatsapp-worker.ts']
    volumes: ['uploads:/app/uploads', 'wa:/app/.wa-session-main']
    depends_on: [api]
    restart: unless-stopped

volumes:
  uploads:
  wa:
```

---

## 3. PM2 (VPS without Docker)

```bash
npm ci
npx prisma migrate deploy
npm run build
npm run db:seed          # first run only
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

Unsigned webhooks get `401`; when no secret is configured the endpoint returns
`503` instead of accepting anything.

---

## 8. Backups

- Database: use the hosting provider's automated backups plus
  `npx tsx scripts/snapshot-data.mjs` before risky operations.
- Uploads: snapshot the `UPLOAD_DIR` volume together with the database.
- WhatsApp session: losing `.wa-session-<label>/` only requires a new QR scan.

---

## 9. Post-deploy checklist

- [ ] `GET /health` returns `ok`.
- [ ] `/admin/` loads over HTTPS and login works.
- [ ] `npx tsx scripts/smoke-admin.ts <password>` passes.
- [ ] `npx tsx scripts/smoke-commerce.ts <password>` passes (use a staging DB if
      you do not want smoke rows in production; it cleans up after itself).
- [ ] Worker logs show `connected` and `whatsapp_sessions.status = connected`.
- [ ] A test message to the bot number receives the address prompt.
- [ ] `/metrics` is scraped successfully.
