import { describe, expect, it } from 'vitest';
import type { SessionUser } from '@/modules/identity';
import { createOversight } from '@/modules/pipeline';
import { createAnalytics, createFairness, createGroups } from '@/modules/trust';

const ID = '00000000-0000-4000-8000-0000000000a9';
const user = (role: string, mfaVerified = true) =>
  ({ id: ID, role, mfaVerified, accessLevel: 1 }) as unknown as SessionUser;

// Any storage touch throws: a denied call must be refused first, and an allowed one proves it got that far.
const noDb = new Proxy(
  {},
  {
    get: () => {
      throw new Error('database touched');
    },
  },
) as never;

const analytics = createAnalytics({ db: noDb, jobs: noDb });
const fairness = createFairness({ db: noDb, jobs: noDb, pauses: noDb, limitPct: 80 });
const oversight = createOversight({ db: noDb, jobs: noDb });
const groups = createGroups({ db: noDb, audit: noDb });

const HR = ['hr_recruiter', 'hr_admin'];
const ADMIN = ['hr_admin'];
type Call = (u: SessionUser) => Promise<{ ok: boolean; error?: { code: string } }>;
const calls: [string, string[], Call][] = [
  ['analytics.jobsWithApplications', HR, (u) => analytics.jobsWithApplications(u)],
  ['analytics.forJob', HR, (u) => analytics.forJob(u, ID)],
  ['fairness.forJob', ADMIN, (u) => fairness.forJob(u, ID)],
  ['oversight.stats', HR, (u) => oversight.stats(u, ID)],
  ['oversight.overrides', ADMIN, (u) => oversight.overrides(u, {})],
  ['groups.list', ADMIN, (u) => groups.list(u)],
  ['groups.set', ADMIN, (u) => groups.set(u, { kind: 'district', district: 'Dhaka', division: 'Dhaka' })],
];
const ROLES = ['candidate', 'employee', 'panel', 'hr_recruiter', 'hr_admin', 'sys_admin'];

describe('analytics, fairness, oversight and group services: who may call', () => {
  it('covers every function', () => {
    const all = Object.entries({ analytics, oversight, groups }).flatMap(([name, service]) =>
      Object.keys(service).map((fn) => `${name}.${fn}`),
    );
    expect(calls.map(([name]) => name).sort()).toEqual([...all, 'fairness.forJob'].sort());
  });

  it.each(calls)('%s: roles', async (_name, allowed, call) => {
    for (const role of ROLES) {
      if (allowed.includes(role)) await expect(call(user(role))).rejects.toThrow('database touched');
      else expect(await call(user(role))).toMatchObject({ ok: false, error: { code: 'forbidden' } });
    }
  });

  it.each(calls)('%s: no second factor', async (_name, _allowed, call) => {
    for (const role of ROLES)
      expect(await call(user(role, false))).toMatchObject({ ok: false, error: { code: 'forbidden' } });
  });
});
