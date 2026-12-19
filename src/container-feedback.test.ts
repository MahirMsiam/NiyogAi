import { describe, expect, it } from 'vitest';
import { DomainError, err, ok, type Result } from '@/shared/kernel';
import { composeFeedback } from './container-feedback';

const NF = err(new DomainError('not_found', 'x'));
const early = new Date('2026-12-01T00:00:00Z');
const late = new Date('2026-12-02T00:00:00Z');
const declined = { stage: 'screening', report: { summary: 'd' }, createdAt: early };
const viva = { kind: 'not_selected', report: { kind: 'not_selected' }, createdAt: late };
const src = (r: unknown) => ({ getForUser: async () => r as Result<never> });
const run = (d: unknown, v: unknown) =>
  composeFeedback(src(d) as never, src(v) as never).getForUser('u', 'a');

describe('composeFeedback', () => {
  it('both not_found -> not_found', async () => {
    const r = await run(NF, NF);
    expect(!r.ok && r.error.code).toBe('not_found');
  });
  it('only declined -> kind declined', async () => {
    const r = await run(ok(declined), NF);
    expect(r.ok && r.value.kind).toBe('declined');
  });
  it('only viva -> its kind', async () => {
    const r = await run(NF, ok(viva));
    expect(r.ok && r.value.kind).toBe('not_selected');
  });
  it('both -> the newer one', async () => {
    const r = await run(ok(declined), ok(viva));
    expect(r.ok && r.value.kind).toBe('not_selected');
    const r2 = await run(ok({ ...declined, createdAt: new Date('2026-12-03T00:00:00Z') }), ok(viva));
    expect(r2.ok && r2.value.kind).toBe('declined');
  });
  it('another error is never hidden by the other source', async () => {
    const boom = err(new DomainError('rate_limited', 'x'));
    for (const [d, v] of [
      [boom, ok(viva)],
      [ok(declined), boom],
    ]) {
      const r = await run(d, v);
      expect(!r.ok && r.error.code).toBe('rate_limited');
    }
  });
});
