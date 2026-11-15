/**
 * Minimal CSV writer.
 *
 * Excel on Windows needs a UTF-8 BOM to render Arabic correctly, and fields that
 * start with `=`, `+`, `-` or `@` are prefixed with a quote so spreadsheets do not
 * execute them as formulas (CSV injection).
 */

const BOM = '\uFEFF';

function escapeCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let text = String(value);

  if (/^[=+\-@]/.test(text)) text = `'${text}`;

  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function toCsv(
  headers: readonly string[],
  rows: ReadonlyArray<ReadonlyArray<unknown>>,
  options: { bom?: boolean } = {},
): string {
  const lines = [headers.map(escapeCell).join(',')];
  for (const row of rows) lines.push(row.map(escapeCell).join(','));
  return `${options.bom === false ? '' : BOM}${lines.join('\r\n')}\r\n`;
}

/** `2026-11-15` — stable filename component. */
export function fileStamp(date: Date = new Date()): string {
  return date.toISOString().slice(0, 10);
}
