import { describe, expect, it } from 'vitest';
import { GUARDED_EVENTS } from './guards';
import { findTransition, TRANSITIONS, type TransitionEvent } from './transitions';

describe('GUARDED_EVENTS', () => {
  const vivaDecisions = TRANSITIONS.filter(
    (t) =>
      (['viva_completed', 'selected', 'not_selected'].includes(t.to) && t.event !== 'withdraw_offer') ||
      t.event === 'record_no_show',
  );

  it('covers every viva decision transition, and each is human-only', () => {
    expect(vivaDecisions.length).toBeGreaterThan(0);
    for (const t of vivaDecisions) {
      expect(t.actors, t.event).toEqual(['human']);
      expect(GUARDED_EVENTS, t.event).toContain(t.event);
    }
  });

  it('has exactly these eight events', () => {
    expect([...GUARDED_EVENTS].sort()).toEqual([
      'accept_offer',
      'complete_viva',
      'decline_offer',
      'record_no_show',
      'reject_candidate',
      'select_candidate',
      'send_offer',
      'withdraw_offer',
    ]);
  });

  it.each([
    ['send_offer', 'selected', 'offered', ['system']],
    ['accept_offer', 'offered', 'hired', ['candidate']],
    ['decline_offer', 'offered', 'offer_declined', ['candidate', 'system']],
    ['withdraw_offer', 'offered', 'selected', ['human']],
  ] as const)('%s is guarded and has exactly its actors', (event, from, to, actors) => {
    const t = findTransition(from, event as TransitionEvent);
    expect(t).toMatchObject({ from, to, event });
    expect(t?.actors).toEqual(actors);
    expect(GUARDED_EVENTS).toContain(event);
    expect(TRANSITIONS.filter((x) => x.event === event)).toHaveLength(1);
    expect(t?.requiresReason).toBe(event === 'withdraw_offer');
  });
});
