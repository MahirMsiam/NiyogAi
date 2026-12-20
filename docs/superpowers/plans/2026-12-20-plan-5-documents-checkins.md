# Plan 5 — Onboarding Documents and Check-ins: Implementation Plan

**Status (2026-12-20):** DRAFT for the architecture gate. Nothing is built, tested or deployed. Written from the design doc and a read of `origin/main` at `e0dbcbf`; no command here has been run. Execution waits for the owner's review of the design doc. **Owner answers needed first: D1–D8 in the design doc (documents, questions and thresholds, alert recipients and content, retention, encryption, numbering).** This plan builds the proposed defaults.

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development (recommended) or superpowers:executing-plans. Steps use checkbox syntax.

**Goal:** A new employee uploads NID and certificates, a verifier port checks them and only mismatches reach HR; scheduled check-ins at days 7, 30, 60, 90 produce a rule-based band and a high band alerts the manager and HR with no answers. Tests try to break P1–P6.

**Architecture:** Grow the `onboarding` module (documents, check-ins). `DocumentVerifier` port with a `FakeVerifier`; NID encrypted with `shared/crypto/aead`; files through `FileStore`; check-ins by delayed events like `OfferExpiryDue`. **No new dependencies.**

**Spec:** `docs/superpowers/specs/2026-12-20-plan-5-documents-checkins-design.md`; `docs/01-prd.md` ONB-04/05; ADR-012, ADR-018; Plan 4 plan for the pattern.

## Two PRs

| PR | Tasks | Migration | Merge order |
|---|---|---|---|
| 1. Documents and verifier | A1–A5 | `0026_onboarding_documents` | first |
| 2. Check-ins and alert | B1–B5 | `0027_onboarding_checkins` | after PR 1 (journal `when` must be later than every merged migration) |

## Global Constraints

