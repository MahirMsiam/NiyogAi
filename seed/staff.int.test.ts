import { eq, sql } from 'drizzle-orm';
import { TOTP } from 'otpauth';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMfa } from '@/modules/identity/application/mfa';
import { session, user } from '@/modules/identity/infrastructure/schema';
import { createAuditWriter } from '@/shared/audit';
import { fixedClock } from '@/shared/kernel';
import { startTestDb, type TestDb } from '../tests/helpers/db';
import { upsertStaff } from './staff';

let t: TestDb;
const clock = fixedClock('2026-11-27T10:00:00.000Z');
const key = Buffer.alloc(32, 7).toString('base64');
const deps = () => ({ db: t.db, clock, dataEncryptionKey: key, audit: createAuditWriter(clock) });
const roleOf = async (email: string) =>
  (await t.db.select({ r: user.role }).from(user).where(eq(user.email, email)))[0]?.r;

beforeAll(async () => {
  t = await startTestDb();
});
afterAll(async () => t?.stop());

describe('upsertStaff', () => {
  it('rejects an invalid email', async () => {
    await expect(
      upsertStaff(deps(), { email: 'nope', role: 'panel', accessLevel: 3 }, { resetMfa: false }),
    ).rejects.toThrow();
  });

  it('refuses to change an existing role without changeRole, and writes nothing', async () => {
    const s = { email: 'a@shapla.test', role: 'panel' as const, accessLevel: 3 };
    await upsertStaff(deps(), s, { resetMfa: false });
    await expect(
      upsertStaff(deps(), { ...s, role: 'hr_admin', accessLevel: 5 }, { resetMfa: false }),
    ).rejects.toMatchObject({ code: 'conflict' });
    expect(await roleOf(s.email)).toBe('panel');
  });

  it('a confirmed authenticator leaves the role unchanged even with changeRole', async () => {
    const s = { email: 'b@shapla.test', role: 'panel' as const, accessLevel: 3 };
    const { id, secret } = await upsertStaff(deps(), s, { resetMfa: false });
    const [live] = await t.db
      .insert(session)
      .values({ userId: id, token: 'tok-b', expiresAt: new Date('2027-01-01') })
      .returning({ id: session.id });
    const u = { id, sessionId: live!.id } as never;
    const ok = await createMfa(deps()).verify(
      u,
      new TOTP({ secret }).generate({ timestamp: clock.now().getTime() }),
    );
    expect(ok.ok).toBe(true);
    await expect(
      upsertStaff(deps(), { ...s, role: 'hr_admin', accessLevel: 5 }, { resetMfa: false, changeRole: true }),
    ).rejects.toMatchObject({ code: 'conflict' });
    expect(await roleOf(s.email)).toBe('panel');
  });

  it('a role change is audited without secrets and removes the sessions', async () => {
    const s = { email: 'c@shapla.test', role: 'panel' as const, accessLevel: 3 };
    const { id } = await upsertStaff(deps(), s, { resetMfa: false });
    await t.db.insert(session).values({ userId: id, token: 'tok-c', expiresAt: new Date('2027-01-01') });
    await upsertStaff(
      deps(),
      { ...s, role: 'hr_admin', accessLevel: 5 },
      { resetMfa: false, changeRole: true },
    );
    expect(await roleOf(s.email)).toBe('hr_admin');
    expect(await t.db.select().from(session).where(eq(session.userId, id))).toHaveLength(0);
    const rows = (
      await t.db.execute(
        sql`SELECT data FROM trust.audit_log WHERE action = 'staff.upserted' AND entity_id = ${id} ORDER BY seq DESC LIMIT 1`,
      )
    ).rows;
    expect(rows[0]!.data).toEqual({ oldRole: 'panel', newRole: 'hr_admin' });
  });
});
