# Niyog AI — documentation

Read in order. Each document builds on the ones before it.

| # | Document | What it settles |
|---|---|---|
| 01 | [Product Requirements](01-prd.md) | What we build and why, requirement IDs, acceptance criteria, KPIs, traceability |
| 02 | [Design System](02-design-system.md) | Tokens, components, patterns, accessibility, Bangla typography |
| 03 | [Architecture](03-architecture.md) + [ADRs](adr/) | Modules, domain model, state machine, data ownership, API, database |
| 04 | [AI Agent Spec](04-ai-agent-spec.md) | Each agent's contract, guardrails, evaluation gates, budgets |
| 05 | [Security & Threat Model](05-security-threat-model.md) | Threats, controls matrix, CI security gates |
| 06 | [Test Strategy](06-test-strategy.md) | TDD approach, test catalogue linked to requirements |
| 07 | [Deployment & Operations](07-deployment-plan.md) | Environments, CI/CD, env vars, backups, runbooks |

**Status:** Plan 1 (foundation and Level 1) is merged to `main` (PR #1, 2026-12-11); it is not deployed anywhere. [Plan 2](superpowers/plans/2026-12-11-plan-2-level-2-assessment.md) (Level 2 assessment) is written, with its open decisions accepted; its Tasks 1-13 are merged on the `feat/assessment` branch (not yet on `main`, not deployed), with the stage 3 voice page being finished and integration tests unrun for lack of a database. Task 14 (evals, route walk, docs) is done except the full run in its Step 3. Plans 3–5 are not yet written. Accepted security risks: [security/risk-acceptances.md](security/risk-acceptances.md).
