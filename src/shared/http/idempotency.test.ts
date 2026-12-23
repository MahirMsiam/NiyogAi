import { expect, it } from 'vitest';
import { scopedKey } from './idempotency';

const request = new Request('http://localhost/api/v1/x', {
  method: 'POST',
  headers: { 'idempotency-key': 'k' },
});
const key = (role: string, mfaVerified = false) => scopedKey(request, { role, mfaVerified });

it('a stored staff answer belongs to the role and second factor that earned it (P2-09)', () => {
  const keys = [key('hr_admin', true), key('hr_admin'), key('hr_recruiter', true), key('candidate')];
  expect(new Set(keys).size).toBe(4);
});

it('accepting an offer makes a candidate an employee, and a retry still replays', () => {
  expect(key('employee')).toBe(key('candidate'));
});
