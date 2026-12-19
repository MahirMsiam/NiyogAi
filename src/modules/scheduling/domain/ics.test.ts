import { describe, expect, it } from 'vitest';
import { buildIcs } from './ics';

const base = {
  uid: 'viva-1@niyogai',
  startsAt: new Date('2026-12-20T09:30:00Z'),
  endsAt: new Date('2026-12-20T10:00:00Z'),
  summary: 'Viva',
  location: 'Room 1',
  now: new Date('2026-12-19T01:02:03Z'),
};

describe('buildIcs', () => {
  it('emits a CRLF VCALENDAR with UTC stamps', () => {
    const out = buildIcs(base);
    expect(out.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
    expect(out.endsWith('END:VCALENDAR\r\n')).toBe(true);
    expect(out).toContain('DTSTAMP:20261219T010203Z\r\n');
    expect(out).toContain('DTSTART:20261220T093000Z\r\n');
    expect(out).toContain('DTEND:20261220T100000Z\r\n');
    expect(out).toContain('UID:viva-1@niyogai\r\n');
    expect(out.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
  });

  it('escapes text values', () => {
    const out = buildIcs({ ...base, summary: 'a,b;c\\d\ne' });
    expect(out).toContain('SUMMARY:a\\,b\\;c\\\\d\\ne\r\n');
  });

  it('folds long lines at 75 octets', () => {
    const out = buildIcs({ ...base, summary: 'é'.repeat(100) });
    for (const line of out.split('\r\n')) {
      expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75);
    }
    expect(out.replace(/\r\n /g, '')).toContain(`SUMMARY:${'é'.repeat(100)}`);
  });
});
