import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { decrypt, decryptBytes } from '@/shared/crypto/aead';
import { createJobsRuntime, type JobsRuntime } from '@/shared/jobs';
import type { Result } from '@/shared/kernel';
import { pdf, pdfOfSize, PNG } from '../../../tests/helpers/documents';
import { startTestDb, type TestDb } from '../../../tests/helpers/db';
import {
  CAND,
  CAND2,
  createWorld,
  EMP,
  EMP2,
  HR,
  KEY,
  PANEL,
  SYS,
  U,
  type World,
} from '../../../tests/helpers/onboarding';
import { MAX_DOCUMENT_BYTES } from './domain/document';

let t: TestDb;
let rt: JobsRuntime;
let x: World;
const NID = '1987654321098';
const SCAN_TEXT = 'SENTINEL-NID-SCAN-TEXT';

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
  await x.hire(CAND2, 'Other Person');
});

const D = () => x.onboarding.documents;
const code = (r: Result<unknown>) => (r.ok ? 'ok' : r.error.code);
const reasonOf = (r: Result<unknown>) => (r.ok ? null : r.error.details?.reason);
const nidUpload = (over: Record<string, unknown> = {}, bytes: Uint8Array = pdf(SCAN_TEXT), user = EMP) =>
  D().upload(user, {
    type: 'nid',
    slot: 1,
    nidNumber: NID,
    file: { bytes, fileName: 'nid.pdf' },
    ...over,
  });
const certUpload = (over: Record<string, unknown> = {}, user = EMP) =>
  D().upload(user, {
    type: 'certificate',
    slot: 1,
    claim: { title: 'BSc in Nursing', year: 2020 },
    file: { bytes: PNG, fileName: 'degree.png' },
    ...over,
  });
const docs = () => x.rows(sql`SELECT * FROM onboarding.documents ORDER BY created_at`);
const fileCount = async () => Number((await x.rows(sql`SELECT count(*)::int AS n FROM storage.files`))[0]!.n);

/** Nothing the refused upload would have written exists. */
async function nothingStored() {
  expect(await docs()).toHaveLength(0);
  expect(await fileCount()).toBe(0);
  expect(await x.auditRows('document.uploaded')).toHaveLength(0);
  expect(await x.queued('DocumentUploaded')).toHaveLength(0);
}

