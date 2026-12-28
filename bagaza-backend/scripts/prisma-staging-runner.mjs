import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { assertStagingPreflightSafe, validateMigrationEnvironment } from './prisma-migration-gate.mjs';
import { buildStagingPrismaArgs } from './prisma-staging-runner-lib.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fail = (message) => {
  console.error(`[staging-prisma] ${message}`);
  process.exitCode = 78;
};

let args;
let mode;
try {
  const userArgs = process.argv.slice(2);
  if (userArgs.length === 1 && userArgs[0] === 'preflight') {
    assertStagingPreflightSafe({ ...process.env, BAGAZA_PRISMA_APPROVED_RUNNER: 'staging-preflight-v1' });
    mode = 'preflight';
  } else {
    args = buildStagingPrismaArgs(userArgs, repoRoot);
    validateMigrationEnvironment(process.env, { requireMigrationApproval: false });
    mode = 'status';
  }
} catch (error) {
  fail(error instanceof Error ? error.message : 'Staging Prisma preflight failed.');
}

if (!process.exitCode && mode) {
  const env = {
    ...process.env,
    BAGAZA_PRISMA_APPROVED_RUNNER: mode === 'preflight' ? 'staging-preflight-v1' : 'staging-status-v1',
  };
  const command = mode === 'preflight'
    ? [path.join(repoRoot, 'node_modules', 'tsx', 'dist', 'cli.mjs'), path.join(repoRoot, 'scripts', 'staging-db-preflight.ts')]
    : [path.join(repoRoot, 'node_modules', 'prisma', 'build', 'index.js'), ...args];
  const result = spawnSync(process.execPath, command, {
    cwd: repoRoot,
    env,
    encoding: 'utf8',
    stdio: 'pipe',
  });
  if (result.error || result.status !== 0) {
    fail(`Read-only Staging ${mode} failed. Database and credential details were suppressed.`);
  } else {
    if (mode === 'preflight') process.stdout.write(result.stdout ?? '');
    else console.log('[staging-prisma] Read-only migration status completed for the explicitly approved Staging identity.');
  }
}
