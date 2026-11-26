# ADR-002: TypeScript + Next.js stack

**Status:** Accepted · **Date:** 2026-11-27

## Context
We need fast server-rendered pages on low-end phones, an API, background jobs and AI integration, all as one free deployable.

## Decision drivers
One language end to end; strong typing for contracts; SSR; a mature accessible UI kit; free tools.

## Options considered
1. **TypeScript, Next.js App Router, Drizzle, Zod, Tailwind + shadcn/ui, pg-boss.**
2. Python FastAPI backend + React SPA (the earlier Phase 2 design's choice, `docs/Proposal Niyog AI.md` §8; superseded by this ADR for the $0 demo).
3. TypeScript NestJS API + separate Next.js frontend.

## Decision
Option 1, on Node.js 24 LTS, with pnpm.

## Reasons and trade-offs
- All AI here is API calls; Python's ML ecosystem gives no benefit until we self-host or train models (then add a Python sidecar).
- One deployable instead of two (options 2 and 3).
- Server components send little JS to phones (02 performance budget).
- Trade-off: Next.js has framework churn and its caching defaults need care; we opt out of caching except the public job list (ADR-017). Business logic is framework-free in `domain/` and `application/`.

## Implications
- **Security:** server components keep secrets server-side; CSP via middleware.
- **Performance:** SSR + streaming; small client bundles.
- **Scalability / reliability:** standard Node scaling; same image runs web or worker.

## Consequences and migration
Framework lock-in is limited to `src/app/`. Moving to another HTTP framework means rewriting route adapters only.