describe('upload (P1, P2)', () => {
  it('stores a pending NID row with the scan and number encrypted', async () => {
    const r = await nidUpload();
    expect(r.ok && r.value).toMatchObject({ type: 'nid', status: 'pending', nidLast4: '1098' });
    const [row] = await docs();
    expect(row).toMatchObject({ status: 'pending', nid_last4: '1098', mime: 'application/pdf' });
    expect(row!.nid_number_enc).not.toBe(NID);
    expect(decrypt(String(row!.nid_number_enc), KEY)).toBe(NID);
    const [file] = await x.rows(sql`SELECT bytes FROM storage.files`);
    const stored = file!.bytes as Buffer;
    expect(stored.equals(pdf(SCAN_TEXT))).toBe(false);
    expect(decryptBytes(stored, KEY).equals(pdf(SCAN_TEXT))).toBe(true);
    expect(await x.queued('DocumentUploaded')).toHaveLength(1);
  });

  it('keeps the number and the scan text out of every table, the audit entry and the job', async () => {
    const r = await nidUpload();
    expect(JSON.stringify(r)).not.toContain(NID);
    const like = '%' + NID + '%';
    const hits = async (q: ReturnType<typeof sql>) => (await x.rows(q)).length;
    expect(await hits(sql`SELECT 1 FROM onboarding.documents d WHERE d::text LIKE ${like}`)).toBe(0);
    expect(await hits(sql`SELECT 1 FROM trust.audit_log a WHERE a::text LIKE ${like}`)).toBe(0);
    expect(await hits(sql`SELECT 1 FROM pgboss.job j WHERE j.data::text LIKE ${like}`)).toBe(0);
    expect(await hits(sql`SELECT 1 FROM notify.emails e WHERE e::text LIKE ${like}`)).toBe(0);
    for (const needle of [NID, SCAN_TEXT])
      expect(
        await hits(
          sql`SELECT 1 FROM storage.files WHERE position(${Buffer.from(needle)}::bytea in bytes) > 0`,
        ),
      ).toBe(0);
  });

  it('writes an audit entry with ids only', async () => {
    await nidUpload();
    const [a] = await x.auditRows('document.uploaded');
    expect(Object.keys(a!.data as object).sort()).toEqual(['documentId', 'employeeId', 'slot', 'type']);
  });

  it('keeps a certificate as a plain file with its claim', async () => {
    const r = await certUpload();
    expect(r.ok && r.value.claim).toEqual({ title: 'BSc in Nursing', year: 2020 });
    const [file] = await x.rows(sql`SELECT bytes, mime FROM storage.files`);
    expect((file!.bytes as Buffer).equals(PNG)).toBe(true);
    expect(file!.mime).toBe('image/png');
  });

  it.each([
    ['text with a .pdf name', { bytes: Buffer.from('just some text') }, 'file_type'],
    ['an empty file', { bytes: new Uint8Array(0) }, 'file_size'],
    ['5 MB and a byte', { bytes: pdfOfSize(MAX_DOCUMENT_BYTES + 1) }, 'file_size'],
  ])('refuses %s and stores nothing', async (_n, file, reason) => {
    const r = await nidUpload({ file: { ...file, fileName: 'nid.pdf' } });
    expect(code(r)).toBe('validation_failed');
    expect(reasonOf(r)).toBe(reason);
    await nothingStored();
  });

  it('decides by signature, not by name: PNG bytes named .pdf are accepted as a PNG', async () => {
    const r = await certUpload({ file: { bytes: PNG, fileName: 'degree.pdf' } });
    expect(code(r)).toBe('ok');
    expect((await docs())[0]!.mime).toBe('image/png');
  });

  it('accepts a scan of exactly the largest size and refuses nothing for the 28 encrypted bytes', async () => {
    expect(code(await nidUpload({}, pdfOfSize(MAX_DOCUMENT_BYTES)))).toBe('ok');
  });

  it.each([
    ['a bad number', { nidNumber: '12345' }, 'bad_nid'],
    ['no number', { nidNumber: undefined }, 'bad_nid'],
    ['a bad slot', { slot: 2 }, 'bad_slot'],
    ['an unknown type', { type: 'photo' }, 'bad_type'],
  ])('refuses %s', async (_n, over, reason) => {
    const r = await nidUpload(over);
    expect(reasonOf(r)).toBe(reason);
    await nothingStored();
  });

  it('refuses a certificate without a title or with a silly year', async () => {
    expect(reasonOf(await certUpload({ claim: { title: '', year: 2020 } }))).toBe('bad_claim');
    expect(reasonOf(await certUpload({ claim: { title: 'x', year: 1800 } }))).toBe('bad_claim');
    expect(reasonOf(await certUpload({ slot: 4 }))).toBe('bad_slot');
    await nothingStored();
  });

  it.each([
    ['a candidate', CAND],
    ['an hr user', HR],
    ['a panel member', PANEL],
    ['a sys_admin', SYS],
  ])('refuses %s', async (_n, user) => {
    expect(code(await nidUpload({}, pdf(), user))).toBe('forbidden');
    await nothingStored();
  });

  it('answers not_found for an employee with no record', async () => {
    const ghost = { ...EMP, id: U(777) };
    expect(code(await nidUpload({}, pdf(), ghost))).toBe('not_found');
    await nothingStored();
  });

  it('replaces a NID: the first row is kept for audit, its number and scan are gone', async () => {
    await nidUpload();
    await nidUpload({ nidNumber: '1987654321099' }, pdf('second'));
    const [first, second] = await docs();
    expect(first).toMatchObject({ status: 'replaced', nid_number_enc: null, file_id: null });
    expect(first!.nid_purged_at).not.toBeNull();
    expect(second).toMatchObject({ status: 'pending', nid_last4: '1099' });
    expect(await fileCount()).toBe(1);
  });

  it('deletes the old certificate file when a certificate is replaced, keeping the row and hash', async () => {
    await certUpload();
    await certUpload({ claim: { title: 'MSc', year: 2022 } });
    const [first] = await docs();
    expect(first!.status).toBe('replaced');
    expect(first!.file_id).toBeNull();
    expect(first!.file_sha256).not.toBeNull();
    expect(await fileCount()).toBe(1);
  });

  it('allows up to three certificates side by side', async () => {
    for (const slot of [1, 2, 3]) expect(code(await certUpload({ slot }))).toBe('ok');
    const mine = await D().listMine(EMP);
    expect(mine.ok && mine.value).toHaveLength(3);
  });
});

describe('reading', () => {
  it('lists only my live documents and never the number', async () => {
    await nidUpload();
    await nidUpload({ nidNumber: '1987654321099' });
    const mine = await D().listMine(EMP);
    expect(mine.ok && mine.value).toHaveLength(1);
    expect(JSON.stringify(mine)).not.toContain('198765432109');
    const other = await D().listMine(EMP2);
    expect(other.ok && other.value).toHaveLength(0);
  });

  it('reports hasFile false once the scan is purged', async () => {
    await nidUpload();
    const has = async () => {
      const m = await D().listMine(EMP);
      return m.ok && m.value[0]!.hasFile;
    };
    expect(await has()).toBe(true);
    await t.db.execute(
      sql`UPDATE onboarding.documents SET nid_number_enc = NULL, file_id = NULL, nid_purged_at = now()`,
    );
    expect(await has()).toBe(false);
  });

  it('gives the owner the decrypted scan and nobody else', async () => {
    const r = await nidUpload();
    const id = r.ok ? r.value.id : '';
    const own = await D().fileForOwner(EMP, id);
    expect(own.ok && Buffer.from(own.value.bytes).equals(pdf(SCAN_TEXT))).toBe(true);
    expect(code(await D().fileForOwner(EMP2, id))).toBe('not_found');
    expect(code(await D().fileForOwner(CAND, id))).toBe('forbidden');
    expect(code(await D().fileForOwner(HR, id))).toBe('forbidden');
    expect(code(await D().fileForOwner(SYS, id))).toBe('forbidden');
    expect(code(await D().fileForOwner(PANEL, id))).toBe('forbidden');
    expect(code(await D().fileForOwner(EMP, 'nope'))).toBe('not_found');
  });

  it('does not serve a replaced document', async () => {
    const r = await nidUpload();
    await nidUpload({ nidNumber: '1987654321099' });
    expect(code(await D().fileForOwner(EMP, r.ok ? r.value.id : ''))).toBe('not_found');
  });

  it('cannot decrypt with another key', async () => {
    await nidUpload();
    const [file] = await x.rows(sql`SELECT bytes FROM storage.files`);
    expect(() => decryptBytes(file!.bytes as Buffer, Buffer.alloc(32, 8).toString('base64'))).toThrow();
  });
});
