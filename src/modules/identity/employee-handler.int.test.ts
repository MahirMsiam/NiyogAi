import { eq, sql } from 'drizzle-orm';
import { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createAuditWriter } from '@/shared/audit';
import { createJobsRuntime, makeEvent, type JobsRuntime } from '@/shared/jobs';
import { SYSTEM, type Clock } from '@/shared/kernel';
import { startTestDb, type TestDb } from '../../../tests/helpers/db';
import { registerEmployeeHandler } from './application/employee-handler';
import { user } from './infrastructure/schema';

let t: TestDb;
let rt: JobsRuntime;
const clock: Clock = { now: () => new Date('2026-12-20T12:00:00.000Z') };
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

beforeAll(async () => {
  t = await startTestDb();
  rt = createJobsRuntime({ db: t.db, connectionString: t.appUrl });
  registerEmployeeHandler(rt, { audit: createAuditWriter(clock) });
  await rt.start({ worker: false });
}, 180_000);
afterAll(async () => {
  await rt?.stop();
  await t?.stop();
});
beforeEach(async () => {
  const c = new Client({ connectionString: t.migratorUrl });
  await c.connect();
  await c.query('TRUNCATE identity.user CASCADE');
  await c.end();
});

const addUser = async (n: number, role: string, accessLevel = 1) => {
  await t.db.insert(user).values({ id: U(n), email: `u${n}@shapla.test`, role, accessLevel });
  return U(n);
};
const stored = async (id: string) => (await t.db.select().from(user).where(eq(user.id, id)))[0]!;
const grant = (userId: string, accessLevel: number) =>
  makeEvent('EmployeeCreated', SYSTEM, { employeeId: U(500), userId, accessLevel }, clock);
const audits = async () =>
  (
    await t.db.execute(
      sql`SELECT data FROM trust.audit_log WHERE action = ${'identity.employee_access_granted'}`,
    )
  ).rows;

describe('identity.employee_created', () => {
  it('turns a candidate into an employee at the payload access level, once', async () => {
    const id = await addUser(1, 'candidate');
    const before = (await audits()).length;
    await rt.deliver('identity.employee_created', grant(id, 3));
    expect(await stored(id)).toMatchObject({ role: 'employee', accessLevel: 3 });
    expect((await audits()).length).toBe(before + 1);
    await rt.deliver('identity.employee_created', grant(id, 3)); // a new event id, same effect
    expect(await stored(id)).toMatchObject({ role: 'employee', accessLevel: 3 });
    expect((await audits()).length).toBe(before + 1);
  });

  it('writes ids only to the audit log', async () => {
    const id = await addUser(1, 'candidate');
    await rt.deliver('identity.employee_created', grant(id, 4));
    const last = (await audits()).at(-1)!.data as Record<string, unknown>;
    expect(Object.keys(last).sort()).toEqual(['accessLevel', 'employeeId', 'userId']);
  });

  it.each(['panel', 'hr_recruiter', 'hr_admin', 'sys_admin'])('never changes a %s user', async (role) => {
    const id = await addUser(2, role, 2);
    const before = (await audits()).length;
    await rt.deliver('identity.employee_created', grant(id, 5));
    expect(await stored(id)).toMatchObject({ role, accessLevel: 2 });
    expect((await audits()).length).toBe(before);
  });

  it('leaves an existing employee unchanged, at any level', async () => {
    const hi = await addUser(3, 'employee', 4);
    const lo = await addUser(4, 'employee', 2);
    const before = (await audits()).length;
    await rt.deliver('identity.employee_created', grant(hi, 3));
    await rt.deliver('identity.employee_created', grant(lo, 3));
    expect(await stored(hi)).toMatchObject({ role: 'employee', accessLevel: 4 });
    expect(await stored(lo)).toMatchObject({ role: 'employee', accessLevel: 2 });
    expect((await audits()).length).toBe(before);
  });

  it('ignores an unknown user', async () => {
    await rt.deliver('identity.employee_created', grant(U(999), 3));
    expect(await t.db.select().from(user)).toHaveLength(0);
  });

  it.each([1, 6, 2.5])('throws on access level %s and changes nothing', async (level) => {
    const id = await addUser(5, 'candidate');
    await expect(rt.deliver('identity.employee_created', grant(id, level))).rejects.toThrow();
    expect(await stored(id)).toMatchObject({ role: 'candidate', accessLevel: 1 });
  });

  it('throws on a malformed payload', async () => {
    const bad = makeEvent('EmployeeCreated', SYSTEM, { userId: 'x' }, clock);
    await expect(rt.deliver('identity.employee_created', bad)).rejects.toThrow();
  });

  it('runs the same event id once', async () => {
    const id = await addUser(6, 'candidate');
    const ev = grant(id, 3);
    await rt.deliver('identity.employee_created', ev);
    await t.db.update(user).set({ role: 'candidate', accessLevel: 1 }).where(eq(user.id, id));
    await rt.deliver('identity.employee_created', ev);
    expect(await stored(id)).toMatchObject({ role: 'candidate', accessLevel: 1 });
  });
});
