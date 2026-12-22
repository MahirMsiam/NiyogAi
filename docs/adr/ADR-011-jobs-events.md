# ADR-011: pg-boss jobs and in-transaction event enqueue

**Status:** Accepted · **Date:** 2026-11-27 · **Verified 2026-11-27:** pg-boss 12 `send(..., { db })` on the Drizzle transaction's client; a rolled-back transaction leaves no job (test `event published in a rolled-back tx is never handled`). The outbox fallback was not needed. pg-boss's schema is created and upgraded by the migrator role in `runMigrations`; the app runs pg-boss with `migrate: false`.

## Context
Screening, scoring, transcription, emails, reminders and check-ins are asynchronous, must survive restarts, retry with backoff and never run twice harmfully.

## Decision drivers
No extra infrastructure ($0); atomic "state change + event"; retries, scheduling and dead-letter.

## Options considered
1. **pg-boss** (Postgres-backed queue), worker in the same process.
2. Redis + BullMQ.
3. A transactional outbox table polled by our own worker.

## Decision
Option 1. Domain events are enqueued as pg-boss jobs **inside the same transaction** as the state change, using pg-boss's per-call `db` executor option. **If the spike shows this isn't reliable, fall back to option 3** (an outbox table written in the transaction and relayed into pg-boss); module code depends only on an `EventPublisher` port, so the switch is local.
- Queues per handler (e.g. `evaluation.screen`, `notify.send`).
- Retry: 5 attempts, exponential backoff with jitter (base 30 s); then dead-letter → an HR/admin "stuck items" queue.
- Idempotency: each handler records `(event_id, handler)` in a `processed_events` table in the same transaction as its effect.
- Worker concurrency: 2 AI jobs at a time (protects free quotas and CPU), 5 for email.
- Scheduled jobs: reminders, check-ins (days 7/30/60/90), retention purge (daily), audit anchoring (daily), stuck-application detector (hourly), audit sampling (on stage completion), fairness check (hourly at minute 5, `trust.fairness-check`). A failing scheduled job is logged and retried.

## Reasons and trade-offs
- Option 2 needs a Redis host (another free tier to keep alive).
- Trade-off: Postgres load from polling, negligible at demo scale.

## Implications
- **Reliability:** at-least-once delivery + idempotent handlers = effectively once.
- **Performance:** AI jobs off the request path.

## Consequences and migration
Replaceable by a broker if modules are extracted (ADR-001).
