import { describe, expect, it } from 'vitest';
import { leaksBank } from './leak-check';
import type { FeedbackReport } from './template-report';

const report = (over: Partial<FeedbackReport> = {}): FeedbackReport => ({
  summary: 'Thank you.',
  strengths: ['Clear writing'],
  improvements: [{ area: 'Detail', action: 'Add examples' }],
  practiceSuggestions: ['Practise aloud'],
  language: 'en',
  source: 'ai',
  ...over,
});

const cases = {
  en: {
    bank: 'A client says her husband must never find out about the visit.',
    eight: 'Remember: a client says her husband must never find this.',
    seven: 'Remember: a client says her husband must never learn this.',
  },
  bn: {
    bank: 'একজন সেবাগ্রহীতা বললেন যে তাঁর স্বামী যেন কখনো এই কথা জানতে না পারেন।',
    eight: 'মনে রাখুন, একজন সেবাগ্রহীতা বললেন যে তাঁর স্বামী যেন কখনো সব জানেন।',
    seven: 'মনে রাখুন, একজন সেবাগ্রহীতা বললেন যে তাঁর স্বামী যেন সব জানেন।',
  },
};

describe('feedback leak check', () => {
  it.each(Object.entries(cases))('detects 8 shared words but not 7 (%s)', (_, c) => {
    expect(leaksBank(report({ summary: c.eight }), [c.bank])).toBe(true);
    expect(leaksBank(report({ summary: c.seven }), [c.bank])).toBe(false);
  });

  it('ignores case, punctuation, apostrophe style and zero-width joiners', () => {
    const bank = ['You must have been very worried about this, weren’t you?'];
    const summary = "YOU MUST — have been: very worried... about this; WEREN'T you";
    expect(leaksBank(report({ summary }), bank)).toBe(true);
    const bn = cases.bn.eight.replace('সেবাগ্রহীতা', 'সেবা\u200Cগ্রহীতা').replaceAll(' ', ', ');
    expect(leaksBank(report({ summary: bn }), [cases.bn.bank])).toBe(true);
  });

  it('treats Bangla and ASCII digits as the same', () => {
    const bank = 'শিশুর বয়স ৫ বছর হলে তাকে ১২ মাসে ২ বার';
    const summary = 'শিশুর বয়স 5 বছর হলে তাকে 12 মাসে 2 বার';
    expect(leaksBank(report({ summary }), [bank])).toBe(true);
    expect(leaksBank(report({ summary: bank }), [summary])).toBe(true);
  });

  it('ignores compatibility forms, format characters and other apostrophes', () => {
    const bank = ["we can't say it isn't theirs or wasn't ours today"];
    const summary = 'ｗｅ can\u2018t sa\u00ADy it isn\u02BCt the\u200Birs or wasn\uFF07t ours today';
    expect(leaksBank(report({ summary }), bank)).toBe(true);
  });

  it('checks every text field', () => {
    const leak = cases.en.bank;
    const fields: Partial<FeedbackReport>[] = [
      { summary: leak },
      { strengths: ['fine', leak] },
      { improvements: [{ area: leak, action: 'fine' }] },
      { improvements: [{ area: 'fine', action: leak }] },
      { practiceSuggestions: ['fine', leak] },
    ];
    for (const field of fields) expect(leaksBank(report(field), [leak])).toBe(true);
  });

  it('does not join words across fields or bank items', () => {
    const split = report({ strengths: ['a client says her', 'husband must never find'] });
    expect(leaksBank(split, [cases.en.bank])).toBe(false);
    const whole = report({ summary: cases.en.bank });
    expect(leaksBank(whole, ['A client says her', 'husband must never find out'])).toBe(false);
  });
});
