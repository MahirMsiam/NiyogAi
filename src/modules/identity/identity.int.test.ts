import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import { Client } from 'pg';
import { TOTP } from 'otpauth';
import { type Clock, type DomainError } from '@/shared/kernel';
import { createAuditWriter } from '@/shared/audit';
import { withTx, type Db, type Tx } from '@/shared/db/client';
import { audited } from '../../../tests/helpers/audit';
import { startTestDb, type TestDb } from '../../../tests/helpers/db';
import { createMfa } from './application/mfa';
import { createIdentity, type Identity } from './index';

let t: TestDb;
let identity: Identity;
const sentCodes: { to: string; code: string }[] = [];
// Better Auth stamps sessions with real time, so the test clock starts at real time and moves forward.
let start = new Date();
let now = start;
const clock: Clock = { now: () => new Date(now.getTime()) };
const KEY = Buffer.alloc(32, 3).toString('base64');

beforeAll(async () => {
  t = await startTestDb();
  identity = createIdentity({
    db: t.db,
    clock,
    secret: 'x'.repeat(40),
    baseURL: 'http://localhost:3000',
    dataEncryptionKey: KEY,
    audit: createAuditWriter(clock),
    sendOtp: async (to, code) => {
      sentCodes.push({ to, code });
    },
  });
});
afterAll(async () => t?.stop());
beforeEach(async () => {
  sentCodes.length = 0;
  start = new Date();
  now = start;
  const c = new Client({ connectionString: t.migratorUrl });
  await c.connect();
  await c.query('TRUNCATE identity.user, identity.otp_sends, identity.verification CASCADE');
  await c.end();
});

async function signIn(email: string): Promise<Headers> {
  await identity.auth.api.sendVerificationOTP({ body: { email, type: 'sign-in' } });
  const code = sentCodes.at(-1)!.code;
  const res = await identity.auth.api.signInEmailOTP({ body: { email, otp: code }, asResponse: true });
  expect(res.status).toBe(200);
  const cookie = res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ');
  return new Headers({ cookie });
}

