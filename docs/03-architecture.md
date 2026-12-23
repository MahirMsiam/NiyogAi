# 03 — System Architecture: Niyog AI

| | |
|---|---|
| Status | Draft for review (architecture gate pending) |
| Date | 2026-11-27 |
| Inputs | 01 PRD, 02 Design System |
| Decisions | `docs/adr/ADR-001` … `ADR-019` (index in §I) |

## A. Overview

### A.1 System context

```mermaid
flowchart LR
  cand([Candidate / job seeker<br/>phone browser])
  staff([HR recruiter, HR admin,<br/>panel, sys admin])
  emp([New employee,<br/>supervisor])
  subgraph niyog[Niyog AI]
    app[Niyog web app]
  end
  llm[(LLM provider<br/>OpenAI-compatible API:<br/>Groq / Gemini / Ollama)]
  stt[(Speech-to-text<br/>Groq Whisper)]
  smtp[(SMTP email<br/>Mailpit in dev)]
  ext[(Later: SAP/HRIS, NID & board<br/>verification, SMS/WhatsApp)]
  cand -- HTTPS --> app
  staff -- HTTPS + MFA --> app
  emp -- HTTPS --> app
  app -- HTTPS, redacted text only --> llm
  app -- HTTPS, audio --> stt
  app -- SMTP/TLS --> smtp
  app -. adapters, stubbed now .-> ext
```

**External actors:** candidates, job seekers (practice), employees, supervisors, HR, panel, system admin.
**External systems:** an LLM provider, a speech-to-text provider and SMTP. Everything else (ERP, verification, messaging) is an adapter with a fake implementation (ADR-012).

### A.2 Architecture style

A **modular monolith** (ADR-001): one deployable TypeScript application with strict internal module boundaries, one PostgreSQL database with a schema per module, and an in-process background worker. The PRD's workload (demo, ≤ 50 concurrent users), the team size (one developer plus AI agents) and the $0 budget don't justify distributed services. The module boundaries and event contracts below are drawn so a module *could* be extracted later.

### A.3 Containers

```mermaid
flowchart TB
  subgraph runtime[One Node.js process / container]
    web[Next.js App Router<br/>Server Components = UI<br/>Route Handlers = REST /api/v1]
    worker[Job worker<br/>pg-boss consumers<br/>started from instrumentation hook]
    modules[Domain modules<br/>identity · jobs · pipeline · evaluation ·<br/>scheduling · onboarding · assistant · notify · trust]
    aigw[AI gateway<br/>LLM · STT · embeddings · quota guard · prompt registry]
    web --> modules
    worker --> modules
    modules --> aigw
  end
  db[(PostgreSQL 17 + pgvector<br/>schema per module<br/>pg-boss schema)]
  modules --> db
  worker --> db
  aigw --> llm[(LLM API)]
  aigw --> stt[(STT API)]
  aigw --> emb[[Local embedding model<br/>transformers.js, in-process]]
  modules --> smtp[(SMTP)]
```

| Container | Technology | Responsibility |
|---|---|---|
| Web app | Next.js (App Router), React, TypeScript strict | UI (server components), REST API, auth |
| Worker | pg-boss, same process | AI jobs, emails, reminders, check-ins, retention, sampling |
| Database | PostgreSQL 17 + pgvector | All persistent state, job queue, vector index, files (demo) |
| AI gateway | In-process library | Provider routing, fallbacks, quotas, schema validation, prompt versions |

The web app and the worker can be split into two processes from the same image with an env flag (`ROLE=web|worker|all`), for when hosting allows it.

### A.4 Components (modules)

```
src/
  app/                       # Next.js routes: presentation only, no business logic
    (public)/ (candidate)/ (staff)/ api/v1/...
  modules/
    <module>/
      domain/                # entities, value objects, invariants, domain events (no framework imports)
      application/           # use cases (commands/queries), ports (interfaces), policies
      infrastructure/        # Drizzle repositories, adapters
      index.ts               # the ONLY public surface other modules may import
  shared/
    kernel/                  # Result type, IDs, clock, errors, DomainEvent base
    db/  auth/  ai/  jobs/  audit/  config/  i18n/  observability/  storage/
  ui/                        # design-system components (02)
prompts/                     # versioned prompt files, e.g. screening.fit.v1.md
seed/                        # synthetic data generators and fixtures
```

**Dependency rules** (checked in CI by `dependency-cruiser`):
1. `domain` imports only `shared/kernel`.
2. `application` imports its own `domain`, `shared/*` ports and other modules' `index.ts` only.
3. `infrastructure` implements ports. Nothing imports another module's `infrastructure`.
4. `app/` imports module `index.ts` and `ui/` only.
5. No circular dependencies between modules.

**Amendment (Plan 4):** FBK-05 (the `not_selected` and `lapsed` viva reports) lives in `scheduling`, not `evaluation`: `scheduling` owns the panel ratings and already imports `evaluation`, so the reverse import would be circular (rule 5).

