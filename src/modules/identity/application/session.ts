import type { AccessLevel, Locale } from '@/shared/kernel';
import type { Role } from '../domain/roles';

export type SessionUser = {
  id: string;
  sessionId: string;
  email: string;
  role: Role;
  accessLevel: AccessLevel;
  locale: Locale;
  /** Staff only: a confirmed TOTP authenticator exists. */
  mfaEnrolled: boolean;
  /** Staff only: TOTP was verified in *this* session. */
  mfaVerified: boolean;
};

export const STAFF_ABSOLUTE_MS = 8 * 3600_000;
export const STAFF_IDLE_MS = 30 * 60_000;
