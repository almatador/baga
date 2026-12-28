import path from 'node:path';

/** The only database operation currently approved by the repository runner is read-only migration status. */
export function buildStagingPrismaArgs(userArgs, repoRoot) {
  if (userArgs.length !== 1 || userArgs[0] !== 'status') {
    throw new Error('Unsupported Staging Prisma command. Only the exact read-only "status" operation is enabled.');
  }
  if (userArgs.some((arg) => arg === '--config' || arg.startsWith('--config='))) {
    throw new Error('Alternate Prisma config files are prohibited by the approved runner.');
  }
  return [
    'migrate',
    'status',
    '--config',
    path.resolve(repoRoot, 'prisma.config.js'),
  ];
}
