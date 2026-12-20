import { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startTestDb, type TestDb } from '../../../tests/helpers/db';

let t: TestDb;
let app: Client;
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const DRAFTER = U(1);
const APPROVER = U(2);

type Row = {
  application: string;
  status: string;
  approvedBy: string | null;
  letterSha256: string | null;
  expiresAt: string | null;
  acceptName: string | null;
  acceptedAt: string | null;
  salary: number;
};
const base = (over: Partial<Row> = {}): Row => ({
  application: U(100),
  status: 'draft',
  approvedBy: null,
  letterSha256: null,
  expiresAt: null,
  acceptName: null,
  acceptedAt: null,
  salary: 30000,
  ...over,
});
const insertOffer = async (r: Row) => {
  const res = await app.query<{ id: string }>(
    `INSERT INTO onboarding.offers
       (application_id, status, salary, joining_date, location, reporting_manager_name,
        reporting_manager_email, drafted_by, approved_by, letter_sha256, expires_at, accept_name, accepted_at)
     VALUES ($1, $2, $3, '2027-01-15', 'Dhaka', 'Karim', 'k@example.test', $4, $5, $6, $7, $8, $9)
     RETURNING id`,
    [
      r.application,
      r.status,
      r.salary,
      DRAFTER,
      r.approvedBy,
      r.letterSha256,
      r.expiresAt,
      r.acceptName,
      r.acceptedAt,
    ],
  );
  return res.rows[0]!.id;
};
const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'ok';
  } catch (e) {
    return (e as { code?: string }).code;
  }
};
const approved = (over: Partial<Row> = {}) =>
  base({
    status: 'approved',
    approvedBy: APPROVER,
    letterSha256: 'abc',
    expiresAt: '2026-12-27T10:00:00Z',
    ...over,
  });
const employee = (offerId: string, userId: string, applicationId: string, level = 2) =>
  app.query(
    `INSERT INTO onboarding.employees
       (user_id, application_id, offer_id, position_title, access_level, joining_date, location,
        reporting_manager_name, reporting_manager_email)
     VALUES ($1, $2, $3, 'Officer', $4, '2027-01-15', 'Dhaka', 'Karim', 'k@example.test')`,
    [userId, applicationId, offerId, level],
  );

beforeAll(async () => {
  t = await startTestDb();
  app = new Client({ connectionString: t.appUrl });
  await app.connect();
});
afterAll(async () => {
  await app?.end();
  await t?.stop();
});
beforeEach(async () => {
  await app.query('DELETE FROM onboarding.check_ins');
  await app.query('DELETE FROM onboarding.documents');
  await app.query('DELETE FROM onboarding.employees');
  await app.query('DELETE FROM onboarding.offers');
});

describe('onboarding.offers constraints', () => {
  it('refuses an approver who is also the drafter (23514)', async () => {
    expect(await code(insertOffer(approved({ approvedBy: DRAFTER })))).toBe('23514');
  });

  it('refuses approved or accepted without an approver (23514)', async () => {
    expect(await code(insertOffer(approved({ approvedBy: null })))).toBe('23514');
    expect(
      await code(
        insertOffer(
          base({
            status: 'accepted',
            acceptName: 'Rahim',
            acceptedAt: '2026-12-21T10:00:00Z',
            approvedBy: null,
          }),
        ),
      ),
    ).toBe('23514');
  });

  it('refuses approved without the letter hash or the expiry (23514)', async () => {
    expect(await code(insertOffer(approved({ letterSha256: null })))).toBe('23514');
    expect(await code(insertOffer(approved({ expiresAt: null })))).toBe('23514');
  });

  it('refuses accepted without the typed name or time (23514)', async () => {
    const acc = (over: Partial<Row>) => insertOffer(approved({ status: 'accepted', ...over }));
    expect(await code(acc({ acceptName: null, acceptedAt: '2026-12-21T10:00:00Z' }))).toBe('23514');
    expect(await code(acc({ acceptName: 'Rahim', acceptedAt: null }))).toBe('23514');
    expect(await code(acc({ acceptName: 'Rahim', acceptedAt: '2026-12-21T10:00:00Z' }))).toBe('ok');
  });

  it('refuses a salary of zero (23514)', async () => {
    expect(await code(insertOffer(base({ salary: 0 })))).toBe('23514');
  });

  it('allows one open offer per application, and any number of withdrawn ones', async () => {
    await insertOffer(base());
    expect(await code(insertOffer(base()))).toBe('23505');
    await app.query(`UPDATE onboarding.offers SET status = 'withdrawn'`);
    expect(await code(insertOffer(base()))).toBe('ok');
    await app.query(`UPDATE onboarding.offers SET status = 'withdrawn' WHERE status = 'draft'`);
    expect(await code(insertOffer(base({ status: 'withdrawn' })))).toBe('ok');
    expect(await code(insertOffer(base()))).toBe('ok');
    const n = await app.query(`SELECT count(*)::int AS n FROM onboarding.offers WHERE status = 'withdrawn'`);
    expect(n.rows[0].n).toBe(3);
  });
});

describe('onboarding.employees constraints', () => {
  it('is unique per user, application and offer (23505) and keeps access level 2 to 5', async () => {
    const o1 = await insertOffer(approved({ application: U(101) }));
    const o2 = await insertOffer(approved({ application: U(102) }));
    await employee(o1, U(10), U(101));
    expect(await code(employee(o2, U(10), U(102)))).toBe('23505');
    expect(await code(employee(o2, U(11), U(101)))).toBe('23505');
    expect(await code(employee(o1, U(12), U(102)))).toBe('23505');
    expect(await code(employee(o2, U(11), U(102), 1))).toBe('23514');
    expect(await code(employee(o2, U(11), U(102), 6))).toBe('23514');
    expect(await code(employee(o2, U(11), U(102), 5))).toBe('ok');
  });
});

