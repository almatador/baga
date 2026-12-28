# BAGAZA Local Isolated Staging Validation — 2026-12-28

**Scope:** local, disposable staging simulation only. This validates the
application and proposed migration `006` against an isolated local MariaDB
instance; it does not replace validation on the approved external Staging
environment (MySQL 8.4) and does not authorize Production changes.

## Environment and safety controls

| Item | Result |
|---|---|
| Database engine | XAMPP MariaDB 10.4.32 on `127.0.0.1:3306` (Docker and MySQL 8.4 unavailable) |
| Isolated schema | Separate `bagaza_staging_local` schema; no connection to the live development database |
| App identity | Staging-only user restricted to the isolated schema with `MAX_USER_CONNECTIONS 5` |
| Preflight identity | Read-only staging user (`USAGE`, `SELECT`, `SHOW VIEW`); preflight passed |
| Runtime processes | Separate API/worker on `127.0.0.1:3100` with `PRISMA_CONNECTION_LIMIT=3` (API) and `1` (worker) |
| `.env` | Unchanged; `WHATSAPP_LIVE_SEND_ENABLED=false`; no real Meta access token configured |
| Repository migrations | `prisma/migrations/` unchanged; `006` remains in `prisma/proposed-migrations/` |
| Network | No external Meta, Staging or Production calls |

## Backup and schema application

| Step | Result |
|---|---|
| Pre-006 backup | Complete SQL dump of the isolated schema, 85,046 bytes, SHA-256 `9B11947E59E91F3DDEFE8E0D2F24DC77BF9EFA0F5C9E3E7F10A087824BDAD7EA` |
| Restore drill | Restored into a second isolated temporary schema; 65 tables present and no `006` tables observed; temporary schema removed afterward |
| Proposed `006` applied | Applied directly to the isolated schema; table count 65 before and 73 after |
| Key `006` objects | `whatsapp_quick_replies` and `whatsapp_worker_heartbeats` verified present |
| Synthetic fixture | Created only in the isolated staging schema (staging admin, product/variant/stock, customer, order, thread, messages, local templates and automation settings) |

## End-to-end validation

The E2E run on the clean isolated staging schema passed **30/30 checks**:

| Group | Checks |
|---|---|
| Catalog/order options | Create product and variant with opening stock; WhatsApp order-options returns the stocked variant |
| Inbound webhook/inbox | Signed webhook accepted; worker processes inbound into inbox; mark thread read |
| COD flow | Create synthetic customer, link to thread, create COD order, replay idempotently |
| Control center | Quick replies create/list; internal notes create/list; attachment metadata precheck |
| Templates | Create local template; catalog ready; save/read status mappings |
| Fail-closed template actions | `templates/sync` returns `409 META_NOT_CONFIGURED` with no network call; `test-send` blocked with `LIVE_SEND_DISABLED` |
| Automation | Save settings; create keyword trigger; read automation state |
| Queueing | Queue text reply in service window; queue approved local template reply; reject unapproved template; thread timeline shows inbound and queued outbound only (notes excluded) |
| Health | Worker `alive`; `live_send_enabled=false`; token status `missing`; inbound processed and outbound queued counted |
| Concurrent reads | 12 concurrent `/dashboard/summary` requests all returned HTTP 200 |

### Connection-pool stress check

A separate 40-request concurrent burst against `/dashboard/summary` returned
HTTP 200 for all requests with zero pool errors and no
`max_user_connections` entries in API/worker logs. The maximum observed
`bagaza_stage_app` connection count was 4, within the designed cap of 4
(`API 3 + worker 1`) and below the database user limit of 5.

### Post-E2E isolated schema counts

`products` 1, `product_variants` 1, `whatsapp_threads` 1, `whatsapp_messages` 3,
`whatsapp_events` 1, `customers` 1, `orders` 1, `whatsapp_quick_replies` 1,
`whatsapp_internal_notes` 1, `whatsapp_attachment_queue` 1,
`whatsapp_templates` 1, `whatsapp_status_template_map` 2,
`whatsapp_keyword_triggers` 1, `whatsapp_automation_settings` 1,
`whatsapp_worker_heartbeats` 1.

### Admin UI check

`/admin/` and `/admin/app.js?v=20261228b` returned HTTP 200 on the isolated API;
the cache-busted script contains the Arabic WhatsApp error messages and
`apiErrorMessage` helper.

## Remaining blockers / not verified

- **Real Meta credentials unavailable:** `WHATSAPP_META_ACCESS_TOKEN` is not
  configured, so template sync and live delivery were intentionally not tested
  against Meta. The local template catalog is synthetic and is not made of
  Meta-approved templates.
- **Live sending stays disabled:** `WHATSAPP_LIVE_SEND_ENABLED=false` remains in
  effect; enabling it requires a real token, Meta-approved templates, and
  explicit later approval.
- **External Staging/Production not validated:** `006` has not been applied to
  the approved external Staging environment or Production, and the live
  development database remains without `006` (worker heartbeat there reports
  `not_tracked`).
- **Engine difference:** local validation ran on MariaDB 10.4.32, not the
  approved MySQL 8.4 staging engine.
- **Migration path:** `006` was applied directly with the MySQL client to the
  isolated local schema, not through the project's guarded migration workflow;
  `prisma/migrations/` was intentionally left untouched.
- **Process cleanup:** the isolated staging API/worker processes were stopped
  after validation; the PM2 development processes on port 3000 were not
  modified. The temporary backup remains outside the repository.
