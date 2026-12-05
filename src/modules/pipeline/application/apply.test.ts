import { describe, expect, it } from 'vitest';
import { fixedClock } from '@/shared/kernel';
import { DOCX, FORM, PDF, PNG } from '../../../../tests/helpers/cv';
import { applyToJob, type ApplyDeps } from './apply';
import { checkCv, MAX_CV_BYTES } from './cv';
import { applicationForm, DISTRICTS } from './form';

const clock = fixedClock('2026-11-27T10:00:00.000Z');
const user = { id: 'u', email: 'r@candidate.test', role: 'candidate' as const };
const untouched = new Proxy({}, { get: () => assert() }) as never;
const assert = () => {
  throw new Error('nothing may be written for a rejected application');
};
const deps = {
  db: untouched,
  audit: untouched,
  publisher: untouched,
  notify: untouched,
  files: untouched,
  clock,
  jobs: {
    getJobForApplication: async () => ({
      jobPostingId: 'j',
      configVersionId: 'c',
      closesAt: new Date('2026-12-31T18:00:00Z'),
      titleBn: 'x',
      titleEn: 'x',
    }),
  },
} as unknown as ApplyDeps;

const apply = (over: { form?: object; bytes?: Uint8Array; fileName?: string; now?: string } = {}) =>
  applyToJob(deps)({
    user,
    jobSlug: 'mio',
    form: { ...FORM, ...over.form },
    cv: { bytes: over.bytes ?? PDF, fileName: over.fileName ?? 'cv.pdf' },
    now: new Date(over.now ?? '2026-11-27T10:00:00Z'),
  });
const failure = async (p: ReturnType<typeof apply>) => {
  const r = await p;
  return r.ok ? 'ok' : [r.error.code, r.error.details?.reason].filter(Boolean).join(':');
};

describe('UNIT-APP', () => {
  it('rejects a closed job, at closes_at exactly too', async () => {
    expect(await failure(apply({ now: '2026-12-31T18:00:00Z' }))).toBe('validation_failed:closed');
  });
  it('rejects a PNG renamed to .pdf', async () => {
    expect(await failure(apply({ bytes: PNG }))).toBe('validation_failed:cv_type');
  });
  it('rejects a PDF renamed to .docx', async () => {
    expect(await failure(apply({ fileName: 'cv.docx' }))).toBe('validation_failed:cv_type');
  });
  it('rejects 5 MB + 1 byte', async () => {
    const big = Buffer.concat([PDF, Buffer.alloc(MAX_CV_BYTES + 1 - PDF.length)]);
    expect(await failure(apply({ bytes: big }))).toBe('validation_failed:cv_size');
  });
  it('accepts a real PDF and a real DOCX signature', async () => {
    expect((await checkCv({ bytes: PDF, fileName: 'CV.PDF' })).ok).toBe(true);
    expect((await checkCv({ bytes: DOCX, fileName: 'cv.docx' })).ok).toBe(true);
  });
  it('rejects missing or unknown consent', async () => {
    expect(await failure(apply({ form: { consentVersion: undefined } }))).toBe('validation_failed');
    expect(await failure(apply({ form: { consentVersion: 'made-up' } }))).toBe('validation_failed');
  });
  it('validates phone, passing year and district', () => {
    const ok = (over: object) => applicationForm(clock.now()).safeParse({ ...FORM, ...over }).success;
    expect(ok({ phone: '01712345678' })).toBe(true);
    expect(ok({ phone: '+8801712345678' })).toBe(true);
    expect(ok({ phone: '0171234567' })).toBe(false);
    expect(ok({ passingYear: 2027 })).toBe(false);
    expect(ok({ district: 'Atlantis' })).toBe(false);
  });
  it('lists the 64 districts once each', () => {
    expect(new Set(DISTRICTS).size).toBe(64);
    expect(DISTRICTS).toHaveLength(64);
  });
});
