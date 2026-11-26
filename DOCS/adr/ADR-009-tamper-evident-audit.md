# ADR-009: Hash-chained audit log in Postgres

**Status:** Accepted · **Date:** 2026-11-27

## Context
The "fair chance" thesis needs proof that scores and decisions weren't quietly changed, for example to favour a connected candidate.

## Decision drivers
Tamper-evidence; $0; atomic with the business change; simple to verify.

## Options considered
1. Plain audit table.
2. **Append-only table with a SHA-256 hash chain**, DB-level write protection and periodic anchoring.
3. Blockchain / external ledger.

## Decision
Option 2.
- `trust.audit_log(seq, occurred_at, actor_type, actor_id, action, entity_type, entity_id, data, prev_hash, hash)`, where `hash = SHA-256(prev_hash ‖ canonical_json(row without hash))`.
- Writes happen through `AuditWriter.append()` inside the caller's transaction; appends are serialised with a transaction-level advisory lock so the chain is linear.
- The `niyog_app` role has INSERT/SELECT only; a trigger rejects UPDATE/DELETE even for the owner.
- **Anchoring:** a daily job records the latest `seq` + `hash` in a log line and an email to the system admin (and optionally a git commit to a separate repo), so even a DB superuser rewriting the whole chain is detectable against an external copy.
- `POST /staff/audit/verify` recomputes the chain and reports the first broken `seq`.
- Payloads hold IDs and non-sensitive values only (no PII), so retention deletion never needs to touch the log.

## Reasons and trade-offs
- Option 1 can be silently edited. Option 3 adds cost and complexity with no benefit over anchoring for a single-organisation system.
- Trade-off: the advisory lock serialises audit writes (≈ ms each); fine for this workload.

## Implications
- **Security:** detects modification, deletion and reordering; doesn't prevent a superuser from writing — that's what anchoring is for.
- **Performance:** one extra insert per command.

## Consequences and migration
Verifiable at any time; exportable for an external auditor.
