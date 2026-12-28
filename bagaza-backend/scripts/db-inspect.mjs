// Database inspection was moved to the gated, read-only Staging preflight.
// This entrypoint remains as a fail-closed compatibility stub; it never loads a DB client.
console.error('[db-inspect] disabled; use the approved read-only Staging preflight after provisioning.');
process.exitCode = 78;
