import { DomainError, err, ok, type Result } from '@/shared/kernel';
import { isStaff, type Role } from '../domain/roles';
import type { SessionUser } from './session';

export const normaliseEmail = (e: string): string => e.trim().toLowerCase();

export function requireUser(u: SessionUser | null): Result<SessionUser> {
  return u ? ok(u) : err(new DomainError('unauthenticated', 'Sign in required'));
}

export function requireRole(u: SessionUser, roles: readonly Role[]): Result<SessionUser> {
  return roles.includes(u.role) ? ok(u) : err(new DomainError('forbidden', 'Not allowed for this role'));
}

/** Staff role and a second factor verified in this session (ADR-010). */
export function requireStaff(u: SessionUser): Result<SessionUser> {
  if (!isStaff(u.role)) return err(new DomainError('forbidden', 'Staff only'));
  if (!u.mfaVerified)
    return err(new DomainError('forbidden', 'Second factor required', { reason: 'mfa_required' }));
  return ok(u);
}
