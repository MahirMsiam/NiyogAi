import { describe, expect, it } from 'vitest';
import { GUARDED_EVENTS } from './guards';
import { TRANSITIONS } from './transitions';

describe('GUARDED_EVENTS', () => {
  const vivaDecisions = TRANSITIONS.filter(
    (t) => ['viva_completed', 'selected', 'not_selected'].includes(t.to) || t.event === 'record_no_show',
  );

  it('covers every viva decision transition, and each is human-only', () => {
    expect(vivaDecisions.length).toBeGreaterThan(0);
    for (const t of vivaDecisions) {
      expect(t.actors, t.event).toEqual(['human']);
      expect(GUARDED_EVENTS, t.event).toContain(t.event);
    }
  });

  it('has exactly those four events', () => {
    expect([...GUARDED_EVENTS].sort()).toEqual([
      'complete_viva',
      'record_no_show',
      'reject_candidate',
      'select_candidate',
    ]);
  });
});
