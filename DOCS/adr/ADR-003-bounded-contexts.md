# ADR-003: Bounded contexts and module boundaries

**Status:** Accepted · **Date:** 2026-11-27

## Context
The proposal lists ten agents. Mapping each agent to a module would split one business concept (e.g. the candidate's progress) across many places.

## Decision drivers
One owner per entity; agents shouldn't own state; boundaries that are cheap to enforce.

## Options considered
1. One module per agent (10+).
2. **Modules by business capability** (9): identity, jobs, pipeline, evaluation, scheduling, onboarding, assistant, notify, trust.
3. Layered only (controllers/services/repos), no modules.

## Decision
Option 2. Agents are *application services* inside the module that owns their data (e.g. Screening agent → evaluation; Assistant → assistant). Pipeline owns application state and orchestrates.

## Reasons and trade-offs
- Matches data ownership (03 §C); avoids "every agent writes to applications".
- Trade-off: evaluation is the biggest module (screening + 3 stages + feedback); it is internally split into `screening/`, `assessment/` and `feedback/` folders.

## Implications
- **Security:** PII lives in pipeline; evaluation receives only `RedactedText`.
- **Maintainability:** `dependency-cruiser` rules fail CI on boundary violations or cycles.

## Consequences and migration
New agents (requisition, panel brief, talent pool) slot into existing modules: jobs, scheduling and pipeline respectively.
