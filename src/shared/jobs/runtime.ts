import { PgBoss, type Job, type JobWithMetadata } from 'pg-boss';
import type { Db, Tx } from '@/shared/db/client';
import { withTx } from '@/shared/db/client';
import { logger } from '@/shared/observability/logger';
import { runWithContext } from '@/shared/observability/request-context';
import type { DomainEvent } from './events';
import { processedEvents } from './schema';
import { txExecutor } from './tx-executor';

export type HandlerFn = (event: DomainEvent, tx: Tx) => Promise<void>;
export type CronFn = (firedAt: Date, tx: Tx) => Promise<void>;
export type HandlerOptions = {
  retryLimit?: number;
  retryDelay?: number;
  retryBackoff?: boolean;
  concurrency?: number;
};

export interface EventPublisher {
  /** Enqueues one job per handler registered for `event.type`, on the caller's transaction. */
  publish(tx: Tx, event: DomainEvent, opts?: { startAfter?: Date }): Promise<void>;
}

export interface JobsRuntime {
  publisher: EventPublisher;
  registerHandler(name: string, eventType: string | string[], fn: HandlerFn, opts?: HandlerOptions): void;
  /**
   * Runs `fn` once per cron tick across all workers (pg-boss claims each tick). `firedAt` is when the tick's
   * job was created. At-least-once: `fn` must be idempotent.
   */
  registerCron(name: string, cron: string, tz: string, fn: CronFn): void;
  onDeadLetter(name: string, fn: (event: DomainEvent) => Promise<void>): void;
  /** Runs one handler for one event with idempotency (what the worker calls per job). */
  deliver(name: string, event: DomainEvent): Promise<void>;
  start(opts: { worker: boolean }): Promise<void>;
  stop(): Promise<void>;
}

type Handler = { name: string; eventTypes: string[]; fn: HandlerFn; opts: Required<HandlerOptions> };

const DEFAULTS: Required<HandlerOptions> = {
  retryLimit: 5,
  retryDelay: 30,
  retryBackoff: true,
  concurrency: 1,
};
const dlq = (name: string) => `${name}.dlq`;

export function createJobsRuntime(deps: {
  db: Db;
  connectionString: string;
  pollingIntervalSeconds?: number;
  /** How often pg-boss looks for due cron ticks (1 to 45, default 30). */
  cronMonitorIntervalSeconds?: number;
}): JobsRuntime {
  const boss = new PgBoss({
    connectionString: deps.connectionString,
    max: 5,
    migrate: false,
    createSchema: false,
    schedule: true,
    ...(deps.cronMonitorIntervalSeconds
      ? { cronMonitorIntervalSeconds: deps.cronMonitorIntervalSeconds }
      : {}),
  });
  boss.on('error', (e) => logger.error({ err: e }, 'pg-boss error'));
  const handlers = new Map<string, Handler>();
  const deadLetterFns = new Map<string, (event: DomainEvent) => Promise<void>>();
  const crons = new Map<string, { cron: string; tz: string; fn: CronFn }>();
  let started = false;

  const byType = (type: string) => [...handlers.values()].filter((h) => h.eventTypes.includes(type));

  async function deliver(name: string, event: DomainEvent): Promise<void> {
    const h = handlers.get(name);
    if (!h) throw new Error(`No handler registered as ${name}`);
    await runWithContext({ correlationId: event.correlationId }, () =>
      withTx(deps.db, async (tx) => {
        const fresh = await tx
          .insert(processedEvents)
          .values({ eventId: event.id, handler: name })
          .onConflictDoNothing()
          .returning({ eventId: processedEvents.eventId });
        if (fresh.length === 0) return;
        await h.fn(event, tx);
      }),
    );
  }

  return {
    publisher: {
      async publish(tx, event, opts) {
        const db = txExecutor(tx);
        for (const h of byType(event.type)) {
          await boss.send(h.name, event, {
            db,
            ...(opts?.startAfter ? { startAfter: opts.startAfter } : {}),
          });
        }
      },
    },
    registerHandler(name, eventType, fn, opts) {
      if (started) throw new Error('Register handlers before start()');
      handlers.set(name, { name, eventTypes: [eventType].flat(), fn, opts: { ...DEFAULTS, ...opts } });
    },
    registerCron(name, cron, tz, fn) {
      if (started) throw new Error('Register crons before start()');
      crons.set(name, { cron, tz, fn });
    },
    onDeadLetter(name, fn) {
      deadLetterFns.set(name, fn);
    },
    deliver,
    async start({ worker }) {
      await boss.start();
      for (const h of handlers.values()) {
        await boss.createQueue(dlq(h.name));
        await boss.createQueue(h.name, {
          retryLimit: h.opts.retryLimit,
          retryDelay: h.opts.retryDelay,
          retryBackoff: h.opts.retryBackoff,
          deadLetter: dlq(h.name),
        });
      }
      for (const [name, c] of crons) {
        await boss.createQueue(name, { retryLimit: DEFAULTS.retryLimit, retryDelay: DEFAULTS.retryDelay });
        await boss.schedule(name, c.cron, null, { tz: c.tz });
      }
      started = true;
      if (!worker) return;
      const pollingIntervalSeconds = deps.pollingIntervalSeconds ?? 2;
      for (const [name, c] of crons) {
        await boss.work(
          name,
          { batchSize: 1, pollingIntervalSeconds, includeMetadata: true },
          async ([job]: JobWithMetadata[]) => {
            if (!job) return;
            try {
              await runWithContext({ correlationId: `cron:${name}:${job.id}` }, () =>
                withTx(deps.db, (tx) => c.fn(job.createdOn, tx)),
              );
            } catch (err) {
              logger.warn({ cron: name, err }, 'cron failed; pg-boss will retry');
              throw err;
            }
          },
        );
      }
      for (const h of handlers.values()) {
        await boss.work<DomainEvent>(
          h.name,
          { localConcurrency: h.opts.concurrency, batchSize: 1, pollingIntervalSeconds },
          async ([job]: Job<DomainEvent>[]) => {
            if (!job) return;
            try {
              await deliver(h.name, job.data);
            } catch (err) {
              // pg-boss retries silently; without this a failing handler leaves no trace in the logs.
              logger.warn({ handler: h.name, eventId: job.data.id, err }, 'job failed; pg-boss will retry');
              throw err;
            }
          },
        );
        const onDead = deadLetterFns.get(h.name);
        await boss.work<DomainEvent>(dlq(h.name), { batchSize: 1, pollingIntervalSeconds }, async ([job]) => {
          if (!job) return;
          logger.error(
            { handler: h.name, eventId: job.data.id, eventType: job.data.type },
            'job dead-lettered',
          );
          if (onDead) await onDead(job.data);
        });
      }
    },
    async stop() {
      await boss.stop({ graceful: true, timeout: 5000 });
    },
  };
}