describe('onboarding.documents constraints', () => {
  let employeeId: string;
  beforeEach(async () => {
    const o = await insertOffer(approved());
    await employee(o, U(10), U(100));
    employeeId = (await app.query<{ id: string }>('SELECT id FROM onboarding.employees')).rows[0]!.id;
  });
  type D = {
    type: string;
    slot: number;
    status: string;
    enc: string | null;
    last4: string | null;
    file: string | null;
    purged: boolean;
  };
  const nid = (over: Partial<D> = {}): D => ({
    type: 'nid',
    slot: 1,
    status: 'pending',
    enc: 'ciphertext',
    last4: '7890',
    file: U(500),
    purged: false,
    ...over,
  });
  const insertDoc = (d: D) =>
    app.query(
      `INSERT INTO onboarding.documents
         (employee_id, type, slot, status, mime, nid_number_enc, nid_last4, file_id, nid_purged_at)
       VALUES ($1, $2, $3, $4, 'application/pdf', $5, $6, $7, CASE WHEN $8::boolean THEN now() END)`,
      [employeeId, d.type, d.slot, d.status, d.enc, d.last4, d.file, d.purged],
    );

  it('refuses an unknown type or status (23514)', async () => {
    expect(await code(insertDoc(nid({ type: 'photo' })))).toBe('23514');
    expect(await code(insertDoc(nid({ status: 'approved' })))).toBe('23514');
    expect(await code(insertDoc(nid()))).toBe('ok');
  });

  it('refuses a slot outside the type (23514)', async () => {
    expect(await code(insertDoc(nid({ slot: 2 })))).toBe('23514');
    const cert = (slot: number) => insertDoc(nid({ type: 'certificate', slot, enc: null, last4: null }));
    expect(await code(cert(0))).toBe('23514');
    expect(await code(cert(4))).toBe('23514');
    expect(await code(cert(3))).toBe('ok');
  });

  it('requires the encrypted number and the scan on a live NID, but not once purged or replaced (23514)', async () => {
    expect(await code(insertDoc(nid({ enc: null })))).toBe('23514');
    expect(await code(insertDoc(nid({ file: null })))).toBe('23514');
    expect(await code(insertDoc(nid({ last4: null })))).toBe('23514');
    expect(await code(insertDoc(nid({ enc: null, file: null, purged: true })))).toBe('ok');
    expect(await code(insertDoc(nid({ enc: null, file: null, status: 'replaced' })))).toBe('ok');
  });

  it('allows one live document per slot and a new one after it is replaced (23505)', async () => {
    expect(await code(insertDoc(nid()))).toBe('ok');
    expect(await code(insertDoc(nid()))).toBe('23505');
    await app.query(
      `UPDATE onboarding.documents SET status = 'replaced', nid_number_enc = NULL, file_id = NULL`,
    );
    expect(await code(insertDoc(nid()))).toBe('ok');
    expect(await code(insertDoc(nid()))).toBe('23505');
  });
});

describe('onboarding.check_ins constraints', () => {
  let employeeId: string;
  beforeEach(async () => {
    const o = await insertOffer(approved());
    await employee(o, U(10), U(100));
    employeeId = (await app.query<{ id: string }>('SELECT id FROM onboarding.employees')).rows[0]!.id;
  });
  type C = { day: number; status: string; answers: string | null; score: number | null; band: string | null };
  const open = (over: Partial<C> = {}): C => ({
    day: 7,
    status: 'open',
    answers: null,
    score: null,
    band: null,
    ...over,
  });
  const answered = (over: Partial<C> = {}) =>
    open({ status: 'answered', answers: '[3,3,3,3]', score: 3, band: 'medium', ...over });
  const insert = (c: C) =>
    app.query(
      `INSERT INTO onboarding.check_ins (employee_id, day, due_at, status, answers, score, band, rules_version, answered_at)
       VALUES ($1, $2, now(), $3, $4::jsonb, $5, $6, CASE WHEN $3 = 'answered' THEN 'v1' END, CASE WHEN $3 = 'answered' THEN now() END)`,
      [employeeId, c.day, c.status, c.answers, c.score, c.band],
    );

  it('allows only days 7, 30, 60 and 90, once each per employee', async () => {
    expect(await code(insert(open({ day: 8 })))).toBe('23514');
    expect(await code(insert(open({ day: 7 })))).toBe('ok');
    expect(await code(insert(open({ day: 7 })))).toBe('23505');
    expect(await code(insert(open({ day: 90 })))).toBe('ok');
  });

  it('refuses an unknown status or band (23514)', async () => {
    expect(await code(insert(open({ status: 'closed' })))).toBe('23514');
    expect(await code(insert(answered({ band: 'severe' })))).toBe('23514');
  });

  it('keeps answers, score and band together with the answered status (23514)', async () => {
    expect(await code(insert(answered({ answers: null })))).toBe('23514');
    expect(await code(insert(answered({ score: null })))).toBe('23514');
    expect(await code(insert(answered({ band: null })))).toBe('23514');
    expect(await code(insert(open({ band: 'high' })))).toBe('23514');
    expect(await code(insert(open({ status: 'missed', answers: '[1,1,1,1]' })))).toBe('23514');
    expect(await code(insert(answered()))).toBe('ok');
    expect(await code(insert(open({ day: 30, status: 'missed' })))).toBe('ok');
  });
});