- No new dependencies; cost $0; synthetic data.
- Module rules: modules import each other only through `index.ts`; `domain/` imports only `shared/kernel`; `pnpm depcruise` clean incl. `no-circular`. Handlers only parse (Zod), call one service, return a `Result`.
- Employee routes: role `employee`, read from the DB each request; HR = `hr_recruiter`, `hr_admin`; `sys_admin` has no document or check-in powers. Another user's id returns `not_found`.
- Every POST replays by `Idempotency-Key`. Every UI string in `messages/bn.json` and `messages/en.json`.
- Audit entries: same transaction as the change, IDs and bands only, never NID numbers, names, answers or scores.
- The NID number and scan never appear in a response (except the owner's own download and the audited HR file view), log line, job payload or audit entry.
- The fake verifier is refused outside `dev|test|demo` and with `AI_DATA_CLASS=real` (startup fails).
- Semgrep: no string-built SQL even in tests; no `process.env` outside config; no `dangerouslySetInnerHTML`.
- Conventional Commits by the repo owner, **no AI attribution lines**.
- Before every push: `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm depcruise`, `pnpm test`. Integration and e2e need Docker Desktop. The CRLF working-copy change in `src/shared/ai/quota.int.test.ts` is ignored.

## Review Focus (likeliest misses first)

1. **NID in plaintext anywhere:** DB, API, audit, logs, job payloads, error messages (A2, A3).
2. **Verifier failure marks a file `verified`** (crash, timeout, malformed result): must stay `pending` and retry (A3).
3. **Two `CheckInDue` for one day, or `EmployeeCreated` redelivered:** one row each (B1).
4. **Alert content:** no answers, score or free text, once per check-in, only `high`, never `missed` (B3).
5. **Another employee's or a staff user's access to documents and check-ins** (A4, B4).
6. **Job config version without the new threshold keys:** old frozen versions must still work with defaults (B2).
7. **Retention job deletes a file the replace flow already deleted, or leaves the encrypted number behind** (A5).

---

## PART A: PR 1, Documents and verifier (ONB-04)

### File map

| Path | Holds |
|---|---|
| `src/modules/onboarding/infrastructure/schema.ts`, `drizzle/0026_onboarding_documents.sql` | `documents` |
| `src/modules/onboarding/domain/document.ts` | types, NID format, status rules |
| `src/modules/onboarding/application/{verifier-port,documents,document-review}.ts` | port, employee and HR services |
| `src/modules/onboarding/infrastructure/fake-verifier.ts` | `FakeVerifier` + seeded lists |
| `src/shared/config/config.ts` | `DOCUMENT_VERIFIER` (`fake`), guard with `AI_DATA_CLASS` |
| `src/app/api/v1/me/documents/**`, `src/app/api/v1/staff/documents/**` | routes |
| `src/app/[locale]/(employee)/me/onboarding/**`, `(staff)/staff/documents/**` | pages |

### Task A1: Schema and domain (P1, P2)

**Files:** schema + migration, `domain/document.ts`, tests `onboarding-schema.int.test.ts` (extend), `domain/document.test.ts`.

- [ ] **Step 1: Failing tests.** `document.test.ts`: NID accepted at 10, 13 and 17 digits, refused at 9, 11, 18, with letters, empty, with spaces and Bangla digits (normalise Bangla digits to ASCII first, test both); `last4` helper; status transition table (`pending→verified|needs_review`, `needs_review→accepted|replaced`, `verified→replaced`; nothing leaves `replaced`). Schema int test: CHECK `type IN ('nid','certificate')`, CHECK `status` values, partial unique index allows a new row after `replaced`, `nid_number_enc` is NOT NULL when `type='nid'`.
- [ ] **Step 2: Run** `pnpm test document` and `pnpm test:int onboarding-schema`. Expected: FAIL.
- [ ] **Step 3: Implement** schema, migration `0026` (journal `when` later than `0025`), domain helpers. Run `pnpm db:generate` only if the repo does; otherwise hand-write like `0024`.
- [ ] **Step 4: Run** the same plus `pnpm typecheck && pnpm depcruise`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(onboarding): add the documents table and rules`

### Task A2: Upload and the encrypted NID (P1, P2)

**Files:** `application/documents.ts`, `index.ts` (wire `documents`), tests `documents.int.test.ts`.

**Interfaces:** `documents.upload(employeeUserId, input: { type; slot; claim; nidNumber?; file: {bytes; fileName} }): Promise<Result<DocumentView>>`; `documents.listMine(userId)`; `documents.fileForOwner(userId, id)`. `DocumentView` holds `nidLast4`, never the number or ciphertext.

- [ ] **Step 1: Failing int tests.** Happy path stores a `pending` row, the scan encrypted (bytes in `storage.files` differ from the upload and decrypt back), `nid_number_enc` not equal to the number; a raw `SELECT *` over both tables contains no substring of a sentinel NID number or sentinel file text. Refused: wrong MIME by signature, a `.pdf` name with PNG bytes accepted by signature rule only, 5 MB + 1 byte, wrong role (candidate, staff), another employee's slot, unknown type. Replace: second upload for the same slot marks the first `replaced` and deletes its NID scan file; the old encrypted number is nulled. Re-upload with the same `Idempotency-Key` returns the first response. Audit row exists with IDs only (assert no sentinel in `audit_log.data`). One outcome per failed validation: nothing stored.
- [ ] **Step 2: Run** `pnpm test:int documents`. Expected: FAIL.
- [ ] **Step 3: Implement.** One transaction: lock the employee row, write file via `FileStore.put` (NID scan bytes passed through `encrypt` as base64 string, ciphertext stored), write row, audit, publish `DocumentUploaded`. Key from `deps.dataEncryptionKey`.
- [ ] **Step 4: Run** the int test and `pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(onboarding): employees upload documents, NID encrypted`

### Task A3: Verifier port, fake and the verify job (P3)

**Files:** `application/verifier-port.ts`, `infrastructure/fake-verifier.ts`, verify handler in `application/documents.ts`, config guard, tests `verifier.int.test.ts`, `config.test.ts` (extend), `fake-verifier.test.ts`.

- [ ] **Step 1: Failing tests.** Unit: `FakeVerifier` returns `match` for a well-formed NID, `mismatch` for a seeded number, `unreadable` for an empty PDF, `match`/`mismatch` for certificate titles by the seeded list. Int: `DocumentUploaded` handler sets `verified` on match; `needs_review` plus an HR email (`document_review`, body asserted to contain no name, number or file text) on mismatch and unreadable; a verifier that **throws** or returns an unknown outcome leaves the row `pending` and the job fails for retry (never `verified`); the handler is idempotent on redelivery; a row already `replaced` is skipped. Config: `DOCUMENT_VERIFIER=fake` with `APP_ENV=production`, and with `AI_DATA_CLASS=real`, fails startup; allowed in `dev|test|demo`.
- [ ] **Step 2: Run** the three files. Expected: FAIL.
- [ ] **Step 3: Implement** port, fake, handler and config check. The decrypted number lives only in the handler's scope.
- [ ] **Step 4: Run** `pnpm test && pnpm test:int verifier && pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(onboarding): swappable document verifier with a fake for the demo`

### Task A4: Routes, HR review and pages (P1, P3)

**Files:** routes and `application/document-review.ts`, `index.ts`, pages, messages, tests `documents-routes.test.ts` (route walk), `document-review.int.test.ts`.

**Interfaces:** `review.list(actor, {status})`; `review.openFile(actor, id)` (writes `document.viewed` audit); `review.resolve(actor, id, {action: 'accept'|'request_new', reason})`.

- [ ] **Step 1: Failing tests.** Route walk: every POST under `me/documents` and `staff/documents` requires `Idempotency-Key` and a session; roles enforced (candidate, panel, `sys_admin`, another employee: refused or `not_found`). Int: HR lists only `needs_review`; opening a file audits once per open; `accept` needs a reason ≥ 10 characters and sets `accepted`; `request_new` emails the employee (`document_reupload`) and leaves the row `needs_review` until a replacement arrives; a verified document cannot be resolved; two HR users resolving at once: one succeeds, one `conflict`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** with the existing `requireStaff` and the employee session helper (read it first). Pages follow `02-design-system.md`; checklist shows missing, pending, verified, needs attention.
- [ ] **Step 4: Run** `pnpm test && pnpm test:int document-review && pnpm lint && pnpm typecheck && pnpm depcruise`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(onboarding): HR reviews document mismatches`

### Task A5: Retention, seed, email wording, E2E (P2)

**Files:** retention job, `seed/documents.ts`, templates (`document_review`, `document_reupload`), `tests/e2e/documents.spec.ts`, docs amendments.

- [ ] **Step 1: Failing tests.** Retention int: an employee 91 days past joining has the NID number and scan deleted, `nid_last4` and status kept, certificates untouched; at 89 days nothing; running twice is a no-op; a row whose scan was already deleted by replace does not throw. E2E (bn viewport mobile): employee uploads NID (match) and a certificate on the seeded mismatch list; HR accepts with a reason; Mailpit received `document_review` (match Bangla subject too).
- [ ] **Step 2: Run** the int test. Expected: FAIL.
- [ ] **Step 3: Implement**; add the welcome email's "documents to bring" line pointing to `/me/onboarding`; amend `03 §D/E/F`, ADR-012 verifier note, PRD ONB-04 traceability.
- [ ] **Step 4: Full checks and the e2e recipe** (compose, migrate, seed, build, start on 3100, `pnpm test:e2e --project mobile --workers=1 tests/e2e/documents.spec.ts`; `docker compose down -v`). Record any NOT VERIFIED.
- [ ] **Step 5: Commit** `feat(onboarding): retention for NID data, seed and e2e for documents`

---

## PART B: PR 2, Check-ins and the alert (ONB-05)

### File map

| Path | Holds |
|---|---|
| `src/modules/onboarding/infrastructure/schema.ts`, `drizzle/0027_onboarding_checkins.sql` | `check_ins` |
| `src/modules/onboarding/domain/checkin.ts` | questions, score, band, schedule dates |
| `src/modules/jobs/domain/config.ts` | `checkInHighBelow`, `checkInMediumBelow`, `checkInLeaveAtMost` with defaults |
| `src/modules/onboarding/application/{checkins,checkin-handlers}.ts` | scheduler, answer service, alert publisher |
| `src/modules/notify/application/templates.ts` | `checkin_due`, `checkin_alert` (+ welcome notice paragraph) |
| `src/app/api/v1/me/check-ins/**`, `staff/check-ins/**`, pages | routes and UI |

### Task B1: Schema, domain, scheduling (P4)

- [ ] **Step 1: Failing tests.** `checkin.test.ts`: `dueDates(joiningDate)` gives day 7/30/60/90 at 09:00 Asia/Dhaka; past dates are dropped; `score([..])` and `band()` table-driven at 2.49, 2.5, 3.49, 3.5, and "question 4 = 2 with mean 4.0 is high", "question 4 = 3 with mean 3.2 is medium"; answers outside 1–5, wrong count, non-integers rejected. Int: handler on `EmployeeCreated` publishes four delayed `CheckInDue`; redelivery publishes nothing new (check unique key and a scheduled-job count); `CheckInDue` twice creates one `open` row and sends one `checkin_due` email.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** schema, migration `0027`, domain, scheduling handlers.
- [ ] **Step 4: Run** unit + int + `pnpm typecheck && pnpm depcruise`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(onboarding): schedule check-ins for new employees`

### Task B2: Thresholds in job config (P5)

- [ ] **Step 1: Failing tests.** `config.test.ts`: the three keys have defaults (2.5, 3.5, 2) and ranges (1–5, high < medium); an old frozen config version without the keys parses with defaults; `high ≥ medium` refused.
- [ ] **Step 2–4:** run, implement in `config.ts`, `getConfigVersion` returns the keys, run `pnpm test:int jobs`.
- [ ] **Step 5: Commit** `feat(jobs): check-in risk thresholds in the job config`

### Task B3: Answer, band and alert (P4, P5, P6)

- [ ] **Step 1: Failing int tests.** Answer happy path stores answers, score, band, `rules_version`, audit with band only; a second answer `conflict`; an answer after `missed` refused; another employee's id `not_found`; a staff user refused; missing "I understand" tick on the first check-in `validation_failed`; high band publishes `CheckInRiskHigh` in the same transaction (force a failure after the publish: neither the answer nor the event persists); the alert handler sends one email to the manager and one to each `hr_admin`, each once on redelivery; its body contains none of the answers, the score or the band number (sentinel test); medium, low and `missed` send nothing; the `CheckInClosed` event marks an unanswered open check-in `missed` and does nothing to an answered one.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Lock order: employee row, check-in row, write, audit, publish last. Thresholds from the config version frozen on the employee's application.
- [ ] **Step 4: Run** `pnpm test && pnpm test:int checkins && pnpm typecheck && pnpm depcruise`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(onboarding): answer check-ins, band the result, alert on high risk`

### Task B4: Routes and pages (P1, P6)

- [ ] **Step 1: Failing tests.** Route walk (Idempotency-Key, roles); `GET /staff/check-ins?band=high` returns employee name, day and band and **no answers key** (shape test); an employee lists only their own; the page renders the notice text in `bn` and `en`.
- [ ] **Step 2–4:** implement routes and pages (1–5 scale as a radio group, four questions, keyboard and screen-reader labels, mobile first); run `pnpm test && pnpm test:int && pnpm lint`.
- [ ] **Step 5: Commit** `feat(onboarding): check-in pages and HR follow-up list`

### Task B5: Seed, E2E, docs, wrap-up

- [ ] **Step 1:** seed an employee with check-ins in each state. E2E (mobile, `bn` and `en`): answer day 7 low then a second employee high; Mailpit shows the alert, asserting the body has no answers and the subject matches the Bangla or English template.
- [ ] **Step 2:** amend `03 §D/E/F`, PRD ONB-05 row, hub note; run the full recipe; list NOT VERIFIED (HR wording, Bangla, SMTP, real clock timing of the delayed events, thresholds with real data).
- [ ] **Step 3: Independent review** (opus reviewer reads each PR before it opens).
- [ ] **Step 4: Commit** `feat(onboarding): seed and e2e for check-ins`

## After merge

Update the hub note Log and Next actions and `E:\Brain\05 Me\Agent Log.md`; Plan 6 (assistant and practice) is next.
