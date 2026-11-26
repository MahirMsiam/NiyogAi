# ADR-013: REST /api/v1 generated from Zod schemas

**Status:** Accepted · **Date:** 2026-11-27

## Context
Client components need mutations; future clients (mobile, a WhatsApp bot) need a stable contract.

## Options considered
1. **REST route handlers** with Zod request/response schemas → OpenAPI 3.1.
2. Next.js Server Actions only.
3. GraphQL / tRPC.

## Decision
Option 1, with conventions in 03 §E (problem+json errors, cursor pagination, idempotency keys, `/api/v1` versioning). Server components read through application services directly; they don't call the REST API over HTTP.

## Reasons and trade-offs
- Server Actions have no external contract or OpenAPI. tRPC is TS-only and GraphQL adds complexity for no current need.
- Trade-off: two entry points (server components and REST) into the same application services; business logic stays in services, so there's no duplication.

## Implications
Contract tests compare the generated OpenAPI with handler behaviour; the spec is published as a CI artifact.
