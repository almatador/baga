export type ProductionPolicyInput = {
  nodeEnv: string;
  jwtSecret: string;
  corsOrigins?: string;
  liveSendEnabled: boolean;
  whatsappProvider: string;
  whatsappMetaEnabled: boolean;
  whatsappMetaAccessToken?: string;
  whatsappMetaPhoneNumberId?: string;
};

export type LiveSendConfigurationInput = Pick<
  ProductionPolicyInput,
  | 'liveSendEnabled'
  | 'whatsappProvider'
  | 'whatsappMetaEnabled'
  | 'whatsappMetaAccessToken'
  | 'whatsappMetaPhoneNumberId'
>;

/**
 * Turns a comma-separated CORS allowlist into normalized origins.
 * Wildcards, credentials in URLs, paths, and non-HTTP schemes are rejected.
 */
export function normalizeCorsOrigins(
  configuredOrigins: string | undefined,
  options: { requireHttps: boolean },
): string[] {
  const entries = configuredOrigins
    ?.split(',')
    .map((origin) => origin.trim())
    .filter(Boolean) ?? [];
  const origins: string[] = [];

  for (const entry of entries) {
    if (entry === '*') {
      throw new Error('Wildcard origins are not allowed');
    }

    let parsed: URL;
    try {
      parsed = new URL(entry);
    } catch {
      throw new Error('Each origin must be an absolute http(s) origin');
    }

    if (parsed.username || parsed.password) {
      throw new Error('Origins must not contain credentials');
    }
    if (parsed.pathname !== '/' || parsed.search || parsed.hash) {
      throw new Error('Origins must not contain a path, query or fragment');
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new Error('Origins must use http or https');
    }
    if (options.requireHttps && parsed.protocol !== 'https:') {
      throw new Error('Production origins must use https');
    }

    origins.push(parsed.origin);
  }

  return [...new Set(origins)];
}

export function isWeakJwtSecret(secret: string): boolean {
  const value = secret.trim();
  if (value.length < 32) return true;
  if (new Set(value).size < 8) return true;
  if (/(change.?me|replace.?me|your.?secret|secret.?key.?here|example|test.?only|development.?secret|password)/i.test(value)) {
    return true;
  }
  return false;
}

export function liveSendConfigurationIssues(input: LiveSendConfigurationInput): string[] {
  if (!input.liveSendEnabled) return [];

  const issues: string[] = [];
  if (input.whatsappProvider !== 'meta-cloud-api') {
    issues.push('WHATSAPP_LIVE_SEND_ENABLED=true requires WHATSAPP_PROVIDER=meta-cloud-api');
  }
  if (!input.whatsappMetaEnabled) {
    issues.push('WHATSAPP_LIVE_SEND_ENABLED=true requires WHATSAPP_META_ENABLED=true');
  }
  if (!input.whatsappMetaAccessToken?.trim()) {
    issues.push('WHATSAPP_LIVE_SEND_ENABLED=true requires WHATSAPP_META_ACCESS_TOKEN');
  }
  if (!input.whatsappMetaPhoneNumberId?.trim()) {
    issues.push('WHATSAPP_LIVE_SEND_ENABLED=true requires WHATSAPP_META_PHONE_NUMBER_ID');
  }
  return issues;
}

export function productionPolicyIssues(input: ProductionPolicyInput): string[] {
  const issues: string[] = [];

  if (input.nodeEnv === 'production') {
    if (isWeakJwtSecret(input.jwtSecret)) {
      issues.push('JWT_SECRET must be a unique random value (32+ characters, not a placeholder)');
    }

    try {
      normalizeCorsOrigins(input.corsOrigins, { requireHttps: true });
    } catch (error) {
      issues.push(`CORS_ORIGINS: ${error instanceof Error ? error.message : 'invalid origin list'}`);
    }
  }

  issues.push(...liveSendConfigurationIssues(input));
  return issues;
}
