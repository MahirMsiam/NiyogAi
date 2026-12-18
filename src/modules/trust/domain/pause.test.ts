import { describe, expect, it } from 'vitest';
import { shouldPause, sinceLastLift } from './pause';

const mk = (agree: number, total: number) => Array.from({ length: total }, (_, i) => ({ agree: i < agree }));

describe('UNIT-PAUSE', () => {
  it('19 samples never pause, even all disagreeing', () => expect(shouldPause(mk(0, 19))).toBe(false));
  it('17/20 agreeing does not pause (0.85 is the floor)', () => expect(shouldPause(mk(17, 20))).toBe(false));
  it('16/20 agreeing pauses', () => expect(shouldPause(mk(16, 20))).toBe(true));
  it('20/20 does not pause', () => expect(shouldPause(mk(20, 20))).toBe(false));
  it('no samples does not pause', () => expect(shouldPause([])).toBe(false));
});

describe('UNIT-PAUSE D6', () => {
  const at = (s: string) => new Date(s);
  const old = Array.from({ length: 20 }, () => ({ agree: false, reviewedAt: at('2026-01-01') }));
  it('samples before the last lift are ignored', () => {
    expect(shouldPause(sinceLastLift(old, at('2026-02-01')))).toBe(false);
  });
  it('without a lift every sample counts', () => expect(sinceLastLift(old, null)).toHaveLength(20));
  it('samples after the lift count', () => {
    const fresh = Array.from({ length: 20 }, () => ({ agree: false, reviewedAt: at('2026-03-01') }));
    expect(shouldPause(sinceLastLift([...old, ...fresh], at('2026-02-01')))).toBe(true);
  });
});
