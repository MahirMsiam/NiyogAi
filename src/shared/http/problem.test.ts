import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { DomainError, err, ok } from '@/shared/kernel';
import { route } from './handler';
import { toProblem } from './problem';

describe('toProblem', () => {
  it('maps human_decision_required to 403 with code', async () => {
    const res = toProblem(new DomainError('human_decision_required', 'A person must decide'), 'cid-1');
    expect(res.status).toBe(403);
    expect(res.headers.get('content-type')).toBe('application/problem+json');
    const body = await res.json();
    expect(body).toMatchObject({
      type: 'about:blank',
      status: 403,
      code: 'human_decision_required',
      correlationId: 'cid-1',
    });
  });

  it.each([
    ['validation_failed', 400],
    ['unauthenticated', 401],
    ['forbidden', 403],
    ['not_found', 404],
    ['conflict_version', 409],
    ['conflict', 409],
    ['rate_limited', 429],
    ['quota_deferred', 202],
  ] as const)('maps %s to %i', (code, status) => {
    expect(toProblem(new DomainError(code, 'x'), 'c').status).toBe(status);
  });
});

describe('route', () => {
  it('returns 400 validation_failed with field errors for bad input', async () => {
    const h = route({ input: z.object({ n: z.number() }), handler: async (i) => ok(i) });
    const res = await h(new Request('http://x/api', { method: 'POST', body: JSON.stringify({ n: 'a' }) }));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe('validation_failed');
    expect(body.errors[0].path).toBe('n');
  });

  it('unexpected error returns 500 without stack', async () => {
    const h = route({
      handler: async () => {
        throw new Error('db exploded at secret.ts:12');
      },
    });
    const res = await h(new Request('http://x/api'));
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(text).not.toContain('secret.ts');
    expect(JSON.parse(text).code).toBe('internal');
  });

  it('maps a DomainError result to its problem response', async () => {
    const h = route({ handler: async () => err(new DomainError('not_found', 'nope')) });
    expect((await h(new Request('http://x/api'))).status).toBe(404);
  });

  it('returns the configured success status with JSON body', async () => {
    const h = route({ status: 201, handler: async () => ok({ id: 'a' }) });
    const res = await h(new Request('http://x/api'));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ id: 'a' });
  });
});