describe('identity', () => {
  it('OTP sign-in creates a candidate with access level 1 (INT-IAM-01)', async () => {
    const h = await signIn('rahim@candidate.test');
    const u = await identity.getSessionUser(h);
    expect(u).toMatchObject({
      email: 'rahim@candidate.test',
      role: 'candidate',
      accessLevel: 1,
      locale: 'bn',
    });
    expect(u!.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('a user cannot choose their own role at sign-up', async () => {
    await identity.auth.api.sendVerificationOTP({
      body: { email: 'sneaky@candidate.test', type: 'sign-in' },
    });
    const code = sentCodes.at(-1)!.code;
    await identity.auth.api
      .signInEmailOTP({ body: { email: 'sneaky@candidate.test', otp: code, role: 'hr_admin' } as never })
      .catch(() => undefined);
    const rows = await t.db.execute(
      sql`SELECT role FROM identity.user WHERE email = 'sneaky@candidate.test'`,
    );
    if (rows.rows[0]) expect(rows.rows[0].role).toBe('candidate');
  });

  it('sixth OTP request within an hour is rate limited (INT-IAM-02)', async () => {
    for (let i = 0; i < 5; i++)
      await identity.auth.api.sendVerificationOTP({ body: { email: 'r@candidate.test', type: 'sign-in' } });
    await expect(
      identity.auth.api.sendVerificationOTP({ body: { email: 'r@candidate.test', type: 'sign-in' } }),
    ).rejects.toMatchObject({ statusCode: 429 });
    now = new Date(now.getTime() + 61 * 60_000);
    await identity.auth.api.sendVerificationOTP({ body: { email: 'r@candidate.test', type: 'sign-in' } });
    expect(sentCodes).toHaveLength(6);
  });

  it('wrong code 5 times invalidates the code', async () => {
    await identity.auth.api.sendVerificationOTP({ body: { email: 'w@candidate.test', type: 'sign-in' } });
    const good = sentCodes.at(-1)!.code;
    const bad = good === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) {
      await identity.auth.api
        .signInEmailOTP({ body: { email: 'w@candidate.test', otp: bad } })
        .catch(() => undefined);
    }
    await expect(
      identity.auth.api.signInEmailOTP({ body: { email: 'w@candidate.test', otp: good } }),
    ).rejects.toBeTruthy();
  });

  it('same email with different case and spaces signs into the same user', async () => {
    const a = await identity.getSessionUser(await signIn('rahim@gmail.test'));
    const b = await identity.getSessionUser(await signIn(' Rahim@Gmail.TEST '));
    expect(b!.id).toBe(a!.id);
    expect(sentCodes.at(-1)!.to).toBe('rahim@gmail.test');
  });

  it('unknown and known emails get identical OTP-send responses', async () => {
    await signIn('known@candidate.test');
    const known = await identity.auth.api.sendVerificationOTP({
      body: { email: 'known@candidate.test', type: 'sign-in' },
    });
    const unknown = await identity.auth.api.sendVerificationOTP({
      body: { email: 'nobody@candidate.test', type: 'sign-in' },
    });
    expect(unknown).toEqual(known);
  });

  it('stores OTPs hashed, never in plain text', async () => {
    await identity.auth.api.sendVerificationOTP({ body: { email: 'h@candidate.test', type: 'sign-in' } });
    const code = sentCodes.at(-1)!.code;
    const rows = await t.db.execute(sql`SELECT value FROM identity.verification`);
    for (const r of rows.rows) expect(String(r.value)).not.toContain(code);
  });

  it('lists the emails of the users holding the given roles, in email order', async () => {
    await t.db.execute(sql`INSERT INTO identity."user" (name, email, role, locale) VALUES
      ('', 'b.admin@staff.test', 'hr_admin', 'en'), ('', 'a.admin@staff.test', 'hr_admin', 'bn'),
      ('', 'rec@staff.test', 'hr_recruiter', 'en'), ('', 'cand@staff.test', 'candidate', 'en')`);
    expect(await identity.emailsWithRole(['hr_admin'])).toEqual([
      { email: 'a.admin@staff.test', locale: 'bn' },
      { email: 'b.admin@staff.test', locale: 'en' },
    ]);
    expect((await identity.emailsWithRole(['hr_admin', 'hr_recruiter'])).map((r) => r.email)).toEqual([
      'a.admin@staff.test',
      'b.admin@staff.test',
      'rec@staff.test',
    ]);
    expect(await identity.emailsWithRole([])).toEqual([]);
  });

  describe('staff', () => {
    async function staffSession(role: 'hr_admin' | 'panel') {
      const h = await signIn(`${role}@shapla.test`);
      await t.db.execute(
        sql`UPDATE identity.user SET role = ${role}, access_level = 4 WHERE email = ${`${role}@shapla.test`}`,
      );
      return h;
    }

    it('staff session idle for 31 minutes is rejected (INT-IAM-03)', async () => {
      const h = await staffSession('hr_admin');
      expect(await identity.getSessionUser(h)).not.toBeNull();
      now = new Date(now.getTime() + 31 * 60_000);
      expect(await identity.getSessionUser(h)).toBeNull();
    });

    it('staff session older than 8 hours is rejected even when active', async () => {
      const h = await staffSession('hr_admin');
      for (let m = 20; m <= 8 * 60 + 20; m += 20) {
        now = new Date(start.getTime() + m * 60_000);
        await identity.touchSession(h);
      }
      expect(await identity.getSessionUser(h)).toBeNull();
    });

    it('candidate session idle for a day is still valid', async () => {
      const h = await signIn('c@candidate.test');
      now = new Date(now.getTime() + 24 * 3600_000);
      expect(await identity.getSessionUser(h)).not.toBeNull();
    });

    it('enrol + confirm TOTP marks this session verified', async () => {
      const h = await staffSession('hr_admin');
      const u0 = (await identity.getSessionUser(h))!;
      expect(u0.mfaVerified).toBe(false);
      const { secret } = await identity.mfa.enrol(u0.id);
      const code = new TOTP({ secret, digits: 6, period: 30 }).generate({ timestamp: now.getTime() });
      const r = await identity.mfa.verify(u0, code);
      expect(r.ok).toBe(true);
      const u1 = (await identity.getSessionUser(h))!;
      expect(u1).toMatchObject({ mfaEnrolled: true, mfaVerified: true });
    });

    it('audits setting up an authenticator on the website once, without the secret (TRU-01)', async () => {
      const u = (await identity.getSessionUser(await staffSession('hr_admin')))!;
      const { secret } = await identity.mfa.enrol(u.id, u.email, { fromWeb: true });
      await identity.mfa.verify(u, '000000'); // a wrong code confirms nothing
      expect(await audited(t.db, 'staff.mfa_confirmed', u.id)).toEqual([]);
      for (let i = 0; i < 2; i++) {
        const code = new TOTP({ secret }).generate({ timestamp: now.getTime() });
        expect((await identity.mfa.verify(u, code)).ok).toBe(true);
        now = new Date(now.getTime() + 60_000); // the second is an ordinary sign-in check
      }
      for (const action of ['staff.mfa_enrolled', 'staff.mfa_confirmed'])
        expect(await audited(t.db, action, u.id)).toEqual([{ actor: 'human', by: u.id, data: {} }]);
    });

    it('a new session must verify TOTP again', async () => {
      const h1 = await staffSession('hr_admin');
      const u = (await identity.getSessionUser(h1))!;
      const { secret } = await identity.mfa.enrol(u.id);
      await identity.mfa.verify(u, new TOTP({ secret }).generate({ timestamp: now.getTime() }));
      const h2 = await signIn('hr_admin@shapla.test');
      expect((await identity.getSessionUser(h2))!).toMatchObject({ mfaEnrolled: true, mfaVerified: false });
    });

    it('the same TOTP code cannot be used twice', async () => {
      const h1 = await staffSession('hr_admin');
      const u = (await identity.getSessionUser(h1))!;
      const { secret } = await identity.mfa.enrol(u.id);
      const code = new TOTP({ secret }).generate({ timestamp: now.getTime() });
      expect((await identity.mfa.verify(u, code)).ok).toBe(true);
      const h2 = await signIn('hr_admin@shapla.test');
      const u2 = (await identity.getSessionUser(h2))!;
      expect((await identity.mfa.verify(u2, code)).ok).toBe(false);
    });

    /** Runs `during` while its transaction holds the authenticator row, and commits once `calls` wait for it. */
    async function whileLocked<T>(
      userId: string,
      calls: () => Promise<T>[],
      during?: (tx: Tx) => Promise<unknown>,
    ) {
      let waiting: Promise<T>[] = [];
      await withTx(t.db, async (tx) => {
        await tx.execute(sql`SELECT 1 FROM identity.staff_mfa WHERE user_id = ${userId} FOR UPDATE`);
        await during?.(tx);
        waiting = calls();
        await vi.waitFor(
          async () => {
            const { rows } = await t.db.execute(
              sql`SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`,
            );
            expect(rows).toHaveLength(waiting.length);
          },
          { timeout: 4000 },
        );
      });
      return Promise.all(waiting);
    }

    it('the same TOTP code sent twice at once is accepted once', async () => {
      const u = (await identity.getSessionUser(await staffSession('hr_admin')))!;
      const { secret } = await identity.mfa.enrol(u.id);
      const h2 = await signIn('hr_admin@shapla.test');
      const u2 = (await identity.getSessionUser(h2))!;
      const code = new TOTP({ secret }).generate({ timestamp: now.getTime() });
      const results = await whileLocked(u.id, () => [
        identity.mfa.verify(u, code),
        identity.mfa.verify(u2, code),
      ]);
      expect(results.map((r) => r.ok).sort()).toEqual([false, true]);
      const { rows } = await t.db.execute(
        sql`SELECT 1 FROM identity.session WHERE user_id = ${u.id} AND mfa_verified_at IS NOT NULL`,
      );
      expect(rows).toHaveLength(1);
    });

    it('a code from a secret replaced meanwhile is refused and does not confirm the new one', async () => {
      const u = (await identity.getSessionUser(await staffSession('hr_admin')))!;
      const { secret } = await identity.mfa.enrol(u.id);
      const code = new TOTP({ secret }).generate({ timestamp: now.getTime() });
      const [r] = await whileLocked(
        u.id,
        () => [identity.mfa.verify(u, code)],
        (tx) =>
          createMfa({
            db: tx as unknown as Db,
            clock,
            dataEncryptionKey: KEY,
            audit: createAuditWriter(clock),
          }).enrol(u.id),
      );
      expect(r!.ok).toBe(false);
      expect((await identity.getSessionUser(await signIn('hr_admin@shapla.test')))!.mfaEnrolled).toBe(false);
    });

    it('the admin script cannot replace a secret confirmed meanwhile', async () => {
      const u = (await identity.getSessionUser(await staffSession('hr_admin')))!;
      await identity.mfa.enrol(u.id);
      const stored = async () =>
        (await t.db.execute(sql`SELECT secret_enc FROM identity.staff_mfa WHERE user_id = ${u.id}`)).rows;
      const before = await stored();
      const [r] = await whileLocked(
        u.id,
        () => [
          identity.mfa.enrol(u.id).then(
            () => 'replaced',
            (e: DomainError) => e.code,
          ),
        ],
        (tx) => tx.execute(sql`UPDATE identity.staff_mfa SET confirmed = true WHERE user_id = ${u.id}`),
      );
      expect(r).toBe('conflict');
      expect(await stored()).toEqual(before);
    });

    it('two setups at once: one wins, and the other cannot replace its secret', async () => {
      const u = (await identity.getSessionUser(await staffSession('hr_admin')))!;
      const setups = await Promise.allSettled(
        [1, 2, 3, 4].map(() => identity.mfa.enrol(u.id, u.email, { fromWeb: true })),
      );
      const won = setups.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
      expect(won).toHaveLength(1);
      const code = new TOTP({ secret: won[0]!.secret }).generate({ timestamp: now.getTime() });
      expect((await identity.mfa.verify(u, code)).ok).toBe(true);
      expect(await audited(t.db, 'staff.mfa_enrolled', u.id)).toHaveLength(1);
    });

    it('five wrong TOTP codes revoke the session', async () => {
      const h = await staffSession('panel');
      const u = (await identity.getSessionUser(h))!;
      await identity.mfa.enrol(u.id);
      for (let i = 0; i < 5; i++) await identity.mfa.verify(u, '000000');
      expect(await identity.getSessionUser(h)).toBeNull();
    });

    it('a right code sent after its session was revoked is refused and confirms nothing', async () => {
      const u = (await identity.getSessionUser(await staffSession('hr_admin')))!;
      const { secret } = await identity.mfa.enrol(u.id);
      for (let i = 0; i < 5; i++) await identity.mfa.verify(u, '000000');
      const code = new TOTP({ secret }).generate({ timestamp: now.getTime() });
      expect((await identity.mfa.verify(u, code)).ok).toBe(false);
      const u2 = (await identity.getSessionUser(await signIn('hr_admin@shapla.test')))!;
      expect(u2.mfaEnrolled).toBe(false);
      expect((await identity.mfa.verify(u2, code)).ok).toBe(true); // the code was not used up
    });

    it('a confirmed authenticator cannot be replaced by re-enrolling', async () => {
      const h = await staffSession('hr_admin');
      const u = (await identity.getSessionUser(h))!;
      const { secret } = await identity.mfa.enrol(u.id);
      await identity.mfa.verify(u, new TOTP({ secret }).generate({ timestamp: now.getTime() }));
      await expect(identity.mfa.enrol(u.id)).rejects.toMatchObject({ code: 'conflict' });
    });

    it('a provisioned but unconfirmed secret cannot be replaced from the web', async () => {
      const h = await staffSession('hr_admin');
      const u = (await identity.getSessionUser(h))!;
      await identity.mfa.enrol(u.id);
      await expect(identity.mfa.enrol(u.id, undefined, { fromWeb: true })).rejects.toMatchObject({
        code: 'conflict',
      });
    });

    it('an admin reset also signs the user out everywhere', async () => {
      const h = await staffSession('hr_admin');
      const u = (await identity.getSessionUser(h))!;
      await identity.mfa.enrol(u.id);
      await identity.mfa.reset(u.id);
      expect(await identity.getSessionUser(h)).toBeNull();
    });

    it('the TOTP secret is stored encrypted', async () => {
      const h = await staffSession('hr_admin');
      const u = (await identity.getSessionUser(h))!;
      const { secret } = await identity.mfa.enrol(u.id);
      const rows = await t.db.execute(sql`SELECT secret_enc FROM identity.staff_mfa`);
      expect(String(rows.rows[0]!.secret_enc)).not.toContain(secret);
    });
  });
});
