import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createIdentity, type Identity } from '@/modules/identity';
import { createAuditWriter } from '@/shared/audit';
import { createJobsRuntime, makeEvent, type JobsRuntime } from '@/shared/jobs';
import { SYSTEM, type Clock } from '@/shared/kernel';
import { startTestDb, type TestDb } from '../../../../tests/helpers/db';
import { resolveMode } from './mode';

let t: TestDb;
let identity: Identity;
let rt: JobsRuntime;
const sent: { to: string; code: string }[] = [];
const clock: Clock = { now: () => new Date() };

beforeAll(async () => {
  t = await startTestDb();
  identity = createIdentity({
    db: t.db,
    clock,
    secret: 'x'.repeat(40),
    baseURL: 'http://localhost:3000',
    dataEncryptionKey: Buffer.alloc(32, 3).toString('base64'),
    audit: createAuditWriter(clock),
    sendOtp: async (to, code) => {
      sent.push({ to, code });
    },
  });
  rt = createJobsRuntime({ db: t.db, connectionString: t.appUrl });
  identity.register(rt, createAuditWriter(clock));
  await rt.start({ worker: false });
}, 180_000);
afterAll(async () => {
  await rt?.stop();
  await t?.stop();
});

async function signIn(email: string): Promise<Headers> {
  await identity.auth.api.sendVerificationOTP({ body: { email, type: 'sign-in' } });
  const res = await identity.auth.api.signInEmailOTP({
    body: { email, otp: sent.at(-1)!.code },
    asResponse: true,
  });
  return new Headers({
    cookie: res.headers
      .getSetCookie()
      .map((c) => c.split(';')[0])
      .join('; '),
  });
}

describe('mode and level resolution against the real session lookup (A6)', () => {
  it('a new candidate resolves to candidate level 1; the next resolve after the employee event shows the new level', async () => {
    const h = await signIn('new.hire@candidate.test');
    const before = await identity.getSessionUser(h);
    expect(resolveMode(before)).toMatchObject({ mode: 'candidate', level: 1 });

    // The handler runs after the acceptance commits: until it is delivered the level has not moved.
    const event = makeEvent(
      'EmployeeCreated',
      SYSTEM,
      { employeeId: crypto.randomUUID(), userId: before!.id, accessLevel: 3 },
      clock,
    );
    expect(resolveMode(await identity.getSessionUser(h))).toMatchObject({ mode: 'candidate', level: 1 });
    await rt.deliver('identity.employee_created', event);
    expect(resolveMode(await identity.getSessionUser(h))).toEqual({
      mode: 'employee',
      level: 3,
      userId: before!.id,
    });
  });

  it('a staff user resolves to the public view even with a session', async () => {
    const h = await signIn('hr@shapla.test');
    const c = new Client({ connectionString: t.migratorUrl });
    await c.connect();
    await c.query(`UPDATE identity."user" SET role = 'hr_admin' WHERE email = 'hr@shapla.test'`);
    await c.end();
    expect(resolveMode(await identity.getSessionUser(h))).toEqual({ mode: 'public', level: 0 });
  });
});
