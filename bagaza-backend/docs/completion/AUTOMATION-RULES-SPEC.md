# Automation Rules Engine — Implementation Specification

**Status:** Approved design baseline (clarifications dated 2026-12-12); engine implementation and migration remain unimplemented. Scope is operational automation for BAGAZA, with WhatsApp as the customer messaging channel and COD operations in scope.

## Rule structure and lifecycle

A rule has `id`, stable `key`, `name`, `description`, `trigger_type`, validated `conditions_json`, ordered `actions_json`, `status` (`draft`, `active`, `paused`, `archived`), `revision`, `activation_generation`, `cooldown_seconds`, `max_attempts` (default 5, hard maximum 8), retry base/cap, `created_by`, `updated_by`, and timestamps. Each edit increments revision; a run stores the exact revision and immutable condition/action snapshot used, so later edits cannot rewrite history. Rules start as draft. Activation requires permission and a successful schema validation plus dry-run preview. Pause increments an activation generation, cancels queued/retry-wait runs for the prior generation, and gates each next action through a locked durable dispatch marker. An already-marked dispatch may finish; later actions stop. Resume increments generation, so old runs stay suppressed. Archive is soft and retains history.

## Triggers and event model

Initial allowlist: `order.created`, `order.status_changed`, `inventory.threshold_crossed`, `order.overdue`, `delivery.assigned`, and `cod.settlement_overdue`. Business services publish an event and a rule-set snapshot in the same transaction as the state change via a database outbox; a separate fan-out transaction atomically creates every captured rule run and marks the event processed. Scheduled triggers use deterministic time buckets and query bounded batches. No arbitrary cron strings, source code, SQL, shell, or outbound URLs are allowed.

Event payloads are versioned, typed, and contain only fields needed by rules: event ID, type, occurred_at, entity type/id, old/new status or quantity, and selected safe references. Do not copy credentials, payment secrets, or full customer conversations into events. If customer/courier delivery is needed, resolve a destination at action execution time and mask it in history.

## Conditions and evaluation

Use a JSON DSL with `all`/`any` groups and whitelisted typed field paths per trigger. Operators: `eq`, `ne`, `in`, `not_in`, `gt`, `gte`, `lt`, `lte`, and `exists`. Validate with Zod on create/update and again at execution. Reject unknown fields, excessive nesting, huge lists, invalid types, arbitrary expression strings, regex backtracking patterns, and unsupported operators. Evaluation is deterministic, bounded, and has no database query or network access. Missing values do not match except with `exists`.

For inventory, fire only on a crossing from `old_qty > threshold` to `new_qty <= threshold`; store transition/event key to avoid repeated alerts while stock remains low. For delayed orders, use a scheduled age/SLA condition and exclude terminal statuses. Settlement overdue is derived from delivery completion plus configured settlement window until an eligible cash settlement closes the balance.

## Supported actions

1. Create in-app admin notification for an allowed role.
2. Enqueue approved WhatsApp template through the existing outbox/provider worker for a customer or courier, with approved placeholder allowlist and consent/eligibility checks.
3. Create an operations/finance alert notification with a link to the relevant record.

Actions are ordered, individually persisted with per-action states, and idempotent at the internal outbox boundary; successful actions are skipped during retries. No arbitrary HTTP, email, payment/refund, status mutation, or executable action in v1. Per-rule and global rate limits prevent notification storms. Templates are selected by ID and rendered with escaped values; secrets and full phone numbers are never stored in run details.

## Persistence schema and indexes

Use three tables rather than the current two-table proposal:

- `automation_rules`: fields above; JSON conditions/actions; `status`, `trigger_type`, revision and actor IDs. Index `(status, trigger_type, updated_at)` and `(created_by, updated_at)`.
- `automation_events`: `id`, unique non-null `event_key`, event type/version, entity reference, payload JSON, status, `available_at`, attempts, lease token/expiry, created/processed timestamps, sanitized error code. Index `(status, available_at, id)` and `(entity_type, entity_id, created_at)`; unique `event_key`.
- `automation_runs`: `id`, `rule_id`, rule revision, event ID, non-null unique `idempotency_key`, status, attempt count, next attempt time, lease, timestamps, action result summary, sanitized error code/message. Index `(status, next_attempt_at, id)`, `(rule_id, created_at)`, and `(event_id, rule_id)`. Keep run history when rules are archived; use restrictive FK or soft references, never cascade-delete audit history.

Use `utf8mb4`; JSON fields are size-limited and validated. `automation_events.delivery_attempts`/`max_delivery_attempts` track fan-out only, while `automation_runs.execution_attempts`/`max_attempts` track rule processing; action state keeps a third per-action count. Avoid nullable fields in unique deduplication keys: MySQL allows multiple NULL values in unique indexes, so the existing proposed `(rule_id, trigger_ref_type, trigger_ref_id)` does not prevent duplicate rows when either reference is NULL. Replace it with a required deterministic `idempotency_key` such as SHA-256 of `event_key + rule_id + revision`; scheduled tasks include the deterministic time bucket.

