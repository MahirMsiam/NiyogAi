import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import { fixedClock, SYSTEM } from '@/shared/kernel';
import { withTx } from '@/shared/db/client';
import { logger } from '@/shared/observability/logger';
import { startTestDb, type TestDb } from '../../../tests/helpers/db';
import { eventually, wait } from '../../../tests/helpers/eventually';
import { createJobsRuntime, makeEvent, type DomainEvent, type JobsRuntime } from './index';

let t: TestDb;
let rt: JobsRuntime | undefined;
const clock = fixedClock('2026-11-27T10:00:00.000Z');

beforeAll(async () => {
  t = await startTestDb();
});
afterAll(async () => t?.stop());
afterEach(async () => {
  await rt?.stop();
  rt = undefined;
});

const newRuntime = () =>
  createJobsRuntime({ db: t.db, connectionString: t.appUrl, pollingIntervalSeconds: 0.5 });

const newCronRuntime = () =>
  createJobsRuntime({
    db: t.db,
    connectionString: t.appUrl,
    pollingIntervalSeconds: 0.5,
    cronMonitorIntervalSeconds: 2,
  });

describe('jobs runtime', () => {
  it('event published in a committed tx is handled once', async () => {
    rt = newRuntime();
    const seen: string[] = [];
    rt.registerHandler('test.counter', 'thing.happened', async (e) => {
      seen.push(e.id);
    });
    await rt.start({ worker: true });
    const event = makeEvent('thing.happened', SYSTEM, { n: 1 }, clock);
    await withTx(t.db, (tx) => rt!.publisher.publish(tx, event));
    await eventually(() => expect(seen).toEqual([event.id]));
    await wait(1500);
    expect(seen).toEqual([event.id]);
  });

  it('event published in a rolled-back tx is never handled', async () => {
    rt = newRuntime();
    const seen: string[] = [];
    rt.registerHandler('test.rollback', 'thing.rolledback', async (e) => {
      seen.push(e.id);
    });
    await rt.start({ worker: true });
    await expect(
      withTx(t.db, async (tx) => {
        await rt!.publisher.publish(tx, makeEvent('thing.rolledback', SYSTEM, {}, clock));
        throw new Error('rollback');
      }),
    ).rejects.toThrow('rollback');
    await wait(2000);
    expect(seen).toEqual([]);
    const jobs = await t.db.execute(
      sql`SELECT count(*)::int AS n FROM pgboss.job WHERE name = 'test.rollback'`,
    );
    expect(jobs.rows[0]!.n).toBe(0);
  });

  it('redelivered event is skipped by idempotency', async () => {
    rt = newRuntime();
    let effects = 0;
    rt.registerHandler('test.idem', 'thing.idem', async () => {
      effects += 1;
    });
    const event = makeEvent('thing.idem', SYSTEM, {}, clock);
    await rt.deliver('test.idem', event);
    await rt.deliver('test.idem', event);
    expect(effects).toBe(1);
  });

  it('a handler effect and its idempotency mark commit together', async () => {
    rt = newRuntime();
    let calls = 0;
    rt.registerHandler('test.atomic', 'thing.atomic', async () => {
      calls += 1;
      if (calls === 1) throw new Error('first attempt fails');
    });
    const event = makeEvent('thing.atomic', SYSTEM, {}, clock);
    await expect(rt.deliver('test.atomic', event)).rejects.toThrow('first attempt fails');
    await rt.deliver('test.atomic', event);
    expect(calls).toBe(2);
  });

  it('failing handler retries then dead-letters', async () => {
    rt = newRuntime();
    let attempts = 0;
    const dead: DomainEvent[] = [];
    rt.registerHandler(
      'test.fail',
      'thing.fails',
      async () => {
        attempts += 1;
        throw new Error('always fails');
      },
      { retryLimit: 2, retryDelay: 0, retryBackoff: false },
    );
    rt.onDeadLetter('test.fail', async (e) => {
      dead.push(e);
    });
    await rt.start({ worker: true });
    const event = makeEvent('thing.fails', SYSTEM, { k: 'v' }, clock);
    await withTx(t.db, (tx) => rt!.publisher.publish(tx, event));
    await eventually(() => expect(dead.map((d) => d.id)).toEqual([event.id]), 30_000);
    expect(attempts).toBe(3);
  });

  it('publishing an event with no handlers is a no-op', async () => {
    rt = newRuntime();
    await rt.start({ worker: false });
    await withTx(t.db, (tx) => rt!.publisher.publish(tx, makeEvent('nobody.listens', SYSTEM, {}, clock)));
  });

  it('a cron fires once per tick even with two workers, and one that fails is logged', async () => {
    rt = newCronRuntime();
    const other = newCronRuntime();
    const fired: Date[] = [];
    const register = (r: JobsRuntime) =>
      r.registerCron('test.cron', '* * * * *', 'Asia/Dhaka', async (firedAt, tx) => {
        await tx.execute(sql`SELECT 1`);
        fired.push(firedAt);
      });
    register(rt);
    register(other);
    // Here because waiting for a second tick would cost another minute.
    const failure = new Error('statement timeout');
    rt.registerCron('test.cron-fail', '* * * * *', 'Asia/Dhaka', async () => {
      throw failure;
    });
    const warn = vi.spyOn(logger, 'warn');
    try {
      await rt.start({ worker: true });
      await other.start({ worker: true });
      await eventually(() => expect(fired.length).toBeGreaterThan(0), 100_000);
      await wait(4000);
      const ticks = fired.map((d) => Math.floor(d.getTime() / 60_000));
      expect(new Set(ticks).size).toBe(ticks.length);
      await eventually(
        () =>
          expect(warn).toHaveBeenCalledWith(
            { cron: 'test.cron-fail', err: failure },
            'cron failed; pg-boss will retry',
          ),
        10_000,
      );
    } finally {
      warn.mockRestore();
      await other.stop();
    }
  }, 130_000);
});
