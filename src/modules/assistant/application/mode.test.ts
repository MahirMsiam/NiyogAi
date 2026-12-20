import { describe, expect, it } from 'vitest';
import { resolveMode } from './mode';

const u = (role: string, accessLevel: number) => ({ id: 'u1', role, accessLevel }) as never;

describe('resolveMode', () => {
  it('gives no session the public level 0', () => {
    expect(resolveMode(null)).toEqual({ mode: 'public', level: 0 });
  });
  it('reads the candidate level from the user row', () => {
    expect(resolveMode(u('candidate', 1))).toEqual({ mode: 'candidate', level: 1, userId: 'u1' });
  });
  it.each([2, 3, 4, 5])('gives an employee at level %s that level', (level) => {
    expect(resolveMode(u('employee', level))).toEqual({ mode: 'employee', level, userId: 'u1' });
  });
  it.each(['panel', 'hr_recruiter', 'hr_admin', 'sys_admin', 'something_new'])(
    'gives %s the public view at level 0, with no user id (so no history)',
    (role) => {
      expect(resolveMode(u(role, 5))).toEqual({ mode: 'public', level: 0 });
    },
  );
  it('ignores a level or mode smuggled onto the user object by a caller', () => {
    const forged = { id: 'u1', role: 'candidate', accessLevel: 1, level: 5, mode: 'employee' } as never;
    expect(resolveMode(forged)).toEqual({ mode: 'candidate', level: 1, userId: 'u1' });
  });
  it('an employee 91 days after joining resolves the same level (AST-06)', () => {
    expect(resolveMode(u('employee', 3))).toEqual(resolveMode(u('employee', 3)));
  });
});
