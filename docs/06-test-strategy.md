# 06 — Test Strategy: Niyog AI

| | |
|---|---|
| Status | Draft for review |
| Date | 2026-11-27 |
| Traceability | PRD §11 maps every requirement to the test IDs below |

## 1. Approach: test-driven, Red → Green → Refactor

For every task: (1) write the testable spec from the PRD acceptance criteria; (2) write failing tests for expected **and** failure behaviour; (3) implement the smallest passing code; (4) refactor with tests green. A PR that adds behaviour without a test that failed first is sent back. Tests are deterministic: a fixed clock (`Clock` port), seeded random draws, a fake AI provider, no network in unit or integration tests.

## 2. Test levels

| Level | Tool | Scope | Runs |
|---|---|---|---|
| Unit | Vitest | Domain and application logic with in-memory fakes: state machine, banding, eligibility, redaction, scoring maths, policies, quota guard, hash chain | Every PR |
| Integration | Vitest + Testcontainers (`pgvector/pgvector:pg17`) | Repositories, migrations, transactions, pg-boss jobs, idempotency, retrieval filter, retention purge, audit trigger | Every PR |
| Contract | Vitest + generated OpenAPI | Each `/api/v1` handler validates against its OpenAPI schema (request and response); port contract tests run each adapter (fake and real) against the same suite | Every PR (real adapters: nightly) |
| End-to-end | Playwright + axe, against Docker Compose with the fake AI provider and Mailpit | Critical journeys E2E-01..06 | Every PR (Chromium, mobile viewport 360×800); full browser set nightly |
| Security | Vitest + Playwright (SEC-*), ZAP baseline | 05 §4 | PR / pre-release |
| Performance | k6 (load), Lighthouse CI (pages) | PERF-01..03 | Pre-release; Lighthouse each PR on key pages |
| Accessibility | axe in every E2E page; manual TalkBack/NVDA pass | WCAG 2.2 AA | PR / pre-release |
| AI evaluation | `pnpm eval` (04 §7) | Model and prompt quality, fairness, leakage | Fake provider each PR; real models on demand, nightly and before release |

Mocks are only allowed at process boundaries (LLM, STT, SMTP, verifiers). The database is always real Postgres in integration and E2E.

## 3. Test catalogue

