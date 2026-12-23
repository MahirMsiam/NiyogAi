import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createJobsRuntime, type DomainEvent, type JobsRuntime } from '@/shared/jobs';
import type { Result } from '@/shared/kernel';
import { audited } from '../../../tests/helpers/audit';
import { startTestDb, type TestDb } from '../../../tests/helpers/db';
import { pdf, PNG } from '../../../tests/helpers/documents';
import {
  ADMIN,
  CAND,
  createWorld,
  EMP,
  HR,
  PANEL,
  sessionUser,
  SYS,
  U,
  type World,
} from '../../../tests/helpers/onboarding';

let t: TestDb;
let rt: JobsRuntime;
let x: World;
const NID = '1987654321098';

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

const R = () => x.onboarding.review;
const code = (r: Result<unknown>) => (r.ok ? 'ok' : r.error.code);
const reasonOf = (r: Result<unknown>) => (r.ok ? null : r.error.details?.reason);
const row = async (id: string) =>
  (await x.rows(sql`SELECT * FROM onboarding.documents WHERE id = ${id}`))[0]!;

/** Uploads a document and runs the verify job with the given outcome. */
async function doc(type: 'nid' | 'certificate', outcome: 'match' | 'mismatch' | 'unreadable', slot = 1) {
  x.w.verify = () => ({ outcome, reason: 'nid_not_found' });
  const r =
    type === 'nid'
      ? await x.onboarding.documents.upload(EMP, {
          type,
          slot,
          nidNumber: NID,
          file: { bytes: pdf('scan'), fileName: 'n.pdf' },
        })
      : await x.onboarding.documents.upload(EMP, {
          type,
          slot,
          claim: { title: 'Forged Degree', year: 2020 },
          file: { bytes: PNG, fileName: 'c.png' },
        });
  if (!r.ok) throw r.error;
  const job = (await x.queued('DocumentUploaded'))
    .map((q) => q.data as DomainEvent<{ documentId: string }>)
    .find((e) => e.payload.documentId === r.value.id)!;
  await rt.deliver('onboarding.verify_document', job);
  return r.value.id;
}

describe('the HR queue (P1, P3)', () => {
  it('lists only the documents in review, with the name and the last four digits, never the number', async () => {
    const review = await doc('nid', 'mismatch');
    await doc('certificate', 'match');
    for (const user of [HR, ADMIN]) {
      const r = await R().list(user);
      expect(r.ok && r.value.map((d) => d.id)).toEqual([review]);
      expect(r.ok && r.value[0]).toMatchObject({ employeeName: 'Rahim Uddin', nidLast4: '1098' });
      expect(JSON.stringify(r)).not.toContain(NID);
    }
    const verified = await R().list(HR, { status: 'verified' });
    expect(verified.ok && verified.value).toHaveLength(1);
    expect(code(await R().list(HR, { status: 'replaced' }))).toBe('validation_failed');
  });

  it.each([
    ['an employee', EMP],
    ['a candidate', CAND],
    ['a panel member', PANEL],
    ['a sys_admin', SYS],
    ['an hr user without a second factor', { ...HR, mfaVerified: false }],
    ['a stranger', sessionUser(U(99), 'employee')],
  ])('refuses %s everywhere', async (_n, user) => {
    const id = await doc('nid', 'mismatch');
    expect(code(await R().list(user as never))).toBe('forbidden');
    expect(code(await R().openFile(user as never, id))).toBe('forbidden');
    expect(
      code(await R().resolve(user as never, id, { action: 'accept', reason: 'long enough reason' })),
    ).toBe('forbidden');
    expect((await row(id)).status).toBe('needs_review');
    expect(await x.auditRows('document.viewed')).toHaveLength(0);
  });
});