## Queue, idempotency, and retries

The outbox is the durable queue; do not rely on in-memory timers. Workers claim due rows in short transactions with row locks/leases (`FOR UPDATE SKIP LOCKED` where supported), process outside the claim transaction, and finalize with lease token compare-and-set. Expired leases become claimable. A unique run idempotency key blocks duplicate event delivery; each action also uses an idempotency key in its notification outbox/provider boundary. This provides at-least-once delivery with deduplicated effects, not a claim of exactly-once network delivery.

Maximum attempts: 5 total by default, hard maximum 8. Retry transient network, timeout, throttling and temporary DB errors with exponential backoff from 30 seconds, capped at 15 minutes, plus jitter and provider `Retry-After` where present. Invalid rule/data, missing destination, forbidden action and permanent provider rejection fail terminally. After the limit, status becomes `dead_letter`; raise one admin alert. Preserve safe error code, attempt timestamps, and correlation IDs; do not log secrets or message bodies. Manual retry requires `automation.retry`, records actor/reason, and creates a new retry cycle linked to the prior run.

## Execution history and failure states

Run statuses: `queued`, `running`, `retry_wait`, `succeeded`, `partially_failed`, `failed`, `skipped`, `cancelled`, `dead_letter`. Every match, condition miss, cooldown suppression, action result, retry and manual replay has a durable record. Store start/end times, attempt, rule revision, event reference, matched/skipped reason, action IDs/results, sanitized error code and correlation ID. Event payload is minimized and retained up to 7 days before redaction; non-PII execution/action summaries are retained for 1 year, subject to legal/accounting review.

## Permissions and audit

Add `automation.read`, `automation.manage`, and `automation.retry`; grant management only to administrator/operations roles after role review. Reads are permission-filtered. Audit `automation.rule.create`, `.update`, `.activate`, `.pause`, `.archive`, `.replay`, and `automation.run.retry`, recording actor, rule ID/revision, changed field names, and reason. Do not duplicate PII or credentials into audit details. Rule activation and manual retry must be explicit audited actions.

## API and admin UI

- `GET /automation/rules` — paginated list/filter by status and trigger.
- `POST /automation/rules` — create draft.
- `GET /automation/rules/:id` — configuration and latest summary.
- `PATCH /automation/rules/:id` — edit draft/paused only; validate and increment revision.
- `POST /automation/rules/:id/validate` — schema/permission/recipient checks; no side effects.
- `POST /automation/rules/:id/preview` — dry-run against a sanitized sample; no sends.
- `POST /automation/rules/:id/activate`, `/pause`, `/archive` — lifecycle actions.
- `GET /automation/runs` and `GET /automation/runs/:id` — paginated history and detail.
- `POST /automation/runs/:id/retry` — authorized, reason required, idempotent request.

All mutations require CSRF/auth protections already used by admin APIs, Zod validation, request size limits, and audit. UI needs a rules list, trigger-based builder, typed condition/action forms (no raw JSON as normal editing), permissioned activation, sample preview, run-history view with attempts/status/reason, and dead-letter/retry controls. Existing “Automation Center” is distribution monitoring and is not the rules UI.

## Practical BAGAZA scenarios

1. **Customer order status update:** trigger `order.status_changed`; condition `new_status in [confirmed, dispatched, delivered]`; action enqueue an approved WhatsApp template with order number/status. Skip duplicate transitions via event key and honor contact policy.
2. **Low stock alert:** trigger `inventory.threshold_crossed`; condition `new_qty <= 3`; action notify inventory/admin role with product and variant. One alert per downward crossing; re-arm only after stock recovers above threshold.
3. **Delayed order alert:** scheduled `order.overdue`; condition status is non-terminal and age exceeds configured SLA (e.g. 24h); notify operations with order link. Deduplicate by order/rule/SLA bucket and stop after terminal transition.
4. **Courier assignment:** trigger `delivery.assigned`; condition courier has eligible WhatsApp destination and delivery is active; action enqueue approved courier template with masked order summary. Reassignment creates a new event and idempotency key.
5. **Overdue COD settlement:** scheduled `cod.settlement_overdue`; condition delivered cash remains outstanding after the configured window (e.g. 24h); notify finance with agent, amount and delivery references. Recalculate balance before action to avoid stale alerts; deduplicate per outstanding settlement window.

## Existing proposal review and gate

`prisma/proposed-migrations/002_automation_rules.sql` is not sufficient for the above: it has no durable outbox, retry/lease state, revision snapshots or action idempotency; nullable trigger refs weaken uniqueness; `ON DELETE CASCADE` can erase run history. Keep it unexecuted. Replace/revise the proposal only after this specification is reviewed and approved. No migration has been run.

## Required implementation clarifications (approved baseline)

### Event reception, revision pinning, and atomic fan-out

