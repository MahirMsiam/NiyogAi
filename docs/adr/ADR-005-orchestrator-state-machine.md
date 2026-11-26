# ADR-005: Application state machine as orchestrator; human-only transitions

**Status:** Accepted · **Date:** 2026-11-27

## Context
Several agents act on an application. The proposal requires that AI never selects, signs an offer or rejects after the viva, and that candidates don't move on until a human decision is recorded.

## Decision drivers
A safety property that can be tested; no agent can bypass it; a full history.

## Options considered
1. An LLM "manager agent" that decides the next step.
2. **A deterministic state machine** in pipeline with an explicit transition table and actor-type guards.
3. A workflow engine (Temporal, Camunda).

## Decision
Option 2 (03 §B.3). Actor types are `candidate`, `human`, `system` and `ai`; transitions declare which are allowed, and none allows `ai` (that type exists only to attribute scores). AI results arrive as events; code computes bands; pipeline transitions.

## Reasons and trade-offs
- Option 1 makes the core safety rule probabilistic. Rejected outright.
- Option 3 is powerful but needs extra infrastructure (not $0) and is overkill for ~20 states. This **supersedes** the Temporal suggestion in the earlier Phase 2 design (`docs/Proposal Niyog AI.md` §8); for a real deployment with long-running cross-system workflows (SAP write-back, e-signature), revisit it in a new ADR.
- Trade-off: changing the workflow means a code change and a migration of existing states; acceptable, since the workflow is the product's contract.

## Implications
- **Security:** an AI or system actor attempting a HUMAN transition gets `403 human_decision_required`; tested at unit and API level.
- **Reliability:** optimistic locking stops double transitions; idempotent event handlers.
- **Auditability:** each transition writes a decision and an audit entry in the same transaction.

## Consequences and migration
New stages = new states + transitions + tests. Existing applications keep their states; migrations map old states if any change.
