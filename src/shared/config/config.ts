import { z } from 'zod';

export class ConfigError extends Error {
  constructor(readonly issues: string[]) {
    super(`Invalid environment configuration:\n${issues.map((i) => `  - ${i}`).join('\n')}`);
    this.name = 'ConfigError';
  }
}

const bool = z
  .enum(['0', '1', 'true', 'false'])
  .default('0')
  .transform((v) => v === '1' || v === 'true');

const optionalString = z
  .string()
  .optional()
  .transform((v) => (v === '' ? undefined : v));

const schema = z
  .object({
    APP_ENV: z.enum(['dev', 'test', 'staging', 'demo']),
    APP_URL: z.url(),
    ROLE: z.enum(['all', 'web', 'worker']).default('all'),
    DATABASE_URL: z.string().min(1),
    DATABASE_MIGRATOR_URL: z.string().min(1),
    BETTER_AUTH_SECRET: z.string().min(32, 'must be at least 32 characters'),
    DATA_ENCRYPTION_KEY: z
      .string()
      .refine((v) => Buffer.from(v, 'base64').length === 32, 'must be base64 of exactly 32 bytes'),
    AI_DATA_CLASS: z.enum(['synthetic', 'real']),
    /** The adapter that checks NID and certificates. Unset: nothing is verified and uploads wait as pending. */
    DOCUMENT_VERIFIER: z.preprocess((v) => (v === '' ? undefined : v), z.enum(['fake']).optional()),
    /** Canned AI replies for local and E2E runs; refused outside dev and test. */
    AI_FAKE: bool,
    /** Per-IP auth requests per minute; only dev and test may change the default of 20 (E2E signs in many times from one IP). */
    AUTH_RATE_LIMIT_PER_MIN: z.coerce.number().int().min(1).max(10_000).default(20),
    GROQ_API_KEY: optionalString,
    GEMINI_API_KEY: optionalString,
    OPENROUTER_API_KEY: optionalString,
    OLLAMA_BASE_URL: optionalString,
    SMTP_HOST: z.string().min(1),
    SMTP_PORT: z.coerce.number().int().positive(),
    SMTP_USER: optionalString,
    SMTP_PASS: optionalString,
    MAIL_FROM: z.string().min(3),
    EMAIL_ALLOWLIST: z
      .string()
      .optional()
      .transform((v) =>
        v
          ? v
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
          : undefined,
      ),
    SENTRY_DSN: optionalString,
    /** Reverse proxies in front of the app: the client IP is that many entries from the end of x-forwarded-for. */
    TRUSTED_PROXY_HOPS: z.coerce.number().int().min(1).max(5).optional(),
    /** Daily assistant and practice caps (Asia/Dhaka day); 0 refuses everything for that slot. */
    ASSISTANT_CHAT_USER_DAILY: z.coerce.number().int().min(0).default(20),
    ASSISTANT_CHAT_PUBLIC_IP_DAILY: z.coerce.number().int().min(0).default(10),
    ASSISTANT_CHAT_PUBLIC_DAILY: z.coerce.number().int().min(0).default(30),
    ASSISTANT_CHAT_GLOBAL_DAILY: z.coerce.number().int().min(0).default(120),
    PRACTICE_USER_DAILY: z.coerce.number().int().min(0).default(2),
    PRACTICE_GLOBAL_DAILY: z.coerce.number().int().min(0).default(8),
    /** Where the assistant sends people it cannot answer; dev and test fall back to a fake address. */
    HR_CONTACT_EMAIL: z
      .email()
      .optional()
      .or(z.literal('').transform(() => undefined)),
    MAINTENANCE: bool,
    MAINTENANCE_NOTICE: optionalString,
    AUDIT_ANCHOR_EMAIL: z.email(),
    /** Lowest rank (full-text plus word similarity) at which a knowledge chunk counts as an answer source. */
    ASSISTANT_MIN_SCORE: z.coerce.number().min(0).max(2).default(0.3),
    /** A group below this percentage of another group's pass rate is a fairness warning (ADR-008). Can only be raised. */
    FAIRNESS_RATIO_LIMIT_PCT: z.coerce.number().int().min(80).max(95).multipleOf(5).default(80),
    LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error']).default('info'),
  })
  .refine((c) => !c.AI_FAKE || c.APP_ENV === 'dev' || c.APP_ENV === 'test', {
    path: ['AI_FAKE'],
    message: 'is only allowed when APP_ENV is dev or test',
  })
  .refine(
    (c) =>
      c.DOCUMENT_VERIFIER !== 'fake' ||
      (['dev', 'test', 'demo'].includes(c.APP_ENV) && c.AI_DATA_CLASS !== 'real'),
    {
      path: ['DOCUMENT_VERIFIER'],
      message: 'fake is only allowed when APP_ENV is dev, test or demo and AI_DATA_CLASS is not real',
    },
  )
  .refine((c) => c.AUTH_RATE_LIMIT_PER_MIN === 20 || c.APP_ENV === 'dev' || c.APP_ENV === 'test', {
    path: ['AUTH_RATE_LIMIT_PER_MIN'],
    message: 'may only differ from 20 when APP_ENV is dev or test',
  })
  .refine((c) => c.TRUSTED_PROXY_HOPS !== undefined || c.APP_ENV === 'dev' || c.APP_ENV === 'test', {
    path: ['TRUSTED_PROXY_HOPS'],
    message: 'is required outside dev and test: the sign-in rate limit keys on the client IP',
  })
  .refine((c) => c.HR_CONTACT_EMAIL !== undefined || c.APP_ENV === 'dev' || c.APP_ENV === 'test', {
    path: ['HR_CONTACT_EMAIL'],
    message: 'is required outside dev and test: the assistant shows it when it cannot answer',
  })
  // The repo's sample passwords must never reach a deployed database.
  .refine(
    (c) =>
      c.APP_ENV === 'dev' ||
      c.APP_ENV === 'test' ||
      !/_dev@/.test(`${c.DATABASE_URL} ${c.DATABASE_MIGRATOR_URL}`),
    {
      path: ['DATABASE_URL'],
      message: 'uses a development password; only allowed when APP_ENV is dev or test',
    },
  );

export type Config = Readonly<z.infer<typeof schema>>;

/** Pure: parses an env-like record, throwing ConfigError that names every invalid key. */
export function parseConfig(env: Record<string, string | undefined>): Config {
  const result = schema.safeParse(env);
  if (!result.success) {
    throw new ConfigError(result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  }
  return Object.freeze(result.data);
}

let cached: Config | undefined;

/** Lazily parsed process config; the only sanctioned reader of process.env. */
export function config(): Config {
  cached ??= parseConfig(process.env);
  return cached;
}
