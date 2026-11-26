# ADR-016: Observability

**Status:** Accepted · **Date:** 2026-11-27

## Decision
- **Logs:** pino JSON to stdout; redaction paths for `authorization`, `cookie`, `email`, `phone`, `name`, `answer_text`, `transcript`, `cv`, OTP codes and API keys. Levels: info in demo, debug locally.
- **Correlation:** middleware assigns or propagates `X-Request-Id`; it's attached to logs, problem+json errors, jobs and events (`correlationId`).
- **Health:** `GET /health` (process alive) and `GET /ready` (DB reachable, migrations at the expected version, worker heartbeat < 2 min). Bodies show status only, no internals.
- **Metrics:** an admin page with DB-backed counters: jobs by state, dead-letter count, AI calls and tokens per provider/purpose today, quota remaining, emails sent/failed, stuck applications. No metrics stack ($0).
- **Errors:** Sentry free tier if `SENTRY_DSN` is set (PII scrubbing on; no request bodies).
- **Alerting:** a free uptime monitor on `/health`; stuck-application and dead-letter counts > 0 send an email to the sys admin.
- **Tracing:** N/A (single process).

## Trade-offs
Minimal and free; enough to run a demo and debug incidents. A metrics/trace stack (OpenTelemetry) is added when moving to a real deployment.
