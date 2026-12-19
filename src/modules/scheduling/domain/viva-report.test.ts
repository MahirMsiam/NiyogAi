import { describe, expect, expectTypeOf, it } from 'vitest';
import { LOCALES } from '@/shared/kernel';
import { VIVA_CRITERIA } from './rubric';
import {
  bandOf,
  buildLapsed,
  buildNotSelected,
  lapseStepOf,
  type LapseStep,
  type NotSelectedInput,
} from './viva-report';

const AVG = { knowledge: 4.5, communication: 3.2, problem_solving: 2.0, role_fit: 3.0 };
const STEPS: LapseStep[] = ['assessment', 'viva_booking', 'viva_attendance'];
const BANGLA = /[\u0980-\u09FF]/;
const DIGIT = /[0-9\u09E6-\u09EF]/;

describe('bandOf', () => {
  it('splits at 4.0 and 3.0', () => {
    expect(bandOf(4.0)).toBe('strong');
    expect(bandOf(3.9)).toBe('ok');
    expect(bandOf(3.0)).toBe('ok');
    expect(bandOf(2.9)).toBe('to_improve');
    expect(bandOf(0)).toBe('to_improve');
    expect(bandOf(5)).toBe('strong');
  });
});

describe.each(LOCALES)('buildNotSelected (%s)', (language) => {
  const report = buildNotSelected({ language, averages: AVG });
  if (report.kind !== 'not_selected') throw new Error('wrong kind');

  it('lists the four criteria in rubric order with their bands', () => {
    expect(report.criteria.map((c) => c.criterion)).toEqual([...VIVA_CRITERIA]);
    expect(report.criteria.map((c) => c.band)).toEqual(['strong', 'ok', 'to_improve', 'ok']);
    expect(report.language).toBe(language);
    expect(report.opening).not.toBe('');
    expect(report.closing).not.toBe('');
    for (const c of report.criteria) expect(c.text).not.toBe('');
  });

  it('writes a different sentence for each band', () => {
    const texts = [5, 3.5, 1].map((n) => {
      const r = buildNotSelected({ language, averages: { ...AVG, knowledge: n } });
      return r.kind === 'not_selected' ? r.criteria[0]!.text : '';
    });
    expect(new Set(texts).size).toBe(3);
  });

  it('uses Bangla script exactly when the language is bn', () => {
    expect(BANGLA.test(JSON.stringify(report))).toBe(language === 'bn');
  });

  it('F1: contains no digit at all', () => {
    expect(DIGIT.test(JSON.stringify(report))).toBe(false);
  });

  it('gives no criterion lines without sheets', () => {
    const r = buildNotSelected({ language, averages: null });
    expect(r).toMatchObject({ kind: 'not_selected', criteria: [] });
    expect(r.kind === 'not_selected' && r.opening && r.closing).toBeTruthy();
  });

  it('F1: ignores extra fields on the input', () => {
    const input = {
      language,
      averages: AVG,
      comment: 'SENTINEL-COMMENT-9f3',
      memberName: 'SENTINEL-NAME-Rahela',
    } as unknown as NotSelectedInput;
    const out = JSON.stringify(buildNotSelected(input));
    expect(out).not.toContain('SENTINEL-COMMENT-9f3');
    expect(out).not.toContain('SENTINEL-NAME-Rahela');
  });
});

describe('F1 input type', () => {
  it('has only a language and the averages', () => {
    expectTypeOf<keyof NotSelectedInput>().toEqualTypeOf<'language' | 'averages'>();
  });
});

describe.each(LOCALES)('buildLapsed (%s)', (language) => {
  it('writes a different notice for each step, without digits', () => {
    const notices = STEPS.map((step) => {
      const r = buildLapsed({ language, step });
      expect(r).toMatchObject({ kind: 'lapsed', language, step });
      expect(DIGIT.test(JSON.stringify(r))).toBe(false);
      return r.kind === 'lapsed' ? r.notice : '';
    });
    expect(new Set(notices).size).toBe(3);
  });
});

describe('lapseStepOf', () => {
  it('maps the three lapsing events', () => {
    expect(lapseStepOf('lapse_assessment')).toBe('assessment');
    expect(lapseStepOf('lapse_viva_booking')).toBe('viva_booking');
    expect(lapseStepOf('record_no_show')).toBe('viva_attendance');
    expect(lapseStepOf('withdraw')).toBeNull();
  });
});

describe('English copy', () => {
  it('matches the pinned sentences', () => {
    const r = buildNotSelected({ language: 'en', averages: AVG });
    expect(r).toEqual({
      kind: 'not_selected',
      language: 'en',
      opening:
        'Thank you for coming to your viva. The panel looked at four areas. This is how they saw each one.',
      criteria: [
        { criterion: 'knowledge', band: 'strong', text: 'You showed strong knowledge.' },
        { criterion: 'communication', band: 'ok', text: 'Your communication was fair, with room to grow.' },
        {
          criterion: 'problem_solving',
          band: 'to_improve',
          text: 'Problem solving is the area to work on most.',
        },
        { criterion: 'role_fit', band: 'ok', text: 'Your fit with the role was fair, with room to grow.' },
      ],
      closing:
        'We could not offer you the position this time. We hope this helps you prepare, and we would be glad to see you apply again.',
    });
    const notice = (step: LapseStep) => {
      const l = buildLapsed({ language: 'en', step });
      return l.kind === 'lapsed' ? l.notice : '';
    };
    expect(notice('assessment')).toBe(
      'You did not start your online assessment before the window closed, so your application has ended.',
    );
    expect(notice('viva_booking')).toBe(
      'You did not book a viva time before the booking window closed, so your application has ended.',
    );
    expect(notice('viva_attendance')).toBe(
      'You did not attend your booked viva, so your application has ended.',
    );
  });
});
