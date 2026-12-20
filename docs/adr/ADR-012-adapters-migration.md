# ADR-012: Ports and adapters for external systems; migration path to a real employer

**Status:** Accepted · **Date:** 2026-11-27

## Context
The demo runs on synthetic data, but a real employer will need email, SMS/WhatsApp, ERP/HRIS (e.g. SAP), NID and education-board verification, e-signature and object storage.

## Decision drivers
Build once; switch by configuration; no fake code paths in production logic.

## Decision
Each external dependency is a port in `application/`, with adapters in `infrastructure/`:

| Port | Demo adapter | Later adapter |
|---|---|---|
| `EmailPort` | SMTP (Mailpit locally; a free SMTP provider when hosted) | Employer SMTP / transactional provider |
| `LlmPort`, `SttPort`, `EmbeddingPort` | ADR-006/007/014 | Self-hosted / approved providers |
| `FileStore` | Postgres `bytea` (ADR-018) | S3-compatible object storage |
| `DocumentVerifier` (one port for NID and certificates; the split into `IdentityVerifier` and `CertificateVerifier` is easy later) | `FakeVerifier` (format checks, a seeded mismatch list, `unreadable` for an empty PDF); refused outside `dev`, `test` and `demo` and with `AI_DATA_CLASS=real`; with `DOCUMENT_VERIFIER` unset nothing is verified and uploads stay `pending` | Election Commission NID service, education board result services |
| `HrisPort` | `NoopHris` (records "would export" in the audit log) | SAP HR / other ERP |
| `MessagingPort` (P2) | none | SMS gateway, WhatsApp Business |

Fake adapters are selected only when `APP_ENV` is `dev`, `test` or `demo`; startup fails if a fake is configured with `AI_DATA_CLASS=real`.

**Migration path to an employer:** new deployment from the same image → run migrations → import positions, salary bands, templates and knowledge-base documents (CSV/Markdown importers in `seed/`) → configure real adapters → re-run the AI evaluation gates on the employer's labelled data → pilot.

## Reasons and trade-offs
Keeps the demo honest (fakes are visibly fakes) and the real switch small. Trade-off: some interfaces are guessed ahead of real APIs; they're kept minimal and expected to change.
