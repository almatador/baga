// The former script exported customer/order PII to an unencrypted local JSON
// file and could connect through any DATABASE_URL. It is intentionally disabled.
// Use the documented backup/restore process against an isolated Staging target.
console.error('[snapshot-data] disabled; this legacy export could disclose business/customer data.');
process.exitCode = 78;
