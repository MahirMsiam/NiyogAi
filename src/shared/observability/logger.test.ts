import { describe, expect, it } from 'vitest';
import { Writable } from 'node:stream';
import { createLogger } from './logger';
import { getCorrelationId, runWithContext } from './request-context';

function capture() {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk, _enc, cb) {
      lines.push(String(chunk));
      cb();
    },
  });
  return { lines, stream };
}

describe('logger', () => {
  it('redacts message content, answers, queries and transcripts but not an error message', () => {
    const { lines, stream } = capture();
    const log = createLogger(stream);
    log.info(
      {
        chunk: { content: 'POLICY-BODY' },
        reply: { answer: 'ANSWER-TEXT' },
        search: { query: 'QUERY-TEXT' },
        practice: { transcript: 'SPOKEN-TEXT' },
      },
      'asked',
    );
    log.error({ err: new Error('plain failure') }, 'failed');
    const out = lines.join('');
    for (const secret of ['POLICY-BODY', 'ANSWER-TEXT', 'QUERY-TEXT', 'SPOKEN-TEXT'])
      expect(out).not.toContain(secret);
    expect(out).toContain('plain failure');
  });

  it('redacts email and cvText', () => {
    const { lines, stream } = capture();
    const log = createLogger(stream);
    log.info({ user: { email: 'rahim@example.test' }, data: { cvText: 'secret cv' } }, 'hello');
    const out = lines.join('');
    expect(out).not.toContain('rahim@example.test');
    expect(out).not.toContain('secret cv');
    expect(out).toContain('[Redacted]');
  });

  it('redacts authorization and cookie headers', () => {
    const { lines, stream } = capture();
    createLogger(stream).info({ req: { headers: { authorization: 'Bearer abc', cookie: 's=1' } } });
    expect(lines.join('')).not.toMatch(/Bearer abc|s=1/);
  });

  it('keeps query parameters and row values out of logged database errors', () => {
    const { lines, stream } = capture();
    const message = 'Failed query: insert into candidates values ($1, $2)\nparams: Rahim Uddin,01712345678';
    const cause = Object.assign(new Error('violates check constraint'), {
      detail: 'Failing row contains (Rahim Uddin).',
    });
    const err = Object.assign(new Error(message, { cause }), { params: ['Rahim Uddin', '01712345678'] });
    createLogger(stream).error({ err }, 'unhandled route error');
    const out = lines.join('');
    expect(out).not.toMatch(/Rahim|01712345678/);
    expect(out).toContain('Failed query: insert into candidates');
    expect(out).toContain('violates check constraint');
    expect(out).toContain('logger.test.ts');
  });

  it('adds the correlation id from the request context', () => {
    const { lines, stream } = capture();
    const log = createLogger(stream);
    runWithContext({ correlationId: 'req-123' }, () => log.info('inside'));
    expect(JSON.parse(lines[0]!).correlationId).toBe('req-123');
  });

  it('getCorrelationId outside a context returns a fresh id', () => {
    expect(getCorrelationId()).toMatch(/^[0-9a-f-]{36}$/);
  });
});