| ID | What it proves | Req |
|---|---|---|
| UNIT-PIPE-SM-01..n | Every allowed transition works; every disallowed one is rejected; **HUMAN transitions reject `system`/`ai` actors**; version conflicts are rejected | DEC-01..06, ADR-005 |
| UNIT-BAND-01..n | Band computed from scores and thresholds, boundary values (exactly at the threshold), invalid thresholds rejected | SCR-05, ASM-07 |
| UNIT-SCR-ELIG-01..n | Each eligibility rule: pass, fail, missing data, named failures | SCR-01 |
| UNIT-REDACT-01..n | Own-value, pattern and dictionary redaction in bn and en; `RedactedText` can only come from the redactor | SCR-03 |
| UNIT-AI-01..n | Schema validation, the evidence-substring check, the repair retry, quota guard budgets, fallback order, the `AI_DATA_CLASS` guard | ADR-006, SCR-04 |
| UNIT-ASM-01..n | Random MCQ draw balanced by topic and reproducible by seed; MCQ marking; server timer expiry; weighted combination | ASM-02, ASM-07 |
| UNIT-VIV-01..n | Panel overlap detection; reschedule rules (once, ≥ 24 h before) | VIV-01..02 |
| UNIT-ONB-01..n | Salary band check; approver ≠ drafter; offer expiry; check-in risk formula | ONB-01..05 |
| UNIT-AST-FILTER-01..n | Access level → allowed chunks, for every level pair | AST-03 |
| UNIT-AUDIT-01..n | Hash computation; canonical JSON; verify detects a modified, deleted or reordered entry | TRU-01 |
| UNIT-FAIR-01..n | Pass rates and adverse-impact ratio in whole numbers; n < 10 suppression; no single row fits fewer than 5 counts; the pause rule | TRU-03, TRU-05 |
| UNIT-APP-01..n | Application form validation (each field, file type by signature, size); consent required; idempotent duplicate apply | APP-02..04 |
| UNIT-PAUSE-01..n | Pause triggers (agreement < 85% over ≥ 20 samples; adverse-impact < 0.8 between two groups with n ≥ 10 that are also at least 3 standard errors apart); would-be declines route to review while paused; lifting requires HR admin + reason | DEC-07, TRU-05 |
| UNIT-JOB-01..n | Publish validation; config freezing and versioning | JOB-01, CAR-01 |
| INT-APP-01..04 | Apply with CV (multipart); duplicate apply is idempotent; late apply rejected; consent stored | APP-02..04 |
| INT-IAM-01..03 | OTP issue/verify limits; staff blocked before TOTP enrolment; session timeouts | APP-01, IAM-02 |
| INT-SCR-PARSE-01..n | PDF and DOCX extraction; scanned PDF → `needs_text_cv`; oversized or corrupt files | SCR-02 |
| INT-JOB-RETRY-01..n | Provider failure → retry with backoff → dead-letter → HR queue; quota exhaustion → deferred, not failed; handler idempotency on redelivery | SCR-07, ADR-011 |
| INT-ASM-01..n | Autosave and resume; audio upload retry is idempotent; accommodation path | ASM-03..06, ASM-08 |
| INT-VIV-CONC-01 | 20 concurrent bookings for one slot → exactly 1 succeeds | VIV-02 |
| INT-PIPE-CONC-01 | Two concurrent HR decisions on one application → one wins, one gets `conflict_version` | DEC-02 |
| INT-FBK-01..n | Every decline produces a feedback report; template fallback when the AI fails | FBK-01..03 |
| INT-ONB-01..n | Acceptance creates the employee at the position's level; check-ins scheduled once | ONB-03..05 |
| INT-AST-01..n | Candidate status tool returns only the session user's data; citations limited to retrieved chunks | AST-02, AST-04 |
| INT-KB-01..n | Publish re-indexes; unpublished never retrieved | JOB-03 |
| INT-PRC-01..n | Practice uses the practice bank only; daily caps | PRC-01..02 |
| INT-AUDIT-TAMPER-01 | `UPDATE`/`DELETE` on the audit log fails for `niyog_app`; a manual edit as owner is detected by verify | TRU-01 |
| INT-PAUSE-01 | Audit disagreements or a fairness breach trigger a pause, each with its own lift; the next would-be decline lands in the review queue; a lift does not pause again on the same people; the start of a pause is logged (the entry for a lift is not asserted yet) | DEC-07, TRU-05 |
| INT-RET-01 | Retention purge removes PII and files, keeps anonymised statistics, and leaves the audit chain valid | IAM-03 |
| INT-NTF-01..n | One email per transition (idempotency key); correct locale and template | NTF-01 |
| INT-FAIR-01..n | Who is counted and what passes; figures move only in whole tens; no exact count in the output | TRU-03, ANL-03 |
| INT-MAP-01..n | Mapping edits: one audit entry per real change, no typed name in it; roles; two admins at once | TRU-03, TRU-01 |
| INT-ANL-01..n | Funnel and time metrics match a reference SQL query on seed data; agreement, overrides and reviews match hand-counted fixtures | ANL-01, ANL-02, DEC-06 |
| SEC-AUTH-*, SEC-AUTHZ-MATRIX, SEC-IDOR-01, SEC-CSRF, SEC-XSS, SEC-UPLOAD, SEC-SESSION, SEC-ERR, SEC-REDIR | 05 §4 | IAM-01, S-rows |
| E2E-01 | Candidate: browse → sign in → apply → screened (advance) → email received in Mailpit → portal shows the assessment | CAR, APP, SCR |
| E2E-02 | Candidate completes stages 1–3, including the voice recorder with a fake audio stream → advanced to viva | ASM |
| E2E-03 | HR clears a blind borderline item (no identity visible) and an audit sample; candidate requests a review of a decline | DEC |
| E2E-04 | Candidate books a viva → panel scores → chair records selected | VIV |
| E2E-05 | HR drafts an offer, a different HR admin approves, the candidate accepts → onboarding email → the assistant switches to employee mode | ONB, AST-06 |
| E2E-06 | Practice session end to end | PRC |
| E2E-ANL | HR admin reads the dashboard, changes job, filters overrides, changes a mapping; a recruiter sees no fairness section and is refused on both sub-pages; 360 px and axe in both languages (`dashboard.spec.ts`) | ANL-01..03, DEC-06, DEC-07, TRU-03 |
| PERF-01 | k6: 50 virtual users browsing and applying for 10 min; non-AI p95 ≤ 500 ms, error rate < 1% | NFR |
| PERF-02 | 200 queued screenings with the fake provider at production latency settings → all processed, none duplicated | SCR-07 |
| PERF-03 | Lighthouse mobile: career page, job page, portal: LCP ≤ 2.5 s, CLS < 0.1, JS ≤ 170 KB | NFR, 02 §7 |
| EVAL-* | 04 §7 | SCR-03/04/06, ASM-05, FBK-01, AST-03 |

## 4. Test data

- `seed/` generates deterministic synthetic data from a fixed seed: the fictional company *Shapla Pharma Ltd.*, 3 positions (Medical Information Officer, Field Counsellor, Production Officer), 3 jobs, ~500 candidates with Bangla and English names from curated lists, CVs rendered to PDF/DOCX from templates, pre-computed scores, a question bank (≥ 45 MCQ per role, 4 scenarios, 5 voice questions, a practice bank) and 20 knowledge-base documents across levels 0–5.
- Fixtures for tests are built with factories (`buildApplication({ status: 'screen_review' })`) rather than shared mutable seed rows; each integration test runs in its own transaction or schema.
- No real personal data, ever, in any environment of this release.

## 5. Coverage and quality targets

- ≥ 80% line coverage and ≥ 70% branch coverage on `domain/` and `application/`; **100% of state-machine transitions and policy functions**.
- Every P0 requirement has at least one passing automated test before it's marked done in PRD §11.
- Flaky tests are quarantined within a day and fixed within a week.

## 6. Test reporting

CI publishes JUnit results, coverage, the Playwright HTML report, the Lighthouse report, the eval reports and the OpenAPI spec as artifacts. The RTM status column in PRD §11 is updated from these when a requirement is verified.
