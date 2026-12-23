import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createJobsRuntime, makeEvent, type DomainEvent, type JobsRuntime } from '@/shared/jobs';
import { SYSTEM } from '@/shared/kernel';
import { pdf, PNG } from '../../../tests/helpers/documents';
import { startTestDb, type TestDb } from '../../../tests/helpers/db';
import { CAND, createWorld, EMP, type World } from '../../../tests/helpers/onboarding';
import type { VerifyInput } from './application/verifier-port';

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

const nidDoc = async () => {
  const r = await x.onboarding.documents.upload(EMP, {
    type: 'nid',
    slot: 1,
    nidNumber: NID,
    file: { bytes: pdf('scan'), fileName: 'nid.pdf' },
  });
  if (!r.ok) throw r.error;
  return r.value.id;
};
const certDoc = async (title = 'BSc in Nursing') => {
  const r = await x.onboarding.documents.upload(EMP, {
    type: 'certificate',
    slot: 1,
    claim: { title, year: 2020 },
    file: { bytes: PNG, fileName: 'c.png' },
  });
  if (!r.ok) throw r.error;
  return r.value.id;
};
const job = async (documentId: string): Promise<DomainEvent> =>
  (await x.queued('DocumentUploaded'))
    .map((r) => r.data as DomainEvent<{ documentId: string }>)
    .find((e) => e.payload.documentId === documentId)!;
const fire = (e: DomainEvent) => rt.deliver('onboarding.verify_document', e);
const row = async (id: string) =>
  (await x.rows(sql`SELECT * FROM onboarding.documents WHERE id = ${id}`))[0]!;
const reviewMails = () =>
  x.rows(sql`SELECT "to", data, idempotency_key FROM notify.emails WHERE template = 'document_review'`);

describe('the verify job (P3)', () => {
  it('marks a match verified and tells HR nothing', async () => {
    const id = await certDoc();
    await fire(await job(id));
    expect(await row(id)).toMatchObject({ status: 'verified', outcome: 'match', verifier: 'test' });
    expect(await reviewMails()).toHaveLength(0);
    expect((await x.auditRows('document.verified'))[0]!.data).toEqual({
      documentId: id,
      employeeId: (await row(id)).employee_id,
      outcome: 'match',
    });
  });

  it.each(['mismatch', 'unreadable'] as const)(
    'sends a %s to needs_review and mails every HR user once',
    async (outcome) => {
      x.w.verify = () => ({ outcome, reason: 'nid_not_found' });
      const id = await nidDoc();
      await fire(await job(id));
      expect(await row(id)).toMatchObject({
        status: 'needs_review',
        outcome,
        outcome_reason: 'nid_not_found',
      });
      expect((await x.auditRows('document.needs_review')).map((r) => r.data)).toEqual([
        { documentId: id, employeeId: (await row(id)).employee_id, outcome },
      ]);
      const mails = await reviewMails();
      expect(mails).toHaveLength(4); // two recruiters and two admins in the test world
      for (const m of mails) expect(m.data).toEqual({ portalUrl: 'http://app.test/en/staff/documents' });
      expect(JSON.stringify(mails)).not.toContain(NID);
    },
  );

  it('gives the verifier the decrypted number and the plain scan, and logs none of it', async () => {
    let seen: VerifyInput | undefined;
    x.w.verify = (i) => {
      seen = i;
      return { outcome: 'match', reason: 'ok' };
    };
    const id = await nidDoc();
    await fire(await job(id));
    expect(seen).toMatchObject({ type: 'nid', nidNumber: NID, mime: 'application/pdf' });
    expect(Buffer.from(seen!.fileBytes).equals(pdf('scan'))).toBe(true);
    const audits = JSON.stringify(await x.rows(sql`SELECT data FROM trust.audit_log`));
    expect(audits).not.toContain(NID);
    expect(JSON.stringify(await x.queued('DocumentUploaded'))).not.toContain(NID);
  });

  it('leaves the row pending and fails the job when the verifier throws, without leaking the number', async () => {
    x.w.verify = () => {
      throw new Error(`boom for ${NID}`);
    };
    const id = await nidDoc();
    const e = await fire(await job(id)).then(
      () => null,
      (err: Error) => err,
    );
    expect(e?.message).toBe('The document verifier failed');
    expect(e?.message).not.toContain(NID);
    expect((await row(id)).status).toBe('pending');
    expect(await reviewMails()).toHaveLength(0);
  });

  it.each([
    ['an unknown outcome', { outcome: 'verified', reason: 'ok' }],
    ['a free-text reason', { outcome: 'match', reason: 'Name is Rahim Uddin' }],
    ['nothing', undefined],
    ['a string', 'match'],
  ])('refuses %s and keeps the row pending', async (_n, answer) => {
    x.w.verify = () => answer as never;
    const id = await certDoc();
    await expect(fire(await job(id))).rejects.toThrow(/unusable/);
    expect((await row(id)).status).toBe('pending');
  });

  it('retries cleanly: the same job works once the verifier is back', async () => {
    x.w.verify = () => {
      throw new Error('down');
    };
    const id = await certDoc();
    const e = await job(id);
    await expect(fire(e)).rejects.toThrow();
    x.w.verify = () => ({ outcome: 'match', reason: 'ok' });
    await fire(e);
    expect((await row(id)).status).toBe('verified');
  });

  it('is idempotent on redelivery, even with a new event id', async () => {
    const id = await certDoc();
    const e = await job(id);
    await fire(e);
    x.w.verify = () => ({ outcome: 'mismatch', reason: 'certificate_not_found' });
    await fire(e);
    await fire({ ...e, id: '00000000-0000-4000-8000-00000000fff1' });
    expect((await row(id)).status).toBe('verified');
    expect(await x.auditRows('document.verified')).toHaveLength(1);
  });

  it('skips a document that was replaced before the job ran', async () => {
    const first = await certDoc();
    const e = await job(first);
    await certDoc('MSc');
    let called = false;
    x.w.verify = () => {
      called = true;
      return { outcome: 'match', reason: 'ok' };
    };
    await fire(e);
    expect(called).toBe(false);
    expect((await row(first)).status).toBe('replaced');
  });

  it('skips a document whose NID data was purged', async () => {
    const id = await nidDoc();
    const e = await job(id);
    await t.db.execute(
      sql`UPDATE onboarding.documents SET nid_number_enc = NULL, file_id = NULL, nid_purged_at = now() WHERE id = ${id}`,
    );
    await fire(e);
    expect((await row(id)).status).toBe('pending');
  });

  it('ignores a payload that is not a document id', async () => {
    await expect(
      fire(makeEvent('DocumentUploaded', SYSTEM, { documentId: 'x' }, x.clock)),
    ).resolves.not.toThrow();
  });
});
