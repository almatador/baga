import { describe, expect, it } from 'vitest';
import { metricsAccessDecision } from '../src/core/metrics.js';

describe('metrics access policy', () => {
  it('hides /metrics in production when no token is configured', () => {
    expect(metricsAccessDecision({ nodeEnv: 'production' })).toBe('hidden');
  });

  it('keeps local development metrics readable without a token', () => {
    expect(metricsAccessDecision({ nodeEnv: 'development' })).toBe('allow');
    expect(metricsAccessDecision({ nodeEnv: 'test' })).toBe('allow');
  });

  it('requires an exact bearer token when configured in any environment', () => {
    expect(
      metricsAccessDecision({
        nodeEnv: 'production',
        configuredToken: 'metrics-secret-token',
        authorizationHeader: 'Bearer metrics-secret-token',
      }),
    ).toBe('allow');
    expect(
      metricsAccessDecision({
        nodeEnv: 'production',
        configuredToken: 'metrics-secret-token',
        authorizationHeader: 'Bearer wrong-token',
      }),
    ).toBe('unauthorized');
    expect(
      metricsAccessDecision({
        nodeEnv: 'production',
        configuredToken: 'metrics-secret-token',
      }),
    ).toBe('unauthorized');
    expect(
      metricsAccessDecision({
        nodeEnv: 'development',
        configuredToken: 'metrics-secret-token',
        authorizationHeader: 'metrics-secret-token',
      }),
    ).toBe('unauthorized');
  });
});
