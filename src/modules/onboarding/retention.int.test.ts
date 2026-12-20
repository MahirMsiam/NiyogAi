import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createJobsRuntime, type JobsRuntime } from '@/shared/jobs';
import { startTestDb, type TestDb } from '../../../tests/helpers/db';
import { pdf, PNG } from '../../../tests/helpers/documents';
import { CAND, CAND2, createWorld, EMP, EMP2, type World } from '../../../tests/helpers/onboarding';

let t: TestDb;
let rt: JobsRuntime;
let x: World;
const NID = '1987654321098';
const DAY = 86_400_000;
// The test world's offers join on 2027-01-15.
const JOINED = Date.parse('2027-01-15T06:00:00Z');

beforeAll(async () => {
  t = await startTestDb();
  rt = createJobsRuntime({ db: t.db, connectionString: t.appUrl });
  x = createWorld(t, rt);
  rt.registerHandler(
    'test.sink',
    ['OfferApproved', 'OfferExpiryDue', 'OfferAccepted', 'OfferDeclined', 'EmployeeCreated'],
    async () => {},
  );
  await rt.start({ worker: false });
}, 180_000);
afterAll(async () => {
  await rt?.stop();
  await t?.stop();
});
beforeEach(async () => {
  await x.reset();
  await x.hire(CAND);
});

const D = () => x.onboarding.documents;
const nidPending = (number = NID, user = EMP) =>
  D().upload(user, {
    type: 'nid',
    slot: 1,
    nidNumber: number,
    file: { bytes: pdf('scan'), fileName: 'n.pdf' },
  });
// Retention only touches a decided NID, so most tests upload one and verify it.
const nid = async (number = NID, user = EMP) => {
  await nidPending(number, user);
  await t.db.execute(
    sql`UPDATE onboarding.documents SET status = 'verified' WHERE status = 'pending' AND type = 'nid'`,
  );
};
const cert = () =>
  D().upload(EMP, {
    type: 'certificate',
    slot: 1,
    claim: { title: 'BSc', year: 2020 },
    file: { bytes: PNG, fileName: 'c.png' },
  });
const at = (days: number) => (x.w.now = new Date(JOINED + days * DAY));
const docs = () => x.rows(sql`SELECT * FROM onboarding.documents ORDER BY created_at`);
const fileCount = async () => Number((await x.rows(sql`SELECT count(*)::int AS n FROM storage.files`))[0]!.n);

describe('NID retention (P2)', () => {
  it('purges the number and the scan after 90 days and keeps the last digits, the status and the certificate', async () => {
    await nid();
    await cert();
    await t.db.execute(sql`UPDATE onboarding.documents SET status = 'verified'`);
    at(91);
    expect(await D().purgeExpired()).toBe(1);
    const [n, c] = await docs();
    expect(n).toMatchObject({ status: 'verified', nid_last4: '1098', nid_number_enc: null, file_id: null });
    expect(n!.nid_purged_at).not.toBeNull();
    expect(c).toMatchObject({ type: 'certificate', status: 'verified', nid_purged_at: null });
    expect(c!.file_id).not.toBeNull();
    expect(await fileCount()).toBe(1);
    const [a] = await x.auditRows('document.purged');
    expect(Object.keys(a!.data as object).sort()).toEqual(['documentId', 'employeeId']);
  });

  it('does nothing at 89 days and purges on day 90 itself', async () => {
    await nid();
    at(89);
    expect(await D().purgeExpired()).toBe(0);
    expect((await docs())[0]!.nid_number_enc).not.toBeNull();
    expect(await fileCount()).toBe(1);
    at(90);
    expect(await D().purgeExpired()).toBe(1);
    expect((await docs())[0]!.nid_number_enc).toBeNull();
  });

  it('leaves a pending or unresolved NID alone, and purges accepted ones', async () => {
    await nidPending();
    at(91);
    expect(await D().purgeExpired()).toBe(0);
    await t.db.execute(sql`UPDATE onboarding.documents SET status = 'needs_review'`);
    expect(await D().purgeExpired()).toBe(0);
    await t.db.execute(sql`UPDATE onboarding.documents SET status = 'accepted'`);
    expect(await D().purgeExpired()).toBe(1);
    expect((await docs())[0]!.nid_number_enc).toBeNull();
  });

  it('is a no-op the second time', async () => {
    await nid();
    at(91);
    await D().purgeExpired();
    expect(await D().purgeExpired()).toBe(0);
    expect(await x.auditRows('document.purged')).toHaveLength(1);
  });

  it('does not trip over a row the replace flow already purged', async () => {
    await nid();
    await nid('1987654321099');
    at(91);
    expect(await D().purgeExpired()).toBe(1); // only the live one
    expect((await docs()).every((d) => d.nid_number_enc === null && d.file_id === null)).toBe(true);
    expect(await fileCount()).toBe(0);
  });

  it('handles a row whose scan file is already gone', async () => {
    await nid();
    await t.db.execute(sql`DELETE FROM storage.files`);
    at(91);
    await expect(D().purgeExpired()).resolves.toBe(1);
  });

  it('purges each employee by their own joining date', async () => {
    await x.hire(CAND2, 'Other Person');
    await nid('1987654321098', EMP);
    await nid('1987654321099', EMP2);
    await t.db.execute(
      sql`UPDATE onboarding.employees SET joining_date = '2027-03-01' WHERE user_id = ${CAND2.id}`,
    );
    at(91);
    expect(await D().purgeExpired()).toBe(1);
    const rows = await docs();
    expect(rows.filter((r) => r.nid_number_enc === null)).toHaveLength(1);
  });
});
