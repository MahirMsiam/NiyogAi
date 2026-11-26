import { describe, expect, it } from 'vitest';
import { DomainError, err, fixedClock, newId, ok } from './index';

describe('kernel', () => {
  it('fixedClock returns the same instant every time', () => {
    const c = fixedClock('2026-11-27T10:00:00.000Z');
    expect(c.now().toISOString()).toBe('2026-11-27T10:00:00.000Z');
    expect(c.now().getTime()).toBe(c.now().getTime());
  });

  it('fixedClock returns a fresh Date each call so callers cannot mutate it', () => {
    const c = fixedClock('2026-11-27T10:00:00.000Z');
    c.now().setFullYear(2000);
    expect(c.now().getUTCFullYear()).toBe(2026);
  });

  it('err() carries the error code', () => {
    const r = err(new DomainError('not_found', 'missing'));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('not_found');
  });

  it('ok() wraps a value', () => {
    expect(ok(3)).toEqual({ ok: true, value: 3 });
  });

  it('newId returns a v4 uuid', () => {
    expect(newId()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});
