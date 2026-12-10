import { describe, expect, it } from 'vitest';
import { runRedactEval } from './runner';

describe('EVAL-REDACT', () => {
  const r = runRedactEval();
  it('covers 60 tagged CVs', () => expect(r.cvs).toBe(60));
  it('removes at least 98% of tagged tokens', () => {
    expect(r.rate, JSON.stringify(r.failures.slice(0, 10))).toBeGreaterThanOrEqual(0.98);
  });
  it('leaves no full name', () => expect(r.fullNamesLeft).toBe(0));
});
