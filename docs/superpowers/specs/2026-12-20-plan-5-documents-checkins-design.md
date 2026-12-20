# Plan 5 — Onboarding documents and 90-day check-ins: design

**Status:** DRAFT for the architecture gate (2026-12-20). Nothing is built. Base: `origin/main` at `e0dbcbf` (Plans 1–4 merged). Branch `docs/plan-5-onboarding`.
**Spec it extends:** `docs/01-prd.md` ONB-04, ONB-05 (ONB-06 is P2, see non-goals); `docs/03-architecture.md` §D (`EmployeeCreated`, `CheckInRiskHigh`), §F (tables, NID encryption); `docs/adr/ADR-012-adapters-migration.md` (`IdentityVerifier`, `CertificateVerifier`, fake adapters), `ADR-018-file-storage.md`; Plan 4 design for the `onboarding` module this plan grows.

**Owner questions are open.** The owner has not yet answered the six questions below. Every answer is built here as a **proposed default** (marked P). Change any of them at the gate; nothing is coded until then.

## Intent and why

A new hire (`employee`, created by Plan 4) must hand over identity and education documents, and the company wants to hear early if they are about to leave. The standing concern from Plans 3–4 holds: **people decide, and the system can prove nothing else could have.** A verifier may say "match" or "mismatch"; it may never reject a person. A risk score may raise an alert; it never changes employment. Both handle sensitive personal data, so the proof of who can see what matters more than polish.

| # | Guarantee | Source |
|---|---|---|
| P1 | Only the employee who owns a document can upload, replace or read it; HR roles read it only through an audited endpoint; any other user gets `not_found`. | ONB-04 |
| P2 | The NID number and the NID scan are encrypted at the application level (AES-256-GCM, `DATA_ENCRYPTION_KEY`). No response, log line or audit entry holds the full number; HR sees the last four digits. | 03 §F |
| P3 | The verifier is a port. Its outcome is `match`, `mismatch` or `unreadable`. Only `mismatch` and `unreadable` reach HR; a person resolves each one (accept with a reason, or ask for a new upload). The verifier never rejects. A fake verifier cannot start outside `dev`, `test` or `demo`, nor with `AI_DATA_CLASS=real`. | ONB-04, ADR-012 |
| P4 | Each check-in (day 7, 30, 60, 90) is created once per employee and answered once; an answer after it closed is refused. | ONB-05 |
| P5 | The score is rule-based and deterministic: same answers, same band. An alert is sent only for the `high` band, once per check-in, and carries the employee's name and the day only, **never the answers, the score or the band**. | ONB-05 |
| P6 | The employee is told in advance, in the welcome email and again before their first check-in, that a high result alerts their manager and HR, and what is shared. | ONB-05, J5 |

## Goals, non-goals, anti-goals

**Goals:** ONB-04 (checklist, upload, verifier port with a fake, HR mismatch queue); ONB-05 (scheduled check-ins, rule-based band, alert); a suite that tries to break P1–P6.
**Non-goals:** ONB-06 HRIS export (P2 in the PRD; the port is one line and nothing needs it now: deferred, say if you want the no-op port anyway); real NID or certificate verification (adapter later); OCR; malware scanning (RA-01); free-text answers in check-ins (P: none, see D3); employee exit or deactivation; the assistant (Plan 6); analytics (Plan 7).
**Anti-goals:** a verifier result or risk band that changes someone's employment without a person; the NID number or scan readable by anyone but the owner and audited HR; an alert that tells a manager what an employee answered.

## Constraints

Plans 1–4 carry over: no new dependencies; cost $0; synthetic data; module rules including `no-circular`; handlers only parse and call one service; every UI string in `messages/bn.json` and `messages/en.json`; every POST replays by `Idempotency-Key`; Semgrep forbids string-built SQL; Conventional Commits by the repo owner, **no AI attribution**. Files go through `FileStore` (Postgres `bytea`, 5 MB cap, type by signature, ADR-018). The check-in time rules use the delayed-event pattern from `OfferExpiryDue`. The reporting manager is only a name and email (Plan 4 D5): **no portal account**, so the alert is a plain email with no link into the app.

## Approaches considered

| | How | Trade-off |
|---|---|---|
| **A. Grow `onboarding`, ports in the module (proposed)** | Tables `documents` and `check_ins` beside `employees`; `DocumentVerifier` port in `application/`, `FakeVerifier` in `infrastructure/`; check-ins scheduled by a handler on `EmployeeCreated` using delayed events. Two PRs. | Matches ADR-012 and Plan 4's pattern; no new module. `onboarding` gets bigger. |
| B. New `documents` module | Separate bounded context. | More wiring (index, depcruise rules) for one table and a port; ADR-003 puts documents in `onboarding`. Dropped. |
| C. Check-ins as a recurring cron scan | One job scans for due check-ins daily. | Simpler to reason about but misses on downtime and needs a scan index; delayed events are already the project pattern. Dropped. |

## Design

### Documents (PR A, ONB-04)

