import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  assertPrismaCommandSafe,
  assertStagingPreflightSafe,
  isDatabaseTargetCommand,
  validateMigrationEnvironment,
} from '../scripts/prisma-migration-gate.mjs';
import { buildStagingPrismaArgs } from '../scripts/prisma-staging-runner-lib.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const validEnv = {
  BAGAZA_ENVIRONMENT: 'STAGING',
  STAGING_EXPECTED_ENVIRONMENT: 'staging',
  STAGING_EXPECTED_DB_USER: 'stage_user',
  NODE_ENV: 'test',
  STAGING_MIGRATION_APPROVED: 'true',
  STAGING_CREDENTIALS_STAGING_ONLY: 'true',
  STAGING_DATABASE_URL: 'mysql://stage_user:secret@stage.db.example.net:3306/bagaza_stage',
  DATABASE_URL: 'mysql://stage_user:secret@stage.db.example.net:3306/bagaza_stage',
  STAGING_EXPECTED_HOST: 'stage.db.example.net',
  STAGING_EXPECTED_PORT: '3306',
  STAGING_EXPECTED_SCHEMA: 'bagaza_stage',
  PRODUCTION_DATABASE_HOSTS: 'prod.example.net,*.prod-db.example.org',
};

describe('central Prisma migration safety gate', () => {
  it('accepts an explicitly approved staging MySQL identity', () => {
    expect(validateMigrationEnvironment(validEnv)).toEqual({
      host: 'stage.db.example.net', port: 3306, schema: 'bagaza_stage', user: 'stage_user', environment: 'STAGING',
    });
  });
  it('rejects exact production hosts and production subdomains', () => {
    expect(() => validateMigrationEnvironment({
      ...validEnv,
      STAGING_DATABASE_URL: 'mysql://stage_user:p@prod.example.net:3306/bagaza_stage',
      DATABASE_URL: 'mysql://stage_user:p@prod.example.net:3306/bagaza_stage',
      STAGING_EXPECTED_HOST: 'prod.example.net',
    })).toThrow('prohibited production hostname');
    expect(() => validateMigrationEnvironment({
      ...validEnv,
      STAGING_DATABASE_URL: 'mysql://stage_user:p@db.prod-db.example.org:3306/bagaza_stage',
      DATABASE_URL: 'mysql://stage_user:p@db.prod-db.example.org:3306/bagaza_stage',
      STAGING_EXPECTED_HOST: 'db.prod-db.example.org',
    })).toThrow('prohibited production hostname');
  });
  it('rejects missing and malformed denylist entries', () => {
    expect(() => validateMigrationEnvironment({ ...validEnv, PRODUCTION_DATABASE_HOSTS: '' })).toThrow('denylist is required');
    expect(() => validateMigrationEnvironment({ ...validEnv, PRODUCTION_DATABASE_HOSTS: 'prod.example.net,' })).toThrow('empty entry');
    expect(() => validateMigrationEnvironment({ ...validEnv, PRODUCTION_DATABASE_HOSTS: '*.com' })).toThrow('broad wildcard');
    expect(() => validateMigrationEnvironment({ ...validEnv, PRODUCTION_DATABASE_HOSTS: 'bad/path' })).toThrow('Invalid');
  });
  it('rejects missing staging identity and approval configuration', () => {
    expect(() => validateMigrationEnvironment({ ...validEnv, BAGAZA_ENVIRONMENT: undefined })).toThrow('explicitly identify STAGING');
    expect(() => validateMigrationEnvironment({ ...validEnv, STAGING_EXPECTED_ENVIRONMENT: undefined })).toThrow('explicitly identify STAGING');
    expect(() => validateMigrationEnvironment({ ...validEnv, STAGING_EXPECTED_PORT: undefined })).toThrow('approved staging port');
    expect(() => validateMigrationEnvironment({ ...validEnv, STAGING_MIGRATION_APPROVED: undefined })).toThrow('approval');
    expect(() => validateMigrationEnvironment({ ...validEnv, STAGING_CREDENTIALS_STAGING_ONLY: undefined })).toThrow('staging-only credential attestation');
  });
  it('rejects wrong schema and wrong provider', () => {
    expect(() => validateMigrationEnvironment({ ...validEnv, STAGING_EXPECTED_SCHEMA: 'other_schema' })).toThrow('approved staging host');
    expect(() => validateMigrationEnvironment({ ...validEnv, STAGING_EXPECTED_PORT: '3307' })).toThrow('approved staging host');
    expect(() => validateMigrationEnvironment({
      ...validEnv,
      STAGING_DATABASE_URL: 'postgresql://u:p@stage.db.example.net/bagaza_stage',
      DATABASE_URL: 'postgresql://u:p@stage.db.example.net/bagaza_stage',
    })).toThrow('must be MySQL');
    expect(() => validateMigrationEnvironment({ ...validEnv, STAGING_EXPECTED_DB_USER: 'production_user' })).toThrow('approved staging user');
    expect(() => validateMigrationEnvironment({ ...validEnv, STAGING_EXPECTED_PORT: 'not-a-port' })).toThrow('approved staging port');
    expect(() => validateMigrationEnvironment({
      ...validEnv,
      STAGING_EXPECTED_DB_USER: 'different_user',
      STAGING_DATABASE_URL: 'mysql://stage_user:secret@stage.db.example.net:3306/bagaza_stage',
      DATABASE_URL: 'mysql://stage_user:secret@stage.db.example.net:3306/bagaza_stage',
    })).toThrow('approved staging user');
  });
  it('normalizes IPv6 identities and validates encoded credentials without exposing them', () => {
    expect(validateMigrationEnvironment({
      ...validEnv,
      STAGING_DATABASE_URL: 'mysql://stage%5Fuser:encoded%40password@[::1]:3306/bagaza_stage',
      DATABASE_URL: 'mysql://stage%5Fuser:encoded%40password@[::1]:3306/bagaza_stage',
      STAGING_EXPECTED_HOST: '[::1]',
      PRODUCTION_DATABASE_HOSTS: 'prod.example.net,[2001:db8::1]',
    })).toEqual({ host: '[::1]', port: 3306, schema: 'bagaza_stage', user: 'stage_user', environment: 'STAGING' });
    expect(() => validateMigrationEnvironment({
      ...validEnv,
      STAGING_DATABASE_URL: 'mysql://stage_user:private-secret@stage.db.example.net:3306/bagaza_stage',
      DATABASE_URL: 'mysql://stage_user:private-secret@stage.db.example.net:3306/bagaza_stage',
      STAGING_EXPECTED_DB_USER: 'wrong-user',
    })).toThrow('approved staging user');
  });
  it('rejects production environment and conflicting database URLs', () => {
    expect(() => validateMigrationEnvironment({ ...validEnv, NODE_ENV: 'production' })).toThrow('Production process environment');
    expect(() => validateMigrationEnvironment({ ...validEnv, DATABASE_URL: 'mysql://x:y@other.example.net/db' })).toThrow('exactly match');
    expect(() => validateMigrationEnvironment({ ...validEnv, PRODUCTION_DATABASE_URL: 'mysql://prod:secret@prod.example.net/db' })).toThrow('Production database URL variables');
    expect(() => validateMigrationEnvironment({ ...validEnv, APP_ENV: 'production' })).toThrow('Conflicting environment');
  });
  it('identifies Prisma database-mutating and migration commands', () => {
    for (const command of [
      ['prisma', 'migrate', 'deploy'], ['prisma', 'migrate', 'dev'],
      ['prisma', 'migrate', 'reset'], ['prisma', 'db', 'push'],
      ['prisma', 'db', 'execute'], ['prisma', 'db', 'seed'], ['prisma', 'studio'],
    ]) expect(isDatabaseTargetCommand(command)).toBe(true);
    expect(isDatabaseTargetCommand(['prisma', 'migrate', 'diff', '--from-schema-datamodel', 'a.prisma', '--to-schema-datamodel', 'b.prisma', '--script'])).toBe(false);
    expect(isDatabaseTargetCommand(['prisma', 'migrate', 'diff', '--from-config-datasource', '--to-schema-datamodel', 'b.prisma'])).toBe(true);
    expect(isDatabaseTargetCommand(['prisma', 'validate'])).toBe(false);
    expect(isDatabaseTargetCommand(['prisma', 'generate'])).toBe(false);
  });
  it('rejects direct Prisma migration invocation before any database connection', () => {
    const prismaCli = path.join(root, 'node_modules', 'prisma', 'build', 'index.js');
    const env = { ...process.env, CHECKPOINT_DISABLE: '1' };
    for (const key of Object.keys(validEnv)) delete env[key];
    for (const key of ['DATABASE_URL', 'STAGING_DATABASE_URL', 'STAGING_EXPECTED_HOST', 'STAGING_EXPECTED_PORT', 'STAGING_EXPECTED_SCHEMA', 'STAGING_EXPECTED_ENVIRONMENT', 'STAGING_EXPECTED_DB_USER', 'BAGAZA_ENVIRONMENT', 'STAGING_MIGRATION_APPROVED', 'STAGING_CREDENTIALS_STAGING_ONLY', 'PRODUCTION_DATABASE_HOSTS']) delete env[key];
    const result = spawnSync(process.execPath, [prismaCli, 'migrate', 'deploy'], {
      cwd: root, env, encoding: 'utf8', timeout: 30000,
    });
    expect(result.error).toBeUndefined();
    expect(result.status).not.toBe(0);
    expect(`${result.stdout}\n${result.stderr}`).toContain('database mutations and interactive database tools are disabled');
    expect(`${result.stdout}\n${result.stderr}`).not.toContain('secret');
  });
  it('requires the approved runner even when direct CLI receives a valid-looking staging identity', () => {
    const prismaCli = path.join(root, 'node_modules', 'prisma', 'build', 'index.js');
    const env = { ...process.env, ...validEnv, CHECKPOINT_DISABLE: '1' };
    delete env.BAGAZA_PRISMA_APPROVED_RUNNER;
    const result = spawnSync(process.execPath, [prismaCli, 'migrate', 'status'], {
      cwd: root, env, encoding: 'utf8', timeout: 30000,
    });
    expect(result.status).not.toBe(0);
    expect(`${result.stdout}\n${result.stderr}`).toContain('must use the approved Staging runner');
    expect(`${result.stdout}\n${result.stderr}`).not.toContain('secret');
  });
  it('rejects direct migration even if a caller forges the runner marker and staging approval flags', () => {
    const prismaCli = path.join(root, 'node_modules', 'prisma', 'build', 'index.js');
    const env = {
      ...process.env,
      ...validEnv,
      CHECKPOINT_DISABLE: '1',
      BAGAZA_PRISMA_APPROVED_RUNNER: 'staging-status-v1',
      STAGING_MIGRATION_APPROVED: 'true',
    };
    const result = spawnSync(process.execPath, [prismaCli, 'migrate', 'deploy'], {
      cwd: root, env, encoding: 'utf8', timeout: 30000,
    });
    expect(result.status).not.toBe(0);
    expect(`${result.stdout}\\n${result.stderr}`).toContain('database mutations and interactive database tools are disabled');
    expect(`${result.stdout}\\n${result.stderr}`).not.toContain('secret');
  });
  it('rejects direct seed script invocation before Prisma client construction', () => {
    const tsxCli = path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs');
    const seedScript = path.join(root, 'prisma', 'seed.ts');
    const env = { ...process.env };
    for (const key of [
      'DATABASE_URL', 'STAGING_DATABASE_URL', 'STAGING_EXPECTED_HOST', 'STAGING_EXPECTED_PORT',
      'STAGING_EXPECTED_SCHEMA', 'STAGING_EXPECTED_ENVIRONMENT', 'STAGING_EXPECTED_DB_USER',
      'BAGAZA_ENVIRONMENT', 'STAGING_MIGRATION_APPROVED', 'STAGING_CREDENTIALS_STAGING_ONLY',
      'PRODUCTION_DATABASE_HOSTS', 'PRODUCTION_DATABASE_URL', 'PROD_DATABASE_URL',
    ]) delete env[key];
    const result = spawnSync(process.execPath, [tsxCli, seedScript], {
      cwd: root, env, encoding: 'utf8', timeout: 30000,
    });
    expect(result.error).toBeUndefined();
    expect(result.status).not.toBe(0);
    expect(`${result.stdout}\n${result.stderr}`).toContain('Seed execution is disabled; no protected Staging seed runner exists');
    expect(`${result.stdout}\n${result.stderr}`).not.toContain('secret');
  });
  it('rejects implicit dotenv loading and production credential aliases', () => {
    expect(() => validateMigrationEnvironment({ ...validEnv, DOTENV_CONFIG_PATH: '.env.production' })).toThrow('Preloaded environment');
    expect(() => validateMigrationEnvironment({ ...validEnv, DOTENV_CONFIG_OVERRIDE: 'true' })).toThrow('Preloaded environment');
    expect(() => validateMigrationEnvironment({ ...validEnv, NODE_OPTIONS: '--require ./custom-env-loader.js' })).toThrow('Preloaded environment');
    expect(() => validateMigrationEnvironment({ ...validEnv, MYSQL_URL: 'mysql://prod-user:secret@prod.example.net/prod' })).toThrow('Additional database URL aliases');
    expect(() => assertPrismaCommandSafe(['prisma', 'db', 'pull'], {
      ...validEnv,
      BAGAZA_PRISMA_APPROVED_RUNNER: 'staging-status-v1',
      DATABASE_URL_PROD: 'set',
    })).toThrow('database mutations and interactive database tools are disabled');
  });
  it('keeps npm, seed, and Docker migration entrypoints disabled or gated', () => {
    const packageJson = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as { scripts: Record<string, string> };
    const entrypoint = readFileSync(path.join(root, 'docker', 'entrypoint.sh'), 'utf8');
    const dockerfile = readFileSync(path.join(root, 'Dockerfile'), 'utf8');
    const seed = readFileSync(path.join(root, 'prisma', 'seed.ts'), 'utf8');
    expect(packageJson.scripts['prisma:migrate']).toContain('migration-workflow-disabled');
    expect(packageJson.scripts['prisma:deploy']).toContain('migration-workflow-disabled');
    expect(packageJson.scripts['db:seed']).toContain('migration-workflow-disabled');
    expect(packageJson.scripts['prisma:studio']).toContain('migration-workflow-disabled');
    expect(entrypoint).toContain('application startup never migrates');
    expect(entrypoint).not.toContain('npx prisma migrate deploy');
    expect(dockerfile).toContain('COPY --from=build /app/prisma.config.js ./prisma.config.js');
    expect(seed).toContain('assertPrismaSeedSafe(process.env)');
    expect(seed).not.toContain('generatedPassword');
    expect(packageJson.scripts['prisma:staging:status']).toContain('prisma-staging-runner.mjs status');
  });
  it('closes password-argument smoke tests, legacy PII exports, and mock/live WhatsApp ambiguity', () => {
    const packageJson = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as { scripts: Record<string, string> };
    const smokeAuth = readFileSync(path.join(root, 'scripts', 'smoke-auth.ts'), 'utf8');
    const smokeAdmin = readFileSync(path.join(root, 'scripts', 'smoke-admin.ts'), 'utf8');
    const dbInspect = readFileSync(path.join(root, 'scripts', 'db-inspect.mjs'), 'utf8');
    const snapshot = readFileSync(path.join(root, 'scripts', 'snapshot-data.mjs'), 'utf8');
    const compose = readFileSync(path.join(root, 'compose.staging.yml'), 'utf8');
    const worker = readFileSync(path.join(root, 'scripts', 'whatsapp-worker.ts'), 'utf8');
    expect(packageJson.scripts['db:seed']).toContain('migration-workflow-disabled');
    expect(smokeAuth).toContain('process.argv.length > 2');
    expect(smokeAdmin).toContain('process.argv.length > 2');
    expect(smokeAuth).toContain('verifyStagingIdentity');
    expect(smokeAdmin).toContain('verifyStagingIdentity');
    expect(dbInspect).toContain('disabled');
    expect(snapshot).toContain('disabled');
    expect(compose).toContain('127.0.0.1');
    expect(compose).toContain('STAGING_VOLUME_NAME');
    expect(compose).not.toContain('-p${STAGING_DB_ROOT_PASSWORD}');
    expect(worker).toContain("WHATSAPP_PROVIDER === 'meta-cloud-api'");
    expect(worker).toContain("WHATSAPP_LIVE_SEND_ENABLED === 'true'");
    expect(worker).not.toContain('@whiskeysockets/baileys');
  });
  it('allows only the canonical read-only status command and rejects alternate config or mutation arguments', () => {
    expect(buildStagingPrismaArgs(['status'], root)).toEqual([
      'migrate', 'status', '--config', path.join(root, 'prisma.config.js'),
    ]);
    for (const args of [
      ['deploy'], ['status', '--config', 'other.config.js'], ['status', '--config=other.config.js'],
      ['db', 'execute', '--file', 'secret.sql'], ['migrate', 'reset'], [],
    ]) expect(() => buildStagingPrismaArgs(args, root)).toThrow('Unsupported Staging Prisma command');
  });
  it('allows read-only preflight identity without migration approval but still requires explicit staging identity', () => {
    const { STAGING_MIGRATION_APPROVED: _ignored, ...preflightEnv } = validEnv;
    expect(assertStagingPreflightSafe({
      ...preflightEnv,
      BAGAZA_PRISMA_APPROVED_RUNNER: 'staging-preflight-v1',
    })).toMatchObject({ host: 'stage.db.example.net', schema: 'bagaza_stage', user: 'stage_user' });
    expect(() => assertStagingPreflightSafe({
      ...preflightEnv,
      BAGAZA_PRISMA_APPROVED_RUNNER: 'staging-preflight-v1',
      STAGING_EXPECTED_HOST: 'prod.example.net',
      STAGING_DATABASE_URL: 'mysql://stage_user:secret@prod.example.net:3306/bagaza_stage',
      DATABASE_URL: 'mysql://stage_user:secret@prod.example.net:3306/bagaza_stage',
    }))
      .toThrow('prohibited production hostname');
  });
  it('suppresses secret output for rejected runner requests and keeps mutation aliases disabled', () => {
    const runner = path.join(root, 'scripts', 'prisma-staging-runner.mjs');
    const env = { ...process.env, DATABASE_URL: 'mysql://user:secret-value@prod.example.net/db' };
    const result = spawnSync(process.execPath, [runner, 'status', '--config=external.js'], {
      cwd: root, env, encoding: 'utf8', timeout: 30000,
    });
    expect(result.status).not.toBe(0);
    expect(`${result.stdout}\n${result.stderr}`).not.toContain('secret-value');
    const packageJson = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as { scripts: Record<string, string> };
    expect(packageJson.scripts['prisma:migrate']).toContain('migration-workflow-disabled');
    expect(packageJson.scripts['prisma:deploy']).toContain('migration-workflow-disabled');
  });
});
