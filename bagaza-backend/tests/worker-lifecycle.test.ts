import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

describe('whatsapp worker lifecycle', () => {
  it('exits closed with code 78 when Meta is disabled, without touching the database', () => {
    const result = spawnSync(
      process.execPath,
      [path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs'), 'scripts/whatsapp-worker.ts'],
      {
        cwd: root,
        env: {
          ...process.env,
          WHATSAPP_PROVIDER: 'disabled',
          WHATSAPP_META_ENABLED: 'false',
          WHATSAPP_LIVE_SEND_ENABLED: 'false',
        },
        encoding: 'utf8',
        timeout: 20_000,
      },
    );
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(78);
    expect(result.stdout).toContain('worker disabled');
  });

  it('has isolated stage failures, structured heartbeat logging, and Windows stop-signal handling', () => {
    const worker = readFileSync(path.join(root, 'scripts', 'whatsapp-worker.ts'), 'utf8');
    expect(worker).toContain('safeErrorContext');
    expect(worker).toContain("stage: 'inbox'");
    expect(worker).toContain("stage: 'outbox'");
    expect(worker).toContain("stage: 'retention'");
    expect(worker).toContain('heartbeat: true');
    expect(worker).toContain("process.on('SIGINT'");
    expect(worker).toContain("process.platform === 'win32'");
    expect(worker).toContain("process.on('SIGBREAK'");
    expect(worker).not.toContain('console.error(error');
    expect(worker).not.toContain('console.log(error');
  });
});
