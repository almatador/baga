# Route permission coverage

This map summarizes `permissionForRoute()` in `src/core/security/permissions.ts`.
The exhaustive route tuple assertions live in `tests/route-permissions.test.ts`.
Public routes and webhook HMAC rules are documented in `docs/api.md`.

| Route family | Read | Create / action | Update / manage | Delete |
|---|---|---|---|---|
| Products | `products.read` | `products.create`; publish uses `products.publish`; images use `products.images.manage` | `products.update`; variant edits use `products.update` | `products.delete`; image delete uses `products.images.manage` |
| Categories | `categories.read` | `categories.create` | `categories.update` | `categories.delete` |
| Customers | `customers.read` | `customers.create` | `customers.update` | `customers.delete` |
| Inventory | `inventory.read` | Receive/adjust uses `inventory.adjust` | `inventory.adjust` | Not exposed |
| Orders | `orders.read` | `orders.create`; approve/cancel/assign/return/supplier actions use dedicated permissions | `orders.update` or `orders.update_status` | Not exposed |
| Suppliers | `suppliers.read` | `suppliers.manage`; payments use `supplier_payments.create` | `suppliers.manage` | Supplier status toggle and product-link operations require `suppliers.manage`; deletion remains restricted to suppliers with no history |
| Invoices / payments | `invoices.read` / `payments.read` | `invoices.create` / `payments.manage` | `invoices.update` / `payments.manage` | Not exposed |
| Deliveries | Admin listing and all-agent list require `deliveries.manage`; agent portal reads use scoped `deliveries.read` | Agent create requires `deliveries.manage` | Agent profile/reassign/actions require `deliveries.manage`; agent portal mutations use scoped `deliveries.update` | Not exposed |
| Settlements / finance | `settlements.read` / `finance.read` | Settlement writes require `settlements.manage` | Same | Not exposed |
| WhatsApp / distribution | `whatsapp.read` / `distribution.read` | Queue message requires `whatsapp.send` and emits minimized audit; group/session changes `whatsapp.manage`; broadcast `distribution.manage` | Matching manage permission | Not exposed |
| Settings / audit | `settings.read` | Settings writes `settings.manage` | `settings.manage` | Not exposed |
| Users | `users.manage` for current user routes | `users.manage` | `users.manage` | Not exposed |
| Analytics / dashboard | `analytics.read` | Not exposed | Not exposed | Not exposed |
| AI studio | `products.read` | Mutations use `products.images.manage` | Same | Not exposed |

## Security review notes

- Unknown route/method mappings return no permission and are denied by the
  protected-route wrapper.
- The all-agents directory is manager-only because the courier role has
  `deliveries.read`; `/agent` routes scope records to the authenticated courier.
- `POST /webhooks/payments/:provider` is outside bearer authentication and must
  pass raw-body HMAC verification.
- `POST /supplier-confirm/api/lookup` and `/respond` are public but require a
  128-bit single-use token sent in the JSON body. They expose only order
  reference, supplier name and variants (no customer PII or prices), are rate
  limited, expire after `SUPPLIER_CONFIRMATION_TTL_HOURS`, and claim a response
  with a compare-and-set. The token stays in the page URL fragment.
- Order payloads never contain the supplier token. `GET
  /orders/:id/supplier-link` is gated by `orders.supplier`; read-only order
  access sees confirmation state but cannot retrieve or copy the actionable
  link.
- Production browser CORS now uses exact `CORS_ORIGINS`; empty means no
  cross-origin browser access. Development remains permissive for local work.
- Audit event writes use the shared best-effort writer. They do not block a
  successful business operation if the audit table is unavailable.

## Staging smoke credential handling

- `npm run smoke:commerce` accepts no password CLI argument. It verifies MySQL staging identity and production-host denylist, then prompts with hidden echo.
- For non-interactive use, inject `STAGING_ADMIN_PASSWORD` only from a protected secret store. Do not put secrets in command history, CLI args, logs, or shell transcripts.
- The denylist rejects exact production hosts and all subdomains; malformed entries fail closed. `DATABASE_URL` must equal the staging URL. Staging isolation and scoped credentials remain required.
- Smoke has not been run because no staging identity/admin credentials were verified.

## Supplier status control

`PATCH /suppliers/:id/status` maps exclusively to `suppliers.manage`; read-only and payment-only permissions do not authorize toggling. The admin toggle is rendered only for users with that permission; the server guard remains authoritative. Status changes emit `supplier.activate`/`supplier.deactivate` audit records.

## Automation design permissions

`automation.read`, `automation.manage`, and `automation.retry` remain proposed only and are not registered or usable because the engine/API is not implemented.
