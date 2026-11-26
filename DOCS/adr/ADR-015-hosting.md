# ADR-015: $0 hosting and environments

**Status:** Proposed (decide after the deployment spike; see 07) · **Date:** 2026-11-27

## Context
No single free host found (late 2026) runs a long-lived Node web app + background worker + Postgres. Readings: Render free web services sleep after 15 min idle, have no free background workers, and their free Postgres expires after 30 days; Fly.io no longer has a dependable free tier; Oracle Cloud Always Free Ampere A1 was cut to 2 OCPU / 12 GB (mid-2026) and is often out of capacity, and signup needs a card for verification; Neon free Postgres gives 1 GB per project with pgvector and scale-to-zero.

## Options considered
1. **Render free web service (Docker, web + worker in one process) + Neon free Postgres.** Cold starts; the worker sleeps with the web service (jobs resume on wake); 512 MB RAM may be tight with the embedding model.
2. **Oracle Always Free VM** (2 OCPU / 12 GB) running Docker Compose (app + Postgres) behind Caddy, with a free subdomain. Most capable; capacity and signup are uncertain.
3. **Developer's own machine + Cloudflare Tunnel (free)** for demo sessions only.
4. Hugging Face Spaces (Docker) + Neon. Generous CPU/RAM, but the platform is aimed at ML demos; check terms before choosing.

## Proposed decision
Develop locally with Docker Compose. For the hosted demo, try option 2 first; fall back to option 1 (accepting cold starts and the RAM risk, with the embedding fallback from ADR-014); use option 3 for live demos if neither works. Environments: `dev` (local), `staging` (Neon branch + second service or a staging compose project), `demo` (the public instance). This ADR becomes Accepted once the spike has deployed and smoke-tested one option.

## Implications
- **Availability:** best effort, no SLA (PRD §8).
- **Security:** TLS from the host or Caddy; secrets in the host's secret store; no secrets in the image.
