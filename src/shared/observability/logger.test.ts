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