Dependency injection: each module exports a `createXModule(deps)` factory; a composition root (`src/shared/container.ts`) wires real adapters, and tests wire fakes. There's no DI framework and no global mutable singletons. The DB pool and the AI gateway are created once in the composition root and passed in.

### A.5 Technology stack

| Concern | Choice | Why (ADR) |
|---|---|---|
| Language / runtime | TypeScript (strict), Node.js 24 LTS | One language end to end; strong typing (ADR-002) |
| Web framework | Next.js App Router | SSR for fast pages on slow phones, API routes, one deployable (ADR-002) |
| UI | Tailwind CSS v4 + shadcn/ui (Radix) | Accessible primitives, token-driven (02) |
| Validation & contracts | Zod → OpenAPI 3.1 (`@asteasolutions/zod-to-openapi`) | One schema for runtime validation and docs (ADR-013) |
| ORM / migrations | Drizzle ORM + drizzle-kit | Typed SQL, pgvector support, plain-SQL migrations (ADR-004) |
| Database | PostgreSQL 17 + pgvector | Relational integrity, vectors, queue in one store (ADR-004) |
| Jobs | pg-boss | Retries, backoff, scheduling, dead-letter on Postgres; no extra infra (ADR-011) |
| Auth | Better Auth (email OTP, TOTP 2FA, sessions) | Free, self-hosted, TS-native (ADR-010) |
| LLM | OpenAI-compatible client to Groq (primary), Gemini (fallback), Ollama (local) | $0, swappable (ADR-006) |
| STT / TTS | Groq Whisper large-v3 / browser `speechSynthesis` | $0, Bangla support (ADR-007) |
| Embeddings | `@huggingface/transformers` with `multilingual-e5-small` (384-d), in-process | $0, no quota, Bangla-capable (ADR-014) |
| Email | Nodemailer over SMTP; Mailpit in dev | $0 (ADR-012) |
| i18n | next-intl | Server-side locale, message catalogues |
| Client server-state | TanStack Query | Caching and retries for client mutations (ADR-017) |
| Logging | pino with redaction | Structured, fast (ADR-016) |
| Tests | Vitest, Testcontainers (Postgres), Playwright + axe, k6 | (06) |
| Tooling | pnpm, ESLint, Prettier, dependency-cruiser | — |

### A.6 Communication

- Browser ↔ app: HTTPS only. HTML from server components; JSON REST under `/api/v1` for client mutations and interactive components; audio upload as `multipart/form-data`.
- Module ↔ module: synchronous calls through the other module's public application service (in-process), or asynchronous domain events delivered as pg-boss jobs (ADR-011). There's no direct table access across modules.
- App ↔ AI: HTTPS to an OpenAI-compatible `/chat/completions` and `/audio/transcriptions`. Timeout 30 s for LLM calls and 60 s for STT; retries are handled by the job (not inline).
- App ↔ email: SMTP with STARTTLS.

## B. Domain model (DDD)

### B.1 Bounded contexts

| Context (module) | Responsibility | Core aggregates |
|---|---|---|
| **identity** | Users, roles, access levels, sessions, MFA | `User` |
| **jobs** | Positions, salary bands, job postings and their frozen config versions, question bank | `Position`, `JobPosting` (root of `JobConfigVersion`), `Question` |
| **pipeline** | Candidates, applications, the **orchestrator state machine**, human decisions, review requests, audit sampling | `Candidate`, `Application` (root of `Decision`, `ReviewRequest`) |
| **evaluation** | Level 1 screening, Level 2 assessment (3 stages), scoring, integrity flags, feedback reports | `Screening`, `AssessmentAttempt` (**one per application per stage**; root of `Response`), `FeedbackReport` |
| **scheduling** | Viva slots, bookings, panel scores | `VivaSlot`, `Booking` (root of `PanelScore`) |
| **onboarding** | Offers, acceptance, employee records, documents, 90-day check-ins | `Offer`, `Employee` (root of `Document`, `CheckIn`) |
| **assistant** | Knowledge base, retrieval with access filtering, conversations, practice interviews | `KnowledgeDocument` (root of `Chunk`), `Conversation`, `PracticeSession` |
| **notify** | Email templates, outbox, delivery | `EmailMessage` |
| **trust** | Tamper-evident audit log, fairness statistics, analytics read models, retention | `AuditEntry` (append-only), read models |

Shared kernel: `UserId`, `ApplicationId`, `JobPostingId`, `Locale` (`bn` / `en`), `AccessLevel` (0–5), `Band` (`advance` / `borderline` / `decline`), `Score` (0–100), `Clock`, `Result<T, E>`.

### B.2 Key value objects

