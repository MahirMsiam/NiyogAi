import { bigint, boolean, integer, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { identity } from '@/shared/db/schemas';

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

// Better Auth core models (field names are Better Auth's; columns are snake_case).
export const user = identity.table('user', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull().default(''),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
  role: text('role').notNull().default('candidate'),
  accessLevel: integer('access_level').notNull().default(1),
  locale: text('locale').notNull().default('bn'),
});

export const session = identity.table('session', {
  id: uuid('id').primaryKey().defaultRandom(),
  expiresAt: ts('expires_at').notNull(),
  token: text('token').notNull().unique(),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  userId: uuid('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  lastSeenAt: ts('last_seen_at'),
  mfaVerifiedAt: ts('mfa_verified_at'),
  mfaFailures: integer('mfa_failures').notNull().default(0),
});

export const account = identity.table('account', {
  id: uuid('id').primaryKey().defaultRandom(),
  accountId: text('account_id').notNull(),
  providerId: text('provider_id').notNull(),
  userId: uuid('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  accessToken: text('access_token'),
  refreshToken: text('refresh_token'),
  idToken: text('id_token'),
  accessTokenExpiresAt: ts('access_token_expires_at'),
  refreshTokenExpiresAt: ts('refresh_token_expires_at'),
  scope: text('scope'),
  password: text('password'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

export const verification = identity.table('verification', {
  id: uuid('id').primaryKey().defaultRandom(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: ts('expires_at').notNull(),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

// Ours.
export const otpSends = identity.table('otp_sends', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').notNull(),
  sentAt: ts('sent_at').notNull(),
});

export const staffMfa = identity.table('staff_mfa', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => user.id, { onDelete: 'cascade' }),
  secretEnc: text('secret_enc').notNull(),
  confirmed: boolean('confirmed').notNull().default(false),
  lastUsedStep: bigint('last_used_step', { mode: 'number' }),
  enrolledAt: ts('enrolled_at').notNull(),
});
