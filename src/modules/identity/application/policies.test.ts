import { describe, expect, it } from 'vitest';
import type { SessionUser } from './session';
import { normaliseEmail, requireRole, requireStaff, requireUser } from './policies';

const user = (over: Partial<SessionUser> = {}): SessionUser => ({
  id: '00000000-0000-4000-8000-000000000001',
  sessionId: '00000000-0000-4000-8000-0000000000aa',
  email: 'x@shapla.test',
  role: 'candidate',
  accessLevel: 1,
  locale: 'bn',
  mfaEnrolled: false,
  mfaVerified: false,
  ...over,
});

describe('policies', () => {
  it('requireUser refuses a missing session as unauthenticated', () => {
    const r = requireUser(null);
    expect(r.ok || r.error.code).toBe('unauthenticated');
  });
  it('candidate is forbidden from staff', () => {
    const r = requireStaff(user());
    expect(r.ok || r.error.code).toBe('forbidden');
  });
  it('staff without a verified second factor gets mfa_required', () => {
    const r = requireStaff(user({ role: 'hr_admin', mfaEnrolled: true, mfaVerified: false }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.details).toEqual({ reason: 'mfa_required' });
  });
  it('hr_admin with a verified second factor passes requireStaff', () => {
    expect(requireStaff(user({ role: 'hr_admin', mfaEnrolled: true, mfaVerified: true })).ok).toBe(true);
  });
  it('requireRole checks membership', () => {
    expect(requireRole(user({ role: 'panel' }), ['hr_admin', 'hr_recruiter']).ok).toBe(false);
    expect(requireRole(user({ role: 'hr_recruiter' }), ['hr_admin', 'hr_recruiter']).ok).toBe(true);
  });
  it('normaliseEmail trims and lowercases', () =>
    expect(normaliseEmail(' Rahim@Gmail.com ')).toBe('rahim@gmail.com'));
});