`Band`, `Score`, `Thresholds { advanceMin, declineBelow }` (invariant `declineBelow ≤ advanceMin`), `StageWeights` (sum = 100), `EligibilityRules`, `Rubric { criteria[] {id, label_bn, label_en, weight, descriptors} }`, `SalaryBand { min, max }`, `AccessLevel`, `RedactedText` (a branded type: only `Redactor` can create one, so the AI gateway's scoring methods accept `RedactedText` only, which makes "AI sees raw CV" a compile error).

### B.3 The orchestrator: `Application` state machine (ADR-005)

```mermaid
stateDiagram-v2
  [*] --> submitted
  submitted --> screening: system
  screening --> needs_text_cv: system
  needs_text_cv --> screening: candidate re-uploads
  needs_text_cv --> screen_review: system (job deadline passed)
  screening --> screen_review: system (borderline / decline while paused / dead-lettered)
  screening --> assessment_invited: system (advance)
  screening --> declined: system (decline)
  screen_review --> assessment_invited: HUMAN
  screen_review --> declined: HUMAN
  assessment_invited --> assessment_in_progress: candidate starts
  assessment_invited --> lapsed: system (window closed)
  assessment_in_progress --> assessment_scoring: candidate submits all / window closes
  assessment_scoring --> assessment_review: system (borderline / decline while paused / dead-lettered)
  assessment_scoring --> viva_invited: system (advance)
  assessment_scoring --> declined: system (decline)
  assessment_review --> viva_invited: HUMAN
  assessment_review --> declined: HUMAN
  viva_invited --> viva_scheduled: candidate books
  viva_invited --> lapsed: system (no booking by deadline)
  viva_scheduled --> viva_completed: HUMAN (panel)
  viva_scheduled --> lapsed: HUMAN (no-show recorded)
  viva_completed --> selected: HUMAN
  viva_completed --> not_selected: HUMAN
  selected --> offered: system on HUMAN offer approval
  offered --> hired: candidate accepts
  offered --> offer_declined: candidate declines / system expiry
  offered --> selected: HUMAN (hr_admin withdraws the offer)
  declined --> assessment_invited: HUMAN (review overturned, stage 1)
  declined --> viva_invited: HUMAN (review overturned, stage 2)
  lapsed --> viva_invited: HUMAN (one reschedule after a viva no-show)
  hired --> [*]
```

Plus `withdrawn` from any non-terminal state (candidate, P1).

**Actor types:** `candidate`, `human` (staff), `system` (deterministic code: timers, rules, banding) and `ai` (agent output, used only to attribute scores in the audit log). No transition lists `ai` as allowed, so agents can never move an application.

**Automatic-decline pause (PRD DEC-07):** when `trust` reports a pause for a job and stage, the banding step routes a would-be `decline` to `screen_review` / `assessment_review` instead. The pause is checked inside the transition, so it applies immediately. Dead-lettered AI jobs (5 failed attempts) also route to review, so no application is ever stuck or auto-declined because of a failure.

**Invariants**
1. State changes go only through `pipeline.application.transition(appId, event, actor, expectedVersion)`, which checks a declarative table of `(from, event) → to, allowedActorTypes`.
2. **Human-only transitions** are marked `HUMAN`. A `system` or `ai` actor is rejected with `403 human_decision_required`. This is the core safety property (PRD DEC-05) and is unit- and API-tested.
3. Each transition, in **one DB transaction**: updates `applications.status` with optimistic locking (`version`), inserts a `Decision` row (for decision transitions), appends an audit entry (ADR-009) and enqueues the domain event job (ADR-011).
4. Bands are computed by `evaluation` code from scores and the job's frozen `Thresholds`. AI agents return scores, never states.
5. A `declined` application always produces an AI feedback report (PRD FBK-01) and starts the 7-day review-request window. A `not_selected` application produces a template report from panel ratings (FBK-05).

### B.4 Domain events

| Event | Producer | Consumers |
|---|---|---|
| `ApplicationSubmitted` | pipeline | evaluation (start screening), notify |
| `ScreeningCompleted {band, scores}` | evaluation | pipeline (transition) |
| `ApplicationTransitioned {from, to, stage}` | pipeline | notify (emails), evaluation (start assessment / feedback), scheduling (open booking) |
| `AssessmentStageSubmitted {stage}` | evaluation | evaluation (score the stage) |
| `AssessmentCompleted {band, combined}` | evaluation | pipeline |
| `VivaBooked`, `VivaRescheduled` | scheduling | notify, pipeline |
| `VivaRecorded` | scheduling | pipeline |
| `OfferApproved`, `OfferAccepted`, `OfferDeclined` | onboarding | notify only (onboarding moves the application itself, see section D) |
| `OfferExpiryDue` | onboarding (delayed event, at `expires_at`) | onboarding (expire the offer if still open) |
| `DocumentUploaded` | onboarding | onboarding (verify job: the `DocumentVerifier` answers `match`, `mismatch` or `unreadable`; only the last two reach HR, by `document_review` email) |
| `CheckInDue` (delayed, days 7, 30, 60, 90 after joining at 09:00 Asia/Dhaka), `CheckInClosed` (delayed, due + 7 days) | onboarding | onboarding (open the check-in and mail the employee `checkin_due`; mark an unanswered one `missed`, with no alert) |
| `EmployeeCreated` | onboarding | identity (raise access level, never for staff), assistant (employee mode), onboarding (schedule check-ins) |
| `CheckInRiskHigh` | onboarding | onboarding (`checkin_alert` email to the reporting manager and every `hr_admin`: name and day only, never answers, score or band; once per check-in) |
| `ReviewRequested`, `ReviewResolved` | pipeline | notify |
| `JobPublished` | jobs | P1 talent-pool matching (the trust figures are views read at request time, with no read model to update) |
| `KnowledgeDocumentPublished` | assistant | assistant (re-index) |

Envelope: `{ id: uuid, type, version: 1, occurredAt, actor: {type, id}, correlationId, payload }`. Payloads carry IDs and non-sensitive values only.

### B.5 Context map

- **pipeline** is the orchestrator and the upstream owner of application state. **evaluation**, **scheduling** and **onboarding** are suppliers that report results back as events; they never change application state themselves.
- **jobs** is upstream for configuration. Other modules read a `JobConfigVersion` by ID through `jobs`' public query API.
- **assistant** reads candidate status through pipeline's public query `getApplicationsForUser(userId)` (read-only, own records only).
- **notify** is a conformist downstream subscriber.
- **trust/audit** is written synchronously by every module through the shared `AuditWriter` port, inside the caller's transaction, because atomicity matters more than decoupling here. Fairness and analytics read models are built from read-only SQL views over the other schemas, owned by trust.

## C. Data ownership

| Entity | Owner (only writer) | Source of truth | Readers | Key rules | Lifecycle / retention |
|---|---|---|---|---|---|
| `User`, sessions, 2FA | identity | identity schema | all modules via `identity` API | email unique (case-insensitive); staff must have 2FA | Deleted with candidate retention unless employee |
| `Position`, `SalaryBand` | jobs | jobs | onboarding, assistant | `min ≤ max`; access level 2–5 | Kept |
| `JobPosting`, `JobConfigVersion` | jobs | jobs | pipeline, evaluation, scheduling | Config frozen on first application; publish requires full config | Archived (soft) 1 year after close |
| `Question` (bank) | jobs | jobs | evaluation (server only) | Answer keys never serialised to clients | Retired, never deleted (scores reference them) |
| `Candidate` (PII: name, phone, district, gender, university) | pipeline | pipeline | evaluation (**redaction input only**), scheduling (after viva invite), trust (aggregates only) | Gender optional | Hard-deleted N days (default 180) after the last job closes, unless hired |
| `Application`, `Decision`, `ReviewRequest`, `AuditSample` | pipeline | pipeline | all via pipeline API | Unique `(candidate_id, job_posting_id)`; status via state machine only | PII-free rows kept for statistics; links to candidate removed at retention |
| `Screening`, `AssessmentAttempt`, `Response`, `StageScore`, `FeedbackReport` | evaluation | evaluation | pipeline (bands), staff UI, candidate (own feedback) | Every AI score stores model, provider, prompt version, input hash | Raw answers and audio deleted with the candidate; scores kept anonymised |
| `VivaSlot`, `Booking`, `PanelScore`, `VivaFeedback` | scheduling | scheduling | pipeline, staff UI, candidate (own released report) | One booking per slot (unique); one active booking per application | With candidate retention |
| `Offer`, `Employee`, `Document`, `CheckIn` | onboarding | onboarding (until an HRIS adapter exists; then the HRIS is authoritative for `Employee`) | identity (access level), assistant, staff UI | Salary within band; approver ≠ drafter | Employee data: per company policy (demo: indefinitely) |
| `KnowledgeDocument`, `Chunk` | assistant | assistant | assistant only | Chunk inherits document's `min_access_level`; unpublished never retrieved | Versioned |
| `Conversation`, `Message`, `PracticeSession` | assistant | assistant | the owning user | — | 30 days |
| `EmailMessage` (outbox) | notify | notify | — | Unique `idempotency_key` | 30 days |
| `AuditEntry` | trust (via `AuditWriter`) | trust | admin, auditors | Append-only, hash-chained, no PII | Kept for the life of the deployment |
| `DeclinePause` | trust | trust | pipeline (checked in every banding transition), staff UI | At most one active pause per job, stage and cause; each cause is lifted on its own; lift needs HR admin + reason | Kept |
| Fairness group mappings (district→division, university→type) | trust | trust | trust read models | Editable by HR admin; changes logged | Kept |
| `File` (CVs, audio, documents) | shared/storage, per owning module | storage | the owning module only | SHA-256, MIME by signature, size cap | With the owning record |

**There is only one source of truth per entity.** The only planned synchronisation is `Employee` → HRIS in a later release, where the HRIS becomes authoritative and Niyog keeps a reference (ADR-012).

## D. State management (ADR-017)

| State | Where it lives | Owner | Rules |
|---|---|---|---|
| Server/domain state | PostgreSQL | Owning module | The single truth; read in server components through application services |
| Client server-state | TanStack Query cache | The component | For interactive views only; invalidated after each mutation; no long-lived client copies |
| URL state | Query string (filters, page, tab, locale prefix) | The page | Every list view is deep-linkable |
| Form state | React Hook Form + Zod | The form | Same Zod schema as the API |
| Cross-module transaction | onboarding runs `pipeline.transitionInTx` inside its own transaction (approve, accept, expire, withdraw); no `OfferApproved -> pipeline` event decides a state | onboarding, pipeline | Lock order: application row, then offer row, then the transition last |
| Assessment in-progress | Server (`AssessmentAttempt`, autosave every 10 s and on change); browser `IndexedDB` holds **only** unsent audio blobs | evaluation | The server timer is authoritative; on reload the client restores from the server; audio blobs are deleted once uploaded |
| Session / auth | HttpOnly, Secure, SameSite=Lax session cookie → `identity` session table | identity | Staff: 8 h absolute, 30 min idle; candidates and employees: 7 days. Staff role changes and any downgrade revoke all sessions; the candidate → employee upgrade doesn't (role and access level are read from the DB on every request, so employee mode starts with the next message) |
| Background workflow | `applications.status` + pg-boss jobs | pipeline, worker | Jobs are idempotent (keyed by `event.id + handler`); the state machine rejects stale transitions |
| Cache | (1) Public job list: Next.js data cache, `revalidate: 60 s`, plus on-demand revalidation on `JobPublished`; (2) embedding model in memory; (3) quota counters in DB | jobs / aigw | Nothing else is cached. Staff and candidate pages are dynamic (`no-store`) |
| Global client state | None, except locale and theme (cookie) | — | No Redux or Zustand store |

Concurrency: optimistic locking (`version`) on `Application`, `Offer` and `JobPosting`; DB unique constraints for slot booking and one application per job; `SELECT … FOR UPDATE SKIP LOCKED` inside pg-boss for job claiming.

## E. API and integration contracts (ADR-013)

- **Style:** REST, JSON, base path **`/api/v1`**. Server components call application services directly. The REST API serves client components and future external clients (mobile, WhatsApp bot).
- **Docs:** OpenAPI 3.1 generated from the Zod schemas at `/api/v1/openapi.json` (staff-only in production). Contract tests check that the spec and the handlers agree.
- **Auth:** session cookie. Mutating requests require the `Origin` header to match the app's origin (CSRF defence alongside SameSite=Lax). Staff endpoints require a role and completed 2FA.
- **Errors:** RFC 9457 `application/problem+json`: `{ type, title, status, detail, code, correlationId, errors?[] }`. Codes are stable strings, e.g. `validation_failed`, `not_found`, `forbidden`, `human_decision_required`, `conflict_version`, `quota_deferred`, `rate_limited`.
- **Pagination:** cursor-based (`?limit=25&cursor=…`, max 100), response `{ data, nextCursor }`. **Filtering/sorting:** whitelisted fields only (`?status=screen_review&sort=-submittedAt`).
- **Idempotency:** `Idempotency-Key` header required on `POST /applications`, `POST /bookings`, `POST /offers/{id}/accept` and audio uploads; stored for 24 h per user, and for staff per role and second factor; a repeat returns the first response.
- **Versioning:** breaking changes → `/api/v2`; additive changes in place; deprecated fields announced with a `Deprecation` header.
- **Timeouts:** API handlers ≤ 10 s; anything longer becomes a job and returns `202 Accepted` with a status URL.
- **Webhooks:** none inbound or outbound in P0 (**N/A**). When needed (e.g. a WhatsApp provider), they'll use HMAC-SHA256 signatures, a timestamp window of 5 min, and a replay cache of event IDs.

**Resource summary (P0)**

| Resource | Methods | Who |
|---|---|---|
| `/jobs`, `/jobs/{slug}` | GET | public |
| `/auth/*` | Better Auth endpoints (OTP send/verify, 2FA, sign-out) | public / signed-in |
| `/applications` | POST (apply, multipart), GET (mine) | candidate |
| `/applications/{id}` | GET | owner candidate, staff |
| `/applications/{id}/cv` | PUT (re-upload when `needs_text_cv`) | owner |
| `/applications/{id}/review-requests` | POST | owner (automated decline, ≤ 7 days) |
| `/applications/{id}/accommodations` | POST | owner |
| `/applications/{id}/assessment` | GET (overview of the 3 stages and the window) | owner |
| `/applications/{id}/assessment/stages/{n}` | GET, PATCH (autosave) | owner |
| `/applications/{id}/assessment/stages/{n}/start`, `/submit` | POST | owner |
| `/applications/{id}/assessment/stages/3/responses/{qid}/audio` | POST (multipart) | owner |
| `/feedback/{applicationId}` | GET (adds `kind`: `declined`, `not_selected` or `lapsed`; a `not_selected` or `lapsed` report is visible only once released) | owner |
| `/viva/slots?applicationId=` | GET | owner (invited) |
| `/bookings` | POST `{applicationId, slotId}` | owner |
| `/bookings/{id}/reschedule` | POST `{slotId}` (once, at least 24 h before the slot) | owner |
| `/offers/{id}` | GET; POST `/accept`, `/decline` | owner |
| `/assistant/messages` | POST (stream, SSE) | public (rate-limited), signed-in |
| `/practice/sessions` | POST; `/practice/sessions/{id}/answers` POST | signed-in |
| `/staff/jobs`, `/staff/jobs/{id}` | GET, POST, PATCH, POST `/publish`, `/close` | HR |
| `/staff/queue` | GET (borderline, audit samples, review requests, accommodations, stuck items) | HR |
| `/staff/jobs/{id}/pauses` | GET; POST `/{pauseId}/lift` `{reason}` | HR (read), HR admin (lift) |
| `/staff/applications/{id}/decisions` | POST `{decision, reason}` | HR (human transitions) |
| `/staff/viva/slots` | GET `?jobPostingId=`, POST | HR |
| `/staff/viva/slots/{id}` | DELETE (only while it has no booking) | HR |
| `/staff/viva/slots/{id}/members/{memberId}` | DELETE `{newChairId?}` | HR |
| `/staff/viva/mine` | GET (my assigned vivas) | panel, HR |
| `/staff/bookings/{id}/brief` | GET | panel (assigned), HR |
| `/staff/bookings/{id}/scores` | GET, POST `{ratings, comment, recommendation}` | panel (assigned) |
| `/staff/bookings/{id}/outcome` | POST `{selected \| not_selected, reason}` | panel chair, HR |
| `/staff/bookings/{id}/no-show` | POST | panel chair, HR |
| `/staff/applications/{id}/viva-reopen` | POST `{reason}` | HR |
| `/staff/viva-feedback` | GET (drafts waiting for release) | HR |
| `/staff/viva-feedback/{applicationId}/release` | POST (replays by `Idempotency-Key`) | HR |
| `/me/documents` | GET; POST (multipart: type, slot, file, and `nidNumber` or `title` and `year`; `Idempotency-Key`); GET `/{id}/file` (the owner's own download, attachment) | employee |
| `/staff/documents` | GET `?status=` (default `needs_review`); GET `/{id}/file` (audited as `document.viewed`); POST `/{id}/review` (`accept` with a reason of 10 or more characters, or `request_new`) | HR |
| `/me/check-ins` | GET (own); GET `/{id}` (own, with the notice state); POST `/{id}` `{answers: [4 integers 1..5], understood}` (once, while open; replays by `Idempotency-Key`) | employee |
| `/staff/check-ins` | GET `?band=` (default `high`; name, day and band only, no answers or score) | HR |
| `/staff/offers` | GET (open offers), POST (draft), POST `/{id}/approve`, POST `/{id}/withdraw` | HR (GET, draft), HR admin (approve, withdraw) |
| `/staff/knowledge` | GET, POST, PATCH, POST `/{id}/publish` | HR admin |
| `/staff/fairness-groups` | POST (district → division, or university → type; `Idempotency-Key`). The dashboard has no GET API: its pages read the services directly | HR admin |
| `/staff/audit/verify` | POST | sys admin, HR admin |
| `/health`, `/ready` | GET | public (no internals in body) |

## F. Database architecture (ADR-004)

- **Engine:** PostgreSQL 17 with `pgvector` and `citext`. One database; one Postgres **schema per module** (`identity`, `jobs`, `pipeline`, `evaluation`, `scheduling`, `onboarding`, `assistant`, `notify`, `trust`, `storage`, `pgboss`).
- **Cross-module foreign keys** are allowed for referential integrity (it's one database), but only the owning module writes its tables. Other modules use the owner's API, not SQL.
- **Roles:** `niyog_migrator` (DDL), `niyog_app` (DML, **no UPDATE/DELETE on `trust.audit_log`**). No superuser at runtime.
- **Key tables and indexes** (abridged; full DDL lives in migrations):

| Table | Notable columns | Constraints / indexes |
|---|---|---|
| `pipeline.applications` | `id, candidate_id, job_posting_id, job_config_version_id, status, version, submitted_at, status_changed_at` | `UNIQUE(candidate_id, job_posting_id)`; `INDEX(job_posting_id, status)`; `INDEX(status, status_changed_at)` (stuck detector) |
| `pipeline.decisions` | `application_id, stage, outcome, actor_type, actor_id, reason, ai_band, is_override` | `INDEX(application_id)`; `CHECK (actor_type='human' OR outcome IN ('advance','borderline','decline'))` |
| `evaluation.screenings` | `application_id, redacted_text, profile jsonb, eligibility jsonb, fit_score, reasons jsonb, band, injection_flag, model, provider, prompt_version, input_hash` | `UNIQUE(application_id)` |
| `evaluation.assessment_attempts` | `application_id, stage, status, started_at, deadline_at, submitted_at, integrity jsonb` | `UNIQUE(application_id, stage)` |
| `evaluation.responses` | `attempt_id, question_id, answer_text, audio_file_id, transcript, score, evidence jsonb` | `UNIQUE(attempt_id, question_id)` |
| `scheduling.viva_slots` | `id, job_posting_id, starts_at, ends_at, location, room, panel_user_ids uuid[], chair_user_id` | `CHECK(chair_user_id = ANY(panel_user_ids))`; `INDEX(job_posting_id, starts_at)` |
| `trust.decline_pauses` | `id, job_posting_id, stage, reason (audit_agreement \| adverse_impact), metric jsonb, started_at, lifted_at, lifted_by, lift_reason` | `UNIQUE(job_posting_id, stage, reason) WHERE lifted_at IS NULL` |
| `scheduling.bookings` | `slot_id, application_id, status` | `UNIQUE(slot_id) WHERE status='active'`; `UNIQUE(application_id) WHERE status='active'` |
| `onboarding.offers` | `application_id, salary, status, drafted_by, approved_by, letter_version, accepted_at, accept_name, accept_ip` | `CHECK(approved_by <> drafted_by)`; `UNIQUE(application_id) WHERE status <> 'withdrawn'` |
| `onboarding.documents` | `employee_id, type (nid/certificate), slot, status, file_id, mime, nid_number_enc, nid_last4, nid_purged_at, claim, outcome, outcome_reason, reviewed_by` | NID number (AES-256-GCM, `DATA_ENCRYPTION_KEY`) and scan (encrypted bytes in `storage.files`) are removed on replace and 90 days after joining; `UNIQUE(employee_id, type, slot) WHERE status <> 'replaced'` |
| `onboarding.check_ins` | `employee_id, day (7/30/60/90), due_at, status (open/answered/missed), answers, score, band, rules_version, notice_version, answered_at, alert_sent_at` | `UNIQUE(employee_id, day)`; answers, score and band exist only when `answered`; thresholds come from the job config version frozen on the application (`checkInHighBelow`, `checkInMediumBelow`, `checkInLeaveAtMost`) |
| `onboarding.employees` | `user_id, application_id, offer_id, position_title, access_level, joining_date, location, reporting_manager_*` | `UNIQUE(user_id)`, `UNIQUE(application_id)`, `UNIQUE(offer_id)`; `CHECK(access_level BETWEEN 2 AND 5)` |
| `assistant.chunks` | `document_id, min_access_level, lang, content, embedding vector(384)` | HNSW index on `embedding`; `INDEX(min_access_level)` |
| `trust.district_divisions` | `district, division` | PK `district`; `niyog_app` cannot insert or delete |
| `trust.university_types` | `id, name, name_key (generated by trust.university_key), type` | `UNIQUE(name_key)`; `niyog_app` cannot delete |
| `trust.stage_outcomes`, `trust.application_progress`, `trust.application_groups`, `trust.unmapped_universities` | Read-only views over `pipeline` and `onboarding`, read only by `trust`. The last two hold group data and leave out `consent.v1` applications | A later migration that drops or retypes a column they use must recreate them |
| `trust.audit_log` | `seq bigserial, occurred_at, actor_type, actor_id, action, entity_type, entity_id, data jsonb, prev_hash, hash` | `UNIQUE(seq)`; trigger rejects UPDATE/DELETE |
| `notify.emails` | `idempotency_key, to, template, locale, payload, status, attempts` | `UNIQUE(idempotency_key)` |
| `storage.files` | `id, owner_module, mime, size, sha256, bytes bytea` | `CHECK(size <= 5242880)` (ADR-018) |

- **Transactions:** one per command; the boundary is the aggregate plus its audit entry and outgoing event job.
- **Pooling:** `pg` pool, max 10 connections in the web process and 5 in the worker; Neon's pooled endpoint in hosted environments; statement timeout of 5 s for API queries.
- **Migrations:** drizzle-kit generated SQL, reviewed and committed; **forward-only**, using expand → migrate → contract for breaking changes; run as a separate step before the app starts (`pnpm db:migrate`), never automatically from the web process.
- **Backups and DR:** the hosted provider's point-in-time restore, plus a nightly `pg_dump` from GitHub Actions encrypted with `age` and kept as a 7-day artifact (demo data only). Monthly restore drill into a scratch database, verified by row counts and the audit-chain check. Targets for the demo: RPO 24 h, RTO 4 h.
- **Soft delete:** only for `JobPosting` (archive). Personal data is **hard-deleted** at retention; statistics survive as PII-free rows.
- **Encryption:** TLS to the database; at-rest encryption by the provider; Better Auth stores TOTP secrets encrypted with `BETTER_AUTH_SECRET`; NID numbers (onboarding documents) are encrypted at the application level with AES-256-GCM (`DATA_ENCRYPTION_KEY`).
- **Row-level security:** not used in P0. Authorization is enforced in the application layer by policy functions with ownership checks and tested per endpoint (ADR-010). This is recorded as a trade-off, to revisit for multi-tenant use.

## G. Cross-cutting

- **Configuration:** a single typed `config.ts` parses `process.env` with Zod at startup and fails fast on missing or invalid values. No secrets in the client bundle (only `NEXT_PUBLIC_APP_URL` and the locale defaults are public).
- **Errors:** domain errors are typed `Result` values; a single API error mapper turns them into problem+json; unexpected errors are logged with a correlation ID and return a generic 500.
- **Rate limiting:** a per-IP and per-user token bucket in memory for auth, assistant and practice endpoints. Shortcut: in-memory works only with one instance; move to a Postgres or Redis bucket before scaling out (ADR-016).
- **Security headers:** strict CSP with nonces, HSTS, `X-Content-Type-Options`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: microphone=(self)`, `frame-ancestors 'none'`.

## H. Infrastructure capability decisions

| Capability | Decision | Reason |
|---|---|---|
| Reverse proxy / TLS | Required: provided by the host's edge | Free hosts terminate TLS |
| API gateway | N/A | One app; the middleware covers auth and rate limits |
| Load balancer / horizontal scaling | N/A now; the app is stateless except the in-memory rate limiter (documented) | Demo load |
| CDN / edge caching | Optional: the host's edge for static assets | — |
| Rate limiting | Required | Auth brute force; protecting the free AI quota |
| Message queue | Required, as pg-boss on Postgres | Retries and scheduling without new infra |
| Distributed cache | N/A | Single instance |
| Circuit breaker | Simplified: the AI gateway marks a provider unhealthy for 60 s after 3 consecutive failures and falls back | Flaky free tiers |
| Distributed tracing | N/A: single process; correlation IDs in logs instead | — |
| Error tracking | Optional: Sentry free tier, if a DSN is set | — |
| Uptime monitoring | Required: a free external monitor on `/health` | — |
| IaC | N/A for $0 hosting; Docker Compose for local; documented manual steps for the host | — |
| Containers | Required: one Dockerfile (multi-stage, non-root, distroless or slim) | Portability to an employer's server |

## I. ADR index

| ADR | Title | Status |
|---|---|---|
| [001](adr/ADR-001-modular-monolith.md) | Modular monolith | Accepted |
| [002](adr/ADR-002-tech-stack.md) | TypeScript + Next.js stack | Accepted |
| [003](adr/ADR-003-bounded-contexts.md) | Bounded contexts and module boundaries | Accepted |
| [004](adr/ADR-004-database.md) | Single PostgreSQL, schema per module | Accepted |
| [005](adr/ADR-005-orchestrator-state-machine.md) | Application state machine as orchestrator; human-only transitions | Accepted |
| [006](adr/ADR-006-ai-provider-strategy.md) | Provider-agnostic AI gateway on free tiers; synthetic data only | Accepted |
| [007](adr/ADR-007-speech.md) | Record-then-upload voice, Whisper STT, browser TTS | Accepted |
| [008](adr/ADR-008-blind-scoring-fairness.md) | Blind scoring, counterfactual tests, adverse-impact monitor | Accepted |
| [009](adr/ADR-009-tamper-evident-audit.md) | Hash-chained audit log in Postgres | Accepted |
| [010](adr/ADR-010-auth.md) | Better Auth: email OTP, TOTP for staff, RBAC + ownership + access levels | Accepted |
| [011](adr/ADR-011-jobs-events.md) | pg-boss jobs and in-transaction event enqueue | Accepted (verify in spike) |
| [012](adr/ADR-012-adapters-migration.md) | Ports and adapters for external systems; migration path | Accepted |
| [013](adr/ADR-013-rest-api.md) | REST `/api/v1` from Zod schemas | Accepted |
| [014](adr/ADR-014-assistant-retrieval.md) | Access-filtered retrieval with local embeddings | Accepted (verify memory in spike) |
| [015](adr/ADR-015-hosting.md) | $0 hosting and environments | **Proposed** |
| [016](adr/ADR-016-observability.md) | Logs, correlation IDs, health checks | Accepted |
| [017](adr/ADR-017-state-caching.md) | State management and caching | Accepted |
| [018](adr/ADR-018-file-storage.md) | Files in Postgres for the demo | Accepted (shortcut) |
| [019](adr/ADR-019-offer-letter-rendering.md) | Printable HTML offer letters | Accepted |
