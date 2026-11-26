# ADR-001: Modular monolith

**Status:** Accepted · **Date:** 2026-11-27

## Context
Niyog has ~10 functional areas ("agents") that share one candidate record, one rulebook and one audit trail. It runs as a $0 demo built by one developer with AI coding agents.

## Decision drivers
$0 hosting (one free container at most); one consistent transaction for "state change + audit + event"; small team; future extraction must stay possible.

## Options considered
1. **Modular monolith**: one deployable, strict internal modules.
2. Microservice per agent with a message bus.
3. Unstructured monolith.

## Decision
Option 1. One Next.js/Node process (web + worker), nine modules with enforced boundaries (ADR-003), one Postgres.

## Reasons and trade-offs
- Free hosts give one small container; option 2 needs ~10, plus a broker.
- Audit atomicity (ADR-009) is trivial in one DB transaction and hard across services.
- Option 3 would rot quickly; boundaries are checked in CI instead.
- Trade-off: one process means one failure domain, and a heavy AI job can slow web requests. Mitigated by bounded worker concurrency (2) and the `ROLE=web|worker` split.

## Implications
- **Security:** one trust boundary to harden.
- **Performance:** in-process calls, no network hops.
- **Scalability:** scales vertically, or horizontally behind a load balancer once the rate limiter moves to shared storage.
- **Reliability:** a crash takes down web and worker together; jobs survive in Postgres and resume.

## Consequences and migration
Any module can be extracted later because modules talk only via public APIs and versioned events. Extraction = replace the in-process call with HTTP and the pg-boss subscription with a broker.