An event is **received** when the source business transaction commits. In that same transaction, the publisher inserts `automation_events` with its minimal payload and an immutable `rule_set_snapshot` of every rule active for that trigger at the transaction's consistent read point: rule ID, revision, activation generation, trigger, conditions, actions, and retry settings. A later edit/activation never changes this snapshot. Events received before activation do not acquire that rule on reprocessing; events received while active retain that exact revision even if the rule is later edited.

Event delivery means processing an outbox event and durably fanning it out into rule runs. The worker claims one event lease and, in a **single database transaction**, inserts one run for every captured active rule (using deterministic run keys; condition misses become durable `skipped` runs), then marks the event `processed` and clears the lease. Either all run rows and the processed mark commit, or none do. A retry therefore cannot leave only a subset of eligible runs. Unique event/run keys make a repeated delivery harmless. The rule worker executes runs separately after fan-out.

### Two independent attempt counters

`automation_events.delivery_attempts` counts only event lease/fan-out attempts; it has a separate `max_delivery_attempts`, `next_attempt_at`, `last_error_code`, lease, and dead-letter state. It is incremented for each delivery attempt and does not consume a rule's retry budget. `automation_runs.execution_attempts` counts rule evaluation/action orchestration attempts, with its own `max_attempts`, retry schedule, lease and dead-letter state. Each `action_states` element also tracks action-level dispatch attempts and outcome. A failed DB fan-out retries the event; a failed rule action retries only that run/action. These counters and histories are never conflated.

### Pause and action-start boundary

Pause is a transaction that sets status to `paused`, increments `activation_generation`, and marks queued/retry-wait runs for the prior generation `cancelled` (or `skipped` with `rule_paused`) before commit. Each run stores its captured generation. Before claiming a run and **before durably dispatching every next action**, the worker verifies current rule status is active and generation equals the run snapshot. It commits an action lease/`dispatching` marker while holding the rule row lock. The pause transaction takes that same lock. No action whose dispatch marker is committed after pause can proceed. An action already durably marked dispatching before pause is considered in flight and may finish; all later actions stop. Resume increments generation again, so old event runs can never restart after a pause/resume; only newly received events use the new generation. The saved run snapshot is still used for history.

### Partial action failure and retry

Each ordered action has a persistent state keyed by action index and stable action key: `pending`, `dispatching`, `succeeded`, `retry_wait`, `failed`, or `needs_reconciliation`; attempt count, idempotency key, safe provider reference, and sanitized error code. Before dispatch, persist `dispatching`; after confirmed success, persist `succeeded`. On retry, successful actions are skipped and only unfinished retryable actions resume. A terminal action failure does not rerun earlier successes; the run becomes `partially_failed` if at least one action succeeded, otherwise `failed`. The run reaches `succeeded` only when all actions succeed or an explicit configured continue-on-terminal policy has marked an action skipped. Exponential retries are per transient action, up to the run's snapshot max attempts (5 default, maximum 8); exhausted failures go to dead letter.

### WhatsApp idempotency and ambiguous outcomes

Use `SHA-256(run_idempotency_key + action_key)` as the internal WhatsApp outbox idempotency key and enforce uniqueness before contacting the provider. Reuse the same provider/client message ID across retries when the selected adapter supports caller-supplied stable IDs or provider idempotency. A webhook/status callback with the same provider message ID updates the existing outbox/action state; it never creates a second logical send. Provider capability is explicit per adapter. Since WhatsApp/Baileys does not provide a universal server-side idempotency guarantee, a timeout after dispatch with unknown acceptance is **not blindly resent**: mark `needs_reconciliation`, query/reconcile by stable message ID/status callback, and require an audited manual decision if acceptance remains unknown. Thus the design does not claim exactly-once network delivery. Definite pre-send failures may retry; confirmed provider acceptance is persisted as success and never sent again.

### Payload retention, redaction, and minimization

Events carry only typed fields needed by the trigger/actions, never credentials, payment secrets, full message bodies, addresses, or conversation histories. Customer/courier destination is resolved at send time; rendered body and full phone are not copied to run/audit logs. Keep encrypted/minimized raw event payload for at most 7 days, then clear `payload` and PII-bearing snapshot fields while retaining event key/hash, type/version, entity reference, status, timestamps and error code. Keep rule snapshots with run history, but snapshots contain configuration/template identifiers and placeholder names only. Keep non-PII run/action summaries and audit metadata for 1 year, then retain aggregate counts or purge according to the approved records schedule. Provide a redaction job, bounded batches, and an audited/manual retention override; legal/accounting retention rules may require owner review before choosing production periods.

### Schema/migration decisions

`automation_events.delivery_attempts` and `automation_runs.execution_attempts` are separate counters. `rule_set_snapshot` pins active revisions at event receipt. `activation_generation` fences paused/resumed runs. Fan-out is atomic. `action_states` preserves successful steps and WhatsApp outbox keys. `max_delivery_attempts` is distinct from rule `max_attempts`. Event/run keys are required non-null SHA-256 CHAR(64), and run/event foreign keys use RESTRICT so execution history cannot cascade away. SQL remains proposed and unapplied.
