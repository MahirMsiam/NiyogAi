import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedClock, newId } from '@/shared/kernel';
import { startTestDb, type TestDb } from '../../../tests/helpers/db';
import { createIdempotency } from './idempotency';

let t: TestDb;
const clock = fixedClock('2026-12-23T06:00:00.000Z');
beforeAll(async () => {
  t = await startTestDb();
});
afterAll(() => t?.stop());

/** A command that counts its runs and finishes only after the other callers have arrived. */
function command(status = 200) {
  const state = { runs: 0 };
  const fn = async () => {
    state.runs += 1;
    await new Promise((r) => setTimeout(r, 100));
    return Response.json({ run: state.runs }, { status });
  };
  return { state, fn };
}

describe('idempotency: simultaneous requests', () => {
  it('runs the command once for the same user and key, and every caller can read the answer', async () => {
    const idempotent = createIdempotency(t.db, clock);
    const { state, fn } = command();
    const user = newId();
    const all = await Promise.all([1, 2, 3].map(() => idempotent('POST /x k', user, fn)));
    expect(state.runs).toBe(1);
    expect(await Promise.all(all.map((r) => r.json()))).toEqual([{ run: 1 }, { run: 1 }, { run: 1 }]);
    expect(await (await idempotent('POST /x k', user, fn)).json()).toEqual({ run: 1 }); // stored replay
  });

  it('never joins another user or another key', async () => {
    const idempotent = createIdempotency(t.db, clock);
    const { state, fn } = command();
    const user = newId();
    await Promise.all([
      idempotent('POST /x k', user, fn),
      idempotent('POST /x k', newId(), fn),
      idempotent('POST /x k2', user, fn),
    ]);
    expect(state.runs).toBe(3);
  });

  it('shares a failure with the callers that were waiting, and stores nothing', async () => {
    const idempotent = createIdempotency(t.db, clock);
    const { state, fn } = command(409);
    const user = newId();
    const all = await Promise.all([1, 2].map(() => idempotent('POST /x k', user, fn)));
    expect(all.map((r) => r.status)).toEqual([409, 409]);
    expect(state.runs).toBe(1);
    await idempotent('POST /x k', user, fn);
    expect(state.runs).toBe(2);
  });

  it('lets a later request run again after a failure or a throw', async () => {
    const idempotent = createIdempotency(t.db, clock);
    const user = newId();
    const failed = command(409);
    await idempotent('POST /x k', user, failed.fn);
    await idempotent('POST /x k', user, failed.fn);
    expect(failed.state.runs).toBe(2);
    const boom = () => Promise.reject(new Error('boom'));
    await expect(idempotent('POST /x k', user, boom)).rejects.toThrow('boom');
    expect((await idempotent('POST /x k', user, command().fn)).status).toBe(200);
  });
});
