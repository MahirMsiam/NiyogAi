import { describe, expect, it } from 'vitest';
import { GUARDED_EVENTS } from '@/modules/pipeline/domain/guards';
import { decideTransition, TRANSITIONS } from '@/modules/pipeline/domain/transitions';
import { SYSTEM, type Actor } from '@/shared/kernel';

const VIVA_TARGETS = ['viva_scheduled', 'viva_completed', 'selected', 'not_selected'];
// withdraw_offer also lands on `selected` but belongs to onboarding, not the viva stage.
const OFFER_EVENTS: readonly string[] = ['send_offer', 'accept_offer', 'decline_offer', 'withdraw_offer'];
const rows = TRANSITIONS.filter(
  (t) =>
    (VIVA_TARGETS.includes(t.to) && t.event !== 'withdraw_offer') ||
    t.event === 'record_no_show' ||
    t.event === 'lapse_viva_booking',
);
const AI: Actor = { type: 'ai', id: null };
const CANDIDATE: Actor = { type: 'candidate', id: 'c1' } as Actor;
const HUMAN: Actor = { type: 'human', id: 'h1' };

describe('G4: the viva-stage transition table', () => {
  it('covers the expected events', () => {
    expect(rows.map((r) => r.event).sort()).toEqual(
      [
        'book_viva',
        'complete_viva',
        'lapse_viva_booking',
        'record_no_show',
        'reject_candidate',
        'select_candidate',
      ].sort(),
    );
  });

  it.each(rows.map((r) => [r.event, r] as const))('%s', (_e, r) => {
    expect(decideTransition(r.from, r.event, AI).ok).toBe(false);
    expect(decideTransition(r.from, r.event, SYSTEM).ok).toBe(r.event === 'lapse_viva_booking');
    expect(decideTransition(r.from, r.event, CANDIDATE).ok).toBe(r.event === 'book_viva');
    expect(decideTransition(r.from, r.event, HUMAN).ok).toBe(r.actors.includes('human'));
  });

  it('every human-only outcome event is guarded', () => {
    for (const r of rows.filter((x) => x.actors.every((a) => a === 'human')))
      expect(GUARDED_EVENTS).toContain(r.event);
    expect([...GUARDED_EVENTS].filter((e) => !OFFER_EVENTS.includes(e)).sort()).toEqual([
      'complete_viva',
      'record_no_show',
      'reject_candidate',
      'select_candidate',
    ]);
  });
});
