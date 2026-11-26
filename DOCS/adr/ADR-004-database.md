# ADR-004: Single PostgreSQL, schema per module

**Status:** Accepted · **Date:** 2026-11-27

## Context
We need relational integrity (applications, bookings, offers), vector search (assistant), a job queue and file storage on a free tier.

## Decision drivers
$0; one backup target; transactional consistency; free managed hosting.

## Options considered
1. **PostgreSQL 17 + pgvector**, schema per module; pg-boss and files in the same DB.
2. Postgres + a separate vector DB + Redis queue + S3.
3. MongoDB.

## Decision
Option 1, using Drizzle ORM, forward-only SQL migrations and least-privilege DB roles (`niyog_migrator`, `niyog_app`).

## Reasons and trade-offs
- One store keeps state, events and audit atomic. Free managed Postgres with pgvector exists (e.g. Neon free plan: 1 GB per project, late 2026).
- Option 2 adds three more free-tier dependencies to keep alive.
- Trade-off: the 1 GB storage cap. CV and audio files are the main consumer (ADR-018): 5 MB CV cap, audio ≈ 0.5–1 MB per answer at 32 kbps Opus. Enough for a demo of a few hundred candidates; move files to object storage before real use.

## Implications
- **Security:** `niyog_app` can't alter the audit log; no superuser at runtime.
- **Performance:** indexes in 03 §F; HNSW for vectors; statement timeout 5 s.
- **Scalability:** vertical first; read replicas if needed.
- **Reliability:** provider PITR plus a nightly encrypted dump; monthly restore drill.

## Consequences and migration
Moving to an employer's server = run the same migrations on their Postgres and import data. Cross-schema FKs make later service extraction need FK removal; accepted.
