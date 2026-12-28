/**
 * Returns a small, log-safe description of an error.
 * Deliberately excludes message, stack, request data, Prisma meta, and any
 * credentials that provider/database messages might embed.
 */
export type SafeErrorContext = {
  errorName: string;
  errorCode?: string;
  prismaCode?: string;
};

export function safeErrorContext(error: unknown): SafeErrorContext {
  const source =
    typeof error === 'object' && error !== null
      ? (error as Record<string, unknown>)
      : {};

  const rawName = typeof source.name === 'string' ? source.name : 'Error';
  const errorName = /^[A-Za-z0-9_.-]{1,80}$/.test(rawName) ? rawName : 'Error';
  const rawCode = typeof source.code === 'string' ? source.code : undefined;
  const prismaCode = rawCode && /^P\d{4}$/.test(rawCode) ? rawCode : undefined;
  const errorCode =
    rawCode && /^[A-Za-z0-9_.-]{1,60}$/.test(rawCode) && rawCode !== prismaCode
      ? rawCode
      : undefined;

  return {
    errorName,
    ...(errorCode ? { errorCode } : {}),
    ...(prismaCode ? { prismaCode } : {}),
  };
}
