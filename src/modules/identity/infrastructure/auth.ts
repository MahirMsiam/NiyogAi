import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { emailOTP } from 'better-auth/plugins';
import { and, count, eq, gt } from 'drizzle-orm';
import type { Db } from '@/shared/db/client';
import type { Clock } from '@/shared/kernel';
import { normaliseEmail } from '../application/policies';
import { account, otpSends, session, user, verification } from './schema';

export type AuthDeps = {
  db: Db;
  clock: Clock;
  secret: string;
  baseURL: string;
  sendOtp: (to: string, code: string) => Promise<void>;
  /** Better Auth's per-IP cap on OTP requests per minute (production mode); defaults to its own 3. */
  otpRequestsPerMin?: number;
};

const OTP_PATHS = new Set(['/email-otp/send-verification-otp', '/sign-in/email-otp']);
const SENDS_PER_HOUR = 5;

export function createAuth(deps: AuthDeps) {
  return betterAuth({
    secret: deps.secret,
    baseURL: deps.baseURL,
    basePath: '/api/auth',
    database: drizzleAdapter(deps.db, { provider: 'pg', schema: { user, session, account, verification } }),
    advanced: { database: { generateId: 'uuid' }, cookiePrefix: 'niyog' },
    emailAndPassword: { enabled: false },
    session: {
      expiresIn: 7 * 24 * 3600,
      updateAge: 300,
      additionalFields: {
        lastSeenAt: { type: 'date', required: false, input: false },
        mfaVerifiedAt: { type: 'date', required: false, input: false },
        mfaFailures: { type: 'number', required: false, input: false, defaultValue: 0 },
      },
    },
    user: {
      additionalFields: {
        role: { type: 'string', required: false, input: false, defaultValue: 'candidate' },
        accessLevel: { type: 'number', required: false, input: false, defaultValue: 1 },
        locale: { type: 'string', required: false, input: false, defaultValue: 'bn' },
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (!OTP_PATHS.has(ctx.path) || typeof ctx.body?.email !== 'string') return;
        const email = normaliseEmail(ctx.body.email);
        if (ctx.path === '/email-otp/send-verification-otp') {
          const since = new Date(deps.clock.now().getTime() - 3600_000);
          const [row] = await deps.db
            .select({ n: count() })
            .from(otpSends)
            .where(and(eq(otpSends.email, email), gt(otpSends.sentAt, since)));
          if ((row?.n ?? 0) >= SENDS_PER_HOUR) {
            throw new APIError('TOO_MANY_REQUESTS', {
              message: 'Too many codes requested. Try again later.',
            });
          }
        }
        return { context: { body: { ...ctx.body, email } } };
      }),
    },
    plugins: [
      emailOTP({
        otpLength: 6,
        expiresIn: 600,
        allowedAttempts: 5,
        storeOTP: 'hashed',
        rateLimit: { window: 60, max: deps.otpRequestsPerMin ?? 3 },
        async sendVerificationOTP({ email, otp }) {
          await deps.db.insert(otpSends).values({ email, sentAt: deps.clock.now() });
          await deps.sendOtp(email, otp);
        },
      }),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;
