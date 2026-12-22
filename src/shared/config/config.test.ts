import { describe, expect, it } from 'vitest';
import { ConfigError, parseConfig } from './config';

const validEnv = {
  APP_ENV: 'dev',
  APP_URL: 'http://localhost:3000',
  DATABASE_URL: 'postgres://niyog_app:pw@localhost:5432/niyog',
  DATABASE_MIGRATOR_URL: 'postgres://niyog_migrator:pw@localhost:5432/niyog',
  BETTER_AUTH_SECRET: 'x'.repeat(32),
  DATA_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
  AI_DATA_CLASS: 'synthetic',
  SMTP_HOST: 'localhost',
  SMTP_PORT: '1025',
  MAIL_FROM: 'Niyog <no-reply@niyog.test>',
  AUDIT_ANCHOR_EMAIL: 'admin@niyog.test',
};

describe('parseConfig', () => {
  it('parses a complete dev env', () => {
    const c = parseConfig(validEnv);
    expect(c.ROLE).toBe('all');
    expect(c.SMTP_PORT).toBe(1025);
    expect(c.MAINTENANCE).toBe(false);
  });

  it('lets only dev and test change the auth rate limit', () => {
    expect(parseConfig(validEnv).AUTH_RATE_LIMIT_PER_MIN).toBe(20);
    expect(parseConfig({ ...validEnv, AUTH_RATE_LIMIT_PER_MIN: '1000' }).AUTH_RATE_LIMIT_PER_MIN).toBe(1000);
    expect(() => parseConfig({ ...validEnv, APP_ENV: 'demo', AUTH_RATE_LIMIT_PER_MIN: '1000' })).toThrow(
      /AUTH_RATE_LIMIT_PER_MIN/,
    );
  });

  it('requires TRUSTED_PROXY_HOPS and a non-dev database password outside dev and test', () => {
    expect(() => parseConfig({ ...validEnv, APP_ENV: 'staging' })).toThrow(/TRUSTED_PROXY_HOPS/);
    expect(() =>
      parseConfig({
        ...validEnv,
        APP_ENV: 'staging',
        TRUSTED_PROXY_HOPS: '1',
        HR_CONTACT_EMAIL: 'hr@example.test',
        DATABASE_URL: 'postgres://niyog_app:niyog_app_dev@db:5432/niyog',
      }),
    ).toThrow(/development password/);
    expect(
      parseConfig({
        ...validEnv,
        APP_ENV: 'staging',
        TRUSTED_PROXY_HOPS: '2',
        HR_CONTACT_EMAIL: 'hr@example.test',
      }).TRUSTED_PROXY_HOPS,
    ).toBe(2);
  });

  it('defaults the assistant caps and requires HR_CONTACT_EMAIL outside dev and test', () => {
    const c = parseConfig(validEnv);
    expect([
      c.ASSISTANT_CHAT_USER_DAILY,
      c.ASSISTANT_CHAT_PUBLIC_IP_DAILY,
      c.ASSISTANT_CHAT_PUBLIC_DAILY,
    ]).toEqual([20, 10, 30]);
    expect([c.ASSISTANT_CHAT_GLOBAL_DAILY, c.PRACTICE_USER_DAILY, c.PRACTICE_GLOBAL_DAILY]).toEqual([
      120, 2, 8,
    ]);
    expect(parseConfig({ ...validEnv, PRACTICE_USER_DAILY: '0' }).PRACTICE_USER_DAILY).toBe(0);
    const staging = { ...validEnv, APP_ENV: 'staging', TRUSTED_PROXY_HOPS: '1' };
    expect(() => parseConfig(staging)).toThrow(/HR_CONTACT_EMAIL/);
    expect(parseConfig({ ...staging, HR_CONTACT_EMAIL: 'hr@example.test' }).HR_CONTACT_EMAIL).toBe(
      'hr@example.test',
    );
  });

  it('lets the fairness limit only be raised, in steps of 5', () => {
    const limit = (v: string) =>
      parseConfig({ ...validEnv, FAIRNESS_RATIO_LIMIT_PCT: v }).FAIRNESS_RATIO_LIMIT_PCT;
    expect(parseConfig(validEnv).FAIRNESS_RATIO_LIMIT_PCT).toBe(80);
    expect([limit('80'), limit('95')]).toEqual([80, 95]);
    for (const v of ['75', '82', '100', '85.5', ''])
      expect(() => limit(v), v).toThrow(/FAIRNESS_RATIO_LIMIT_PCT/);
  });

  it('allows AI_FAKE only in dev and test', () => {
    expect(parseConfig({ ...validEnv, AI_FAKE: '1' }).AI_FAKE).toBe(true);
    expect(() => parseConfig({ ...validEnv, APP_ENV: 'demo', AI_FAKE: '1' })).toThrow(/AI_FAKE/);
  });

  it('allows the fake document verifier only in dev, test and demo and never with real data', () => {
    const fake = { ...validEnv, DOCUMENT_VERIFIER: 'fake' };
    expect(parseConfig(validEnv).DOCUMENT_VERIFIER).toBeUndefined();
    expect(parseConfig({ ...validEnv, DOCUMENT_VERIFIER: '' }).DOCUMENT_VERIFIER).toBeUndefined();
    expect(parseConfig(fake).DOCUMENT_VERIFIER).toBe('fake');
    expect(parseConfig({ ...fake, APP_ENV: 'test' }).DOCUMENT_VERIFIER).toBe('fake');
    const deployed = {
      TRUSTED_PROXY_HOPS: '1',
      HR_CONTACT_EMAIL: 'hr@example.test',
      DATABASE_URL: 'postgres://niyog_app:pw@db:5432/niyog',
    };
    expect(parseConfig({ ...fake, ...deployed, APP_ENV: 'demo' }).DOCUMENT_VERIFIER).toBe('fake');
    expect(() => parseConfig({ ...fake, ...deployed, APP_ENV: 'staging' })).toThrow(/DOCUMENT_VERIFIER/);
    expect(() => parseConfig({ ...fake, AI_DATA_CLASS: 'real' })).toThrow(/DOCUMENT_VERIFIER/);
    expect(() => parseConfig({ ...validEnv, DOCUMENT_VERIFIER: 'other' })).toThrow(/DOCUMENT_VERIFIER/);
  });

  it('rejects a short BETTER_AUTH_SECRET', () => {
    expect(() => parseConfig({ ...validEnv, BETTER_AUTH_SECRET: 'short' })).toThrow(ConfigError);
    expect(() => parseConfig({ ...validEnv, BETTER_AUTH_SECRET: 'short' })).toThrow(/BETTER_AUTH_SECRET/);
  });

  it('rejects a DATA_ENCRYPTION_KEY that is not 32 bytes', () => {
    expect(() =>
      parseConfig({ ...validEnv, DATA_ENCRYPTION_KEY: Buffer.alloc(16).toString('base64') }),
    ).toThrow(/DATA_ENCRYPTION_KEY/);
  });

  it('lists every invalid key at once', () => {
    const { DATABASE_URL: _d, MAIL_FROM: _m, ...rest } = validEnv;
    let message = '';
    try {
      parseConfig(rest);
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toContain('DATABASE_URL');
    expect(message).toContain('MAIL_FROM');
  });

  it('splits EMAIL_ALLOWLIST into trimmed addresses', () => {
    const c = parseConfig({ ...validEnv, EMAIL_ALLOWLIST: ' a@x.test, b@x.test ' });
    expect(c.EMAIL_ALLOWLIST).toEqual(['a@x.test', 'b@x.test']);
  });
});