**Checklist (P, D1).** Two required items per employee: `nid` (number + scan) and `certificate` (title + year + file; one to three entries, the highest degree first). No photo, no bank details (YAGNI; add by config later). The employee page lists what is missing, pending, verified, or needs attention.

**Tables** (migration `0026`, `onboarding` schema): `documents`: `id`, `employee_id`, `type` (`nid | certificate`), `status` (`pending | verified | needs_review | accepted | replaced`), `file_id`, `file_sha256`, `nid_number_enc`, `nid_last4`, `claim` (jsonb: certificate title/year; never the NID), `verifier` (adapter name), `outcome` (`match | mismatch | unreadable`), `outcome_reason` (fixed code, no personal data), `reviewed_by`, `reviewed_at`, `review_reason`, `created_at`. A new upload for the same slot marks the old row `replaced` (kept for audit, its file deleted for NID). Partial unique index: one non-`replaced` row per `(employee_id, type, slot)`.

**Flow.**

| Step | Actor | What happens |
|---|---|---|
| Upload | the employee | `POST /me/documents` multipart, `Idempotency-Key`. Size, MIME by signature (PDF, JPEG, PNG), name normalised. NID: number validated by format (10, 13 or 17 digits), number and scan encrypted (P2), `nid_last4` stored in clear. Row `pending`; `DocumentUploaded` published; verify job enqueued. |
| Verify | system job | Calls `DocumentVerifier.verify(...)`. `match` → `verified`. `mismatch`/`unreadable` → `needs_review`, HR email (`document_review`, no personal data in the body, link to the queue). Verifier crash: job retries, row stays `pending`, never silently `verified`. |
| Review | HR (`hr_recruiter`, `hr_admin`) | `GET /staff/documents?status=needs_review`; open one (audited view) to see the scan and the last four digits; `POST /staff/documents/{id}/review` with `accept` (reason ≥ 10 characters) or `request_new` (employee emailed `document_reupload`). |
| Replace | the employee | A new upload replaces the old one; the verify flow runs again. |

**Port.** `DocumentVerifier { verify(input: { type; claim; fileBytes; mime; nidNumber? }): Promise<{ outcome; reason }> }`. The input carries the decrypted NID number only inside the job, never logged. `FakeVerifier`: NID format check plus a **seeded mismatch list** (specific numbers in `seed/`) and `unreadable` for an empty PDF; certificate: `match` unless its title is on a seeded list. Config selects the adapter; the fake is refused outside `dev|test|demo` and with `AI_DATA_CLASS=real` (startup fails).

**Retention (P, D4).** Documents of an employee are kept while they are employed. The NID **number and scan** are deleted 90 days after the joining date by a scheduled job (the verified status and the last four digits stay); certificates stay. The demo has no exit process, so the job is the only deletion; the retention policy is the owner's to confirm and HR's to approve before real data (PRD IAM-03 covers non-hired candidates only).

### Check-ins (PR B, ONB-05)

**Schedule.** A handler on `EmployeeCreated` publishes four delayed `CheckInDue` events at `joining_date + 7/30/60/90 days` (Asia/Dhaka, 09:00). The handler is idempotent; `check_ins` has `UNIQUE(employee_id, day)`. If the employee record already exists with a joining date in the past, only the days still in the future are scheduled.

**Tables** (migration `0027`): `check_ins`: `id`, `employee_id`, `day`, `due_at`, `status` (`open | answered | missed`), `answers` (jsonb array of four integers 1–5), `score` (numeric), `band` (`low | medium | high`), `rules_version`, `answered_at`, `alert_sent_at`, `created_at`.

**Flow.** `CheckInDue` creates the row `open` (idempotent on the unique key) and emails the employee (`checkin_due`). A second delayed event `CheckInClosed` at `due_at + 7 days` marks an unanswered check-in `missed`. The employee answers at `POST /me/check-ins/{id}` (their own only, once, while `open`). The service stores answers, computes the score, writes the band, audits (IDs and band only), and, if the band is `high`, publishes `CheckInRiskHigh` in the same transaction. The notify handler sends the alert once (idempotency key `checkin_alert:{id}:{recipient}`).

**Questions (P, D2),** each answered 1 (strongly disagree) to 5 (strongly agree), no free text (D3):

1. I understand what is expected of me in my role.
2. I get the support I need from my manager and team.
3. My workload, hours and conditions are manageable.
4. I see myself still working here in six months.

**Rule (P, D2).** `score` = mean of the four answers. Band: `high` if score < 2.5 **or** question 4 ≤ 2; `medium` if score < 3.5; otherwise `low`. The thresholds are in the frozen job config version (`checkInHighBelow` 2.5, `checkInMediumBelow` 3.5, `checkInLeaveAtMost` 2), so HR changes them without code; `rules_version` records which were used. A `missed` check-in is **not** high risk and sends no alert (silence is not a signal about the person).

