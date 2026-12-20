import { describe, expect, it } from 'vitest';
import type { ActorType } from '@/shared/kernel';
import { APPLICATION_STATUSES, TERMINAL_STATUSES } from './status';
import { decideTransition, TRANSITIONS } from './transitions';

const actor = (type: ActorType) => ({ type, id: null });
const code = (r: ReturnType<typeof decideTransition>) => (r.ok ? r.value : r.error.code);

describe('UNIT-PIPE-SM', () => {
  it.each(TRANSITIONS)('$from --$event--> $to', (t) => {
    for (const a of t.actors) expect(code(decideTransition(t.from, t.event, actor(a)))).toBe(t.to);
  });

  // Written out by hand from 03 §B.3 so a wrong table cannot agree with itself.
  const HUMAN = [
    'screen_review>assessment_invited',
    'screen_review>declined',
    'assessment_review>viva_invited',
    'assessment_review>declined',
    'viva_scheduled>viva_completed',
    'viva_scheduled>lapsed',
    'viva_completed>selected',
    'viva_completed>not_selected',
    'declined>assessment_invited',
    'declined>viva_invited',
    'lapsed>viva_invited',
    'offered>selected',
  ];

  it('every HUMAN transition rejects every other actor with human_decision_required', () => {
    const rows = TRANSITIONS.filter((t) => t.actors.length === 1 && t.actors[0] === 'human');
    expect(rows.map((t) => `${t.from}>${t.to}`).sort()).toEqual([...HUMAN].sort());
    for (const t of rows)
      for (const a of ['system', 'ai', 'candidate'] as const)
        expect(code(decideTransition(t.from, t.event, actor(a)))).toBe('human_decision_required');
  });

  it('withdraw_offer is human only', () => {
    for (const a of ['system', 'ai', 'candidate'] as const)
      expect(code(decideTransition('offered', 'withdraw_offer', actor(a)))).toBe('human_decision_required');
    expect(code(decideTransition('offered', 'withdraw_offer', actor('human')))).toBe('selected');
  });

  it('no transition allows ai', () => {
    expect(TRANSITIONS.filter((t) => t.actors.includes('ai'))).toEqual([]);
  });

  it('a non-human actor that is not listed is forbidden', () => {
    expect(code(decideTransition('submitted', 'start_screening', actor('candidate')))).toBe('forbidden');
    expect(code(decideTransition('screening', 'screen_advance', actor('ai')))).toBe('forbidden');
  });

  it('an event that is not valid from this status gives conflict', () => {
    expect(code(decideTransition('submitted', 'review_advance', actor('human')))).toBe('conflict');
  });

  it('withdraw is allowed from every non-terminal status only', () => {
    for (const s of APPLICATION_STATUSES) {
      const r = code(decideTransition(s, 'withdraw', actor('candidate')));
      expect(r).toBe(TERMINAL_STATUSES.includes(s) ? 'conflict' : 'withdrawn');
    }
  });
});
