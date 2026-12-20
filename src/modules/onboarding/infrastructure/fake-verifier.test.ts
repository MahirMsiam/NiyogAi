import { describe, expect, it } from 'vitest';
import { createFakeVerifier, SEEDED_MISMATCH_NIDS, SEEDED_MISMATCH_TITLES } from './fake-verifier';

const v = createFakeVerifier();
const pdf = Buffer.from(`%PDF-1.4\n${'x'.repeat(100)}\n%%EOF`);
const png = Buffer.alloc(200);

describe('FakeVerifier', () => {
  it('matches a well-formed NID', async () => {
    expect(
      await v.verify({
        type: 'nid',
        claim: {},
        fileBytes: pdf,
        mime: 'application/pdf',
        nidNumber: '1987654321098',
      }),
    ).toEqual({ outcome: 'match', reason: 'nid_ok' });
  });
  it('flags every seeded number as a mismatch', async () => {
    for (const nidNumber of SEEDED_MISMATCH_NIDS)
      expect(
        (await v.verify({ type: 'nid', claim: {}, fileBytes: pdf, mime: 'application/pdf', nidNumber }))
          .outcome,
      ).toBe('mismatch');
  });
  it('cannot read an empty PDF, whatever it claims', async () => {
    const empty = Buffer.from('%PDF-1.4\n%%EOF\n');
    for (const type of ['nid', 'certificate'] as const)
      expect(
        (
          await v.verify({
            type,
            claim: { title: 'BSc' },
            fileBytes: empty,
            mime: 'application/pdf',
            nidNumber: '1987654321098',
          })
        ).outcome,
      ).toBe('unreadable');
  });
  it('cannot read an NID with no number', async () => {
    expect(
      (await v.verify({ type: 'nid', claim: {}, fileBytes: pdf, mime: 'application/pdf' })).outcome,
    ).toBe('unreadable');
  });
  it('matches a certificate unless its title is seeded (any case, any spacing at the ends)', async () => {
    const run = (title: string) =>
      v.verify({ type: 'certificate', claim: { title }, fileBytes: png, mime: 'image/png' });
    expect((await run('BSc in Nursing')).outcome).toBe('match');
    for (const t of SEEDED_MISMATCH_TITLES)
      expect((await run(`  ${t.toUpperCase()} `)).outcome).toBe('mismatch');
  });
});
