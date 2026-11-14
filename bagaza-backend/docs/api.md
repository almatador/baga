# API

The authoritative endpoint contract for the commerce vertical slice lives in
[`PRD-vertical-slice.md`](./PRD-vertical-slice.md).

For the live, always-up-to-date schema, start the API and open Swagger UI
(registered by `src/core/plugins/swagger.ts`):

```powershell
npm run dev
# then open the Swagger route printed at boot (default /docs)
```

Authentication: every route except `GET /health` and `/auth/*` requires
`Authorization: Bearer <access-token>`.

Response envelope:

```json
{ "success": true, "data": { } }
{ "success": false, "error": { "code": "CONFLICT", "message": "…", "details": { } } }
```

Operational examples (login, orders, dispatch, settlements, broadcast) are in
[`RUNBOOK.md`](./RUNBOOK.md).