**Alert (P, D3).** Recipients: the reporting manager's email from the employee record, and every active `hr_admin`. The email says: "{name}'s day-{n} check-in needs a follow-up. Please speak with them this week." It contains **no answers, no score, no band number**, only that follow-up is advised. HR also sees the band and day in `GET /staff/check-ins?band=high`; HR never sees the answers either (the employee sees their own history only). **Why:** answers are a personal opinion given to be helped, not to be reported on; sharing the band is the least that makes the alert useful.

**Employee notice (P6).** The `onboarding_welcome` email gains a short paragraph; the first check-in page shows the same text and a required "I understand" tick (stored with the answer, with the text version) before the first submit. Wording is synthetic and not HR-reviewed.

**Routes.** `GET /me/documents`, `POST /me/documents`, `GET /me/documents/{id}/file` (owner download, `Content-Disposition: attachment`); `GET /staff/documents`, `GET /staff/documents/{id}/file` (audited), `POST /staff/documents/{id}/review`; `GET /me/check-ins`, `GET /me/check-ins/{id}`, `POST /me/check-ins/{id}`; `GET /staff/check-ins`. Pages: `/me/onboarding` (checklist, check-ins), `/staff/documents`. Employee routes require role `employee` (read from the DB each request).

## Decisions (proposed defaults; owner to confirm or change)

| # | Question | Proposed default |
|---|---|---|
| D1 | Document types | `nid` (number + scan) and `certificate` (one to three). No photo, no bank. |
| D2 | Check-in questions and thresholds | The four above, 1–5; mean < 2.5 or "see myself here" ≤ 2 is high; < 3.5 medium. In job config. |
| D3 | Who gets the alert and what it says | Manager email and all `hr_admin`; band only (no answers, no score, no comment). No free-text field at all. |
| D4 | Retention | NID number and scan deleted 90 days after joining; certificates kept while employed. HR approves before real data. |
| D5 | Encryption | NID number and NID scan encrypted with AES-256-GCM; certificates stored as plain files. Key rotation is not built (single key; shortcut). |
| D6 | Plan numbering | This is Plan 5. Plan 6 = assistant and practice; Plan 7 = analytics and fairness (unchanged from Plan 4 D10). |
| D7 | Unreadable verifier result | Goes to HR like a mismatch (otherwise the file would sit unverified). |
| D8 | ONB-06 HRIS | Deferred (P2). |

## Test plan (what "proved" means)

Failing-first tests that try to break each guarantee:

- **P1:** another employee, a candidate, a `sys_admin`, a panel member each read or replace a document: `not_found` or `forbidden`; an HR read writes an audit entry; a staff user cannot upload for an employee.
- **P2:** a database dump of `onboarding.documents` holds no plaintext NID number or scan bytes; sentinel NID numbers never appear in any API response, audit row, log capture or job payload; wrong key fails to decrypt.
- **P3:** a verifier returning `mismatch` or throwing never sets `verified`; every `needs_review` row needs a person to resolve; `accept` needs a reason; the config refuses the fake in production and with real data.
- **P4:** two simultaneous `CheckInDue` for the same day create one row; answer twice, answer after `missed`, answer another employee's check-in, answer out of range or with five answers: all refused; re-delivery of `EmployeeCreated` schedules nothing new.
- **P5:** table-driven boundary tests on the score (2.49, 2.5, 3.49, 3.5, and the question-4 rule); alert sent once for a high answer and never for medium, low or missed; the alert body contains none of the answers; HR cannot read answers through any route.
- **P6:** the welcome email and first check-in page carry the notice; submit without the tick is refused.
- E2E: employee uploads NID (match) and a certificate that the fake flags, HR accepts it with a reason; a day-7 check-in is answered low and high (Mailpit receives the alert), in `bn` and `en`, mobile viewport.

## Amendments this plan makes to the architecture doc

`03 §D`: `DocumentUploaded` (onboarding → onboarding verify job), `CheckInDue`, `CheckInClosed` (delayed), `CheckInRiskHigh → notify` kept. `03 §E`: the routes above. `03 §F`: `documents`, `check_ins`. PRD traceability rows ONB-04, ONB-05 updated on merge. `ADR-012`: the verifier ports are named `DocumentVerifier` (one port for NID and certificates) instead of two; the split is easy later.

## Left to the builder

Table and file names beyond those above; Zod schemas; exact Bangla and English strings; page layout within `02-design-system.md`; how the staff documents page lists employees without exposing them to non-HR; seed data for an employee with documents in each state and a check-in in each state; whether the retention job runs through pg-boss `schedule` or a delayed event at joining + 90 days (the builder picks the one the repo already uses).

## Status of evidence

Nothing here is implemented, tested or verified. Claims about current code were read on `origin/main` at `e0dbcbf`: the `onboarding` module layout, `FileStore`, `readUpload`, `aead.ts`, the notify template table and the delayed-event `startAfter` option. **Not checked:** the exact employee-role session helper; the audit action naming for a read; whether `notify` can address a raw email (the manager's) outside the user table (Plan 4's `offer_ready` suggests yes); the job-config version's migration path for the two new threshold keys. **NOT VERIFIED forever by this plan:** HR review of the wording and the Bangla strings, real NID or certificate verification, real SMTP, and the retention periods (owner and HR decision).