describe('opening a file', () => {
  it('audits every open, with ids only, and returns the plain scan', async () => {
    const id = await doc('nid', 'mismatch');
    for (let n = 1; n <= 2; n++) {
      const r = await R().openFile(HR, id);
      expect(r.ok && Buffer.from(r.value.bytes).equals(pdf('scan'))).toBe(true);
      expect(await x.auditRows('document.viewed')).toHaveLength(n);
    }
    const [a] = await x.auditRows('document.viewed');
    expect(a!.actor_id).toBe(HR.id);
    expect(Object.keys(a!.data as object).sort()).toEqual(['documentId', 'employeeId']);
    expect(JSON.stringify(a)).not.toContain(NID);
  });

  it('does not exist for a bad id, a missing id or a replaced document', async () => {
    const id = await doc('nid', 'mismatch');
    await x.onboarding.documents.upload(EMP, {
      type: 'nid',
      slot: 1,
      nidNumber: '1987654321099',
      file: { bytes: pdf('new'), fileName: 'n.pdf' },
    });
    expect(code(await R().openFile(HR, id))).toBe('not_found');
    expect(code(await R().openFile(HR, 'nope'))).toBe('not_found');
    expect(code(await R().openFile(HR, U(12345)))).toBe('not_found');
    expect(await x.auditRows('document.viewed')).toHaveLength(0);
  });
});

describe('resolving', () => {
  it('accepts with a reason of at least 10 characters', async () => {
    const id = await doc('certificate', 'mismatch');
    expect(reasonOf(await R().resolve(HR, id, { action: 'accept', reason: 'too short' }))).toBe('no_reason');
    expect(code(await R().resolve(HR, id, { action: 'accept' }))).toBe('validation_failed');
    expect(code(await R().resolve(HR, id, { action: 'maybe' }))).toBe('validation_failed');
    expect((await row(id)).status).toBe('needs_review');
    expect(code(await R().resolve(HR, id, { action: 'accept', reason: 'Checked the original' }))).toBe('ok');
    expect(await row(id)).toMatchObject({
      status: 'accepted',
      reviewed_by: HR.id,
      review_reason: 'Checked the original',
    });
    const [a] = await x.auditRows('document.accepted');
    expect(JSON.stringify(a!.data)).not.toContain('Checked');
  });

  it('cannot resolve a verified, accepted or replaced document', async () => {
    const ok1 = await doc('certificate', 'match');
    expect(reasonOf(await R().resolve(HR, ok1, { action: 'accept', reason: 'Checked the original' }))).toBe(
      'not_in_review',
    );
    const id = await doc('nid', 'mismatch');
    await R().resolve(HR, id, { action: 'accept', reason: 'Checked the original' });
    expect(code(await R().resolve(HR, id, { action: 'accept', reason: 'Checked the original' }))).toBe(
      'conflict',
    );
    await x.onboarding.documents.upload(EMP, {
      type: 'nid',
      slot: 1,
      nidNumber: '1987654321099',
      file: { bytes: pdf('new'), fileName: 'n.pdf' },
    });
    expect(code(await R().resolve(HR, id, { action: 'accept', reason: 'Checked the original' }))).toBe(
      'not_found',
    );
  });

  it('asks for a new upload: one mail to the employee, the row stays in review, a second ask is refused', async () => {
    const id = await doc('nid', 'unreadable');
    expect(code(await R().resolve(HR, id, { action: 'request_new' }))).toBe('ok');
    expect((await row(id)).status).toBe('needs_review');
    const mails = await x.rows(
      sql`SELECT "to", data, idempotency_key FROM notify.emails WHERE template = 'document_reupload'`,
    );
    expect(mails).toHaveLength(1);
    expect(mails[0]).toMatchObject({ idempotency_key: `document_reupload:${id}` });
    expect(mails[0]!.data).toEqual({ portalUrl: 'http://app.test/en/me/onboarding' });
    expect(reasonOf(await R().resolve(ADMIN, id, { action: 'request_new' }))).toBe('already_requested');
    expect(await audited(t.db, 'document.reupload_requested', id)).toEqual([
      { actor: 'human', by: HR.id, data: { documentId: id, employeeId: expect.any(String) } },
    ]);
    expect(await x.rows(sql`SELECT 1 FROM notify.emails WHERE template = 'document_reupload'`)).toHaveLength(
      1,
    );
    // A person can still accept it later.
    expect(code(await R().resolve(ADMIN, id, { action: 'accept', reason: 'Seen in person today' }))).toBe(
      'ok',
    );
  });

  it('lets exactly one of two simultaneous accepts win', async () => {
    const id = await doc('certificate', 'mismatch');
    const results = await Promise.all([
      R().resolve(HR, id, { action: 'accept', reason: 'First reviewer reason' }),
      R().resolve(ADMIN, id, { action: 'accept', reason: 'Second reviewer reason' }),
    ]);
    expect(results.map(code).sort()).toEqual(['conflict', 'ok']);
    expect(await x.auditRows('document.accepted')).toHaveLength(1);
  });
});
