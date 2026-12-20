# Plan 4 — Offers, Employee Record and the `not_selected` Report: Implementation Plan

**Status (2026-12-20):** DRAFT for the architecture gate. Nothing is built, tested or deployed. Written from the design doc and a read of `origin/main` at `0b0a204`; no command in this plan has been run. Execution waits for the owner's review of the design doc and this plan. **Owner answers needed first: D11 (a person with two offers) and D12 (hold the no-show notice for HR); this plan builds the proposed defaults.**

**Part A status (2026-12-20, branch `feat/plan-4-offers`):** IMPLEMENTED: onboarding module (offer drafting, approval by a second admin, withdraw, accept, decline, expiry), the `EmployeeCreated` identity handler, offer routes with idempotency, offer pages, seed (`seed/offers.ts`) and the route-walk guarantees test. Unit and integration tests pass. NOT VERIFIED: E2E-05 and the offer pages' browser spec were not run (no `pnpm seed`, no compose stack); HR has not reviewed the letter wording or the Bangla strings; the salary unit "BDT per month" (D7) is an assumption; `accept_ip` is correct only when `TRUSTED_PROXY_HOPS` matches the real proxy chain; concurrency was tested with 2 callers, not 20; real SMTP was not tried; the accept and expiry transactions take pooled connections (audit, notify, publish) while the global audit lock is held, so pool exhaustion under heavy load is a documented residual risk, not tested. Part B (FBK-05) is not started in this branch.

**Status of Part B (2026-12-20):** B1-B4 implemented on branch `feat/plan-4-viva-feedback`. Verified by running: `pnpm test` (52 files, 477 tests), `pnpm test:int` (33 files, 352 tests, includes the B2 handler, B3 route and seed tests), `pnpm lint`, `pnpm typecheck`, `pnpm depcruise`, `pnpm format:check`, `pnpm build`. NOT VERIFIED: `tests/e2e/viva-feedback.spec.ts` (written, never run: needs the compose stack and `pnpm seed`), axe results in `en` and `bn`, the email arriving in Mailpit, and `viva-flow.spec.ts` against the seed change. Bangla text is synthetic, not HR-reviewed. Part A is not covered by this line.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** After the viva, HR drafts an offer, a second admin approves it, the candidate accepts by typing their name, and an employee record exists; candidates who end `not_selected` or `lapsed` get an honest report built only from the panel's averaged ratings, released by a person. Tests try to break guarantees O1–O5 and F1.

**Architecture:** A new `onboarding` module (offers, employees). It reuses Plan 3's guard registry: `send_offer`, `accept_offer`, `decline_offer` and the new `withdraw_offer` are guarded events, refused unless the offer row is in the matching state. Each action is one transaction through `pipeline.transitionInTx` (offer row first, transition last). The access-level change is an idempotent `identity` handler on `EmployeeCreated`. FBK-05 lives in `scheduling` (it owns the ratings; `evaluation` importing `scheduling` would be a cycle).

**Tech Stack:** The Plan 1–3 stack (Next.js, Drizzle, pg-boss, vitest, Playwright). **No new dependencies.**

**Spec:** `docs/superpowers/specs/2026-12-20-plan-4-offers-onboarding-design.md` (owner review pending; D1–D10 proposed). Also `docs/01-prd.md` ONB-01..03, FBK-05; `docs/03-architecture.md` §B, §D, §E, §F; `docs/adr/ADR-019-offer-letter-rendering.md`; the Plan 3 design and plan for the pattern.

## Two PRs

| PR | Tasks | Migration | Merge order |
|---|---|---|---|
| 1. Offers and employee record | A1–A8 | `0024_onboarding` | first |
| 2. `not_selected` and `lapsed` reports | B1–B4 | `0025_viva_feedback` (`0024` if PR 1 is not merged) | after PR 1, or independent (nothing in B reads A) |

Plan 5 (not in this plan): documents and verifier (ONB-04), check-ins and risk alert (ONB-05).

## Global Constraints

- No new dependencies; running cost $0; synthetic data.
- Module rules: modules import each other only through `index.ts`; `domain/` imports only `shared/kernel`; `pnpm depcruise` clean, **including `no-circular`, which counts type-only imports**. No business logic in `src/app/**`: handlers parse with Zod, call one service, return a `Result`.
- HR = `hr_recruiter` and `hr_admin`; approver = `hr_admin`, never the drafter; `sys_admin` has no offer or report powers. Staff endpoints use `requireStaff` (role and completed 2FA). Another user's id returns `not_found`.
- Every POST replays by `Idempotency-Key`. Every UI string is in `messages/bn.json` and `messages/en.json`.
- Audit entries are written in the same transaction as the change and hold IDs only, never salary, names, comments or report text.
- Lock order: application row first (`pipeline.lockStatus`), then the offer row, then write the offer, then call `transitionInTx` last (it appends the audit entry).
- Offer expiry: `offerExpiryDays` default 7, range 1–30. Letter: `offer-letter-v1`, synthetic wording, not HR-reviewed; salary shown as "BDT per month" (unconfirmed assumption D7).
- Report bands: strong ≥ 4.0, ok ≥ 3.0 and < 4.0, to improve < 3.0. No numbers, comments or names in the candidate-facing report.
- Semgrep gate: no string-built SQL, even in tests; use bound parameters.
- Conventional Commits authored by the repository owner, **no AI attribution lines**.
- Before every push: `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm depcruise`, `pnpm test`. Integration and e2e need Docker Desktop. e2e recipe: `pnpm db:migrate` and `pnpm seed --candidates 60` on the LOCAL compose db only, `pnpm build`, then `AUTH_RATE_LIMIT_PER_MIN=1000 AI_FAKE=1 APP_URL=http://localhost:3100 pnpm start --port 3100`, then `pnpm test:e2e --workers=1 <spec>`. The working-copy CRLF makes `src/shared/ai/quota.int.test.ts` show as modified; ignore it.

## Review Focus

The failure modes the spec implies that a reader is most likely to miss, most likely first. Each has a test in the task named after it.

1. **Approver is not the drafter, three ways** (service, `send_offer` guard, DB CHECK): try each alone (A3, A4).
2. **Two accepts at once, or accept racing decline or expiry:** one employee row, one welcome email (A5).
3. **Accept at or after `expires_at` while the expiry job has not run:** refused (A5).
4. **Stale expiry job after withdraw-and-redraft:** the new offer survives (A5).
5. **`withdraw_offer` guard cannot be satisfied by an old `withdrawn` row** (A4).
6. **The identity handler never touches a staff user and re-delivery changes nothing** (A5).
7. **A draft or unreleased report is invisible to the candidate; the chair cannot release** (B2, B3, B4).
8. **A reopened (`lapsed`) application keeps its old notice but does not show it, still gets its `not_selected` report, and a held no-show draft vanishes from HR's list** (B2).
9. **A candidate with two offers or two live applications accepts one:** one employee row, a clear refusal for the second, the other applications withdrawn (A5).

---

## PART A: PR 1, Offers and the employee record (ONB-01..03, O1-O5)

Spec: `docs/superpowers/specs/2026-12-20-plan-4-offers-onboarding-design.md`, section "Offers (PR A)" and D1-D7. Pattern copied from Plan 3: guards registered from the composition root (`src/modules/scheduling/application/guards.ts`, `src/modules/scheduling/index.ts`), one transaction per action through `pipeline.transitionInTx`, delayed events for timers (`src/modules/scheduling/application/timers.ts`).

### Deviations from the design (the code forced these; none is silent)

1. **Position reader is keyed by job posting, not application.** `jobs` does not own applications. `jobs.getPositionForJob(jobPostingId)` is added; the caller gets the job posting id and the frozen config version from `pipeline.getForAssessment(applicationId)` (`AssessmentSubject` has `jobPostingId`, `configVersionId`, `userId`, `locale`, `known.fullName`). `offerExpiryDays` is read from that frozen config version through the existing `jobs.getConfigVersion`.
2. **The letter hash is locale-independent and Intl-free.** `letter_sha256 = sha256(render('bn') + "\n---\n" + render('en'))`. The render formats dates as `YYYY-MM-DD` (Asia/Dhaka) and salary as plain digits, with no `Intl`, so a Node/ICU upgrade cannot cause a false `letter_changed`. The accept page shows the candidate's own locale.
3. **Two more CHECKs than the design lists:** `status <> 'approved' OR (letter_sha256 IS NOT NULL AND expires_at IS NOT NULL)` and `status <> 'accepted' OR (accept_name IS NOT NULL AND accepted_at IS NOT NULL)`; plus `salary > 0`.
4. **`staff/offers` list needs a pipeline read.** `pipeline.applicationsWithStatus(status)` is added (A1), because `onboarding` may not query `pipeline.applications`.
5. **Generic `withdraw` while `offered`.** `03 §B.3` lets the candidate withdraw from any non-terminal state, which would leave an `approved` offer pointing at a `withdrawn` application. The design is silent. A5 adds a handler on `ApplicationTransitioned` (`to = 'withdrawn'`) that closes any draft or approved offer as `withdrawn` (closed_by NULL, reason `application_withdrawn`) with an audit entry and no transition.
6. **`identity` gets its first event handler,** so it gains `register(runtime)` and `container.ts` calls it (A5, A6). The handler lives in `identity` and reads only the event payload.
7. **Joining date** must be a valid ISO date after today (clock, Asia/Dhaka) at draft time. The design is silent; an offer with a past joining date is nonsense. Not re-checked at approve.
8. **Candidate read hides draft and withdrawn offers** (`not_found`), so a candidate cannot see an unapproved offer (O1). The staff `list` shows all.
9. **Delayed `OfferExpiryDue` that fires early** (clock skew) throws, so pg-boss retries; it never silently drops the expiry.
10. **`vivaRoute`** (`src/app/api/v1/viva-route.ts`) is reused as is for the offer routes (session, 60/min limiter, Zod, `post: true` replays by Idempotency-Key). It is not renamed, to keep this PR scoped.
11. Existing tests that change because the table and `GUARDED_EVENTS` grow: `src/modules/pipeline/domain/guards.test.ts` ("exactly those four events", lines 18-25), `src/modules/pipeline/domain/transitions.test.ts` (the hand-written HUMAN list, lines 15-27, gains `offered>selected`), `src/modules/scheduling/guarantees.test.ts` (the four-event list at 38-43; `VIVA_TARGETS` contains `selected`, so `withdraw_offer` joins the rows checked at 16-25: decide whether it belongs in the viva list and say so in the test), and `src/modules/scheduling/guarantees.int.test.ts` (the source scan at about 207-214 would flag every onboarding file: scope it per owning module).
12. **One person, one hire (design D11, proposed):** `pipeline.openApplicationIds(userId, exceptApplicationId)` is added in A1; A5 uses it to withdraw the candidate's other live applications on acceptance and refuses a second acceptance with `already_employee`.
13. **The candidate's name is per candidate, not per application** (`pipeline.candidates.full_name`, read via `getForAssessment().known.fullName`); retention can null it, which refuses acceptance (`name_unavailable`).

### File map (Part A)

| Path | Holds |
|---|---|
| `src/modules/pipeline/domain/{transitions,guards}.ts` | `withdraw_offer` row; four more guarded events |
| `src/modules/pipeline/application/queries.ts` | `applicationsWithStatus` |
| `src/modules/jobs/domain/config.ts`, `application/jobs.ts` | `offerExpiryDays`; `getPositionForJob` |
| `src/modules/onboarding/infrastructure/schema.ts`, `drizzle/0024_onboarding.sql` | `offers`, `employees` |
| `src/modules/onboarding/domain/{offer,name,letter}.ts` | band/expiry rules, name match, letter v1 + hash |
| `src/modules/onboarding/application/{guards,drafting,acceptance,expiry,views}.ts` | the guards and the services |
| `src/modules/onboarding/index.ts` | `createOnboarding(deps)` (registers guards, handlers) |
| `src/modules/identity/application/employee-handler.ts` | `EmployeeCreated` handler |
| `src/shared/http/client-ip.ts` | `clientIp(request)` |
| `src/app/api/v1/offers/**`, `src/app/api/v1/staff/offers/**` | routes |
| `src/app/[locale]/(candidate)/me/offers/[id]/**`, `(staff)/staff/offers/**` | pages |
| `seed/offers.ts`, `tests/e2e/offers.spec.ts`, `tests/e2e/helpers/offers.ts` | seed and E2E-05 |

Shared constants used by every task: HR = `hr_recruiter`, `hr_admin`; approver = `hr_admin`; audit actions `offer.drafted|approved|withdrawn|accepted|declined|expired`, audit `data` holds `{offerId, applicationId}` only (never salary or names); events `OfferApproved`, `OfferAccepted`, `OfferDeclined`, `EmployeeCreated`, `OfferExpiryDue`. Test ids: `U(n)` helper and `startTestDb` as in `src/modules/scheduling/outcome.int.test.ts`; SQL in tests uses bound parameters (`sql` template or `pg` `$1`), never string building.

---

### Task A1: Pipeline: guarded offer events and `withdraw_offer` (O1, O4 foundation)

**Files:**
- Modify: `src/modules/pipeline/domain/transitions.ts` (TABLE: add `['offered', 'withdraw_offer', 'selected', ['human'], true]`), `src/modules/pipeline/domain/guards.ts` (`GUARDED_EVENTS` + `send_offer`, `accept_offer`, `decline_offer`, `withdraw_offer`), `src/modules/pipeline/application/queries.ts` and `src/modules/pipeline/index.ts` (`applicationsWithStatus`)
- Test: `src/modules/pipeline/domain/guards.test.ts`, `src/modules/pipeline/domain/transitions.test.ts` (extend), `src/modules/pipeline/application/transition-guards.int.test.ts` (extend), `src/modules/pipeline/pipeline.int.test.ts` (extend); also update the Plan 3 tests listed in deviation 11 (`src/modules/scheduling/guarantees.test.ts`, `guarantees.int.test.ts`)

**Interfaces:**
- Produces: `GUARDED_EVENTS` is now 8 events; `TransitionEvent` includes `'withdraw_offer'`; `pipeline.applicationsWithStatus(status: ApplicationStatus): Promise<{ applicationId: string; jobPostingId: string; statusChangedAt: Date }[]>` (oldest first, no names; callers use `identifiedSubject` for HR views); `pipeline.openApplicationIds(userId: string, exceptApplicationId: string): Promise<string[]>` (the user's non-terminal applications, for D11).
- Consumes: nothing new.

- [ ] **Step 1: Failing unit tests.** `guards.test.ts`, table-driven over `[event, from, to, actors]`: `send_offer selected→offered ['system']`, `accept_offer offered→hired ['candidate']`, `decline_offer offered→offer_declined ['candidate','system']`, `withdraw_offer offered→selected ['human']`. For each: the `TRANSITIONS` row exists with exactly those actors, `GUARDED_EVENTS` contains the event, and `withdraw_offer` has `requiresReason: true`. `GUARDED_EVENTS` sorted equals the eight names. `transitions.test.ts`: add `'offered>selected'` to `HUMAN`; add `decideTransition('offered','withdraw_offer', {type:'system'|'ai'|'candidate'})` returns `human_decision_required`, and `{type:'human'}` returns `selected`. No transition allows `ai` (existing test stays green).
- [ ] **Step 2: Failing integration tests** (`transition-guards.int.test.ts`, same setup, status set by direct update): `it.each` over the four new events with the application in the matching `from` status and the matching actor and **no guard registered**: `err` code `forbidden`, details `{reason:'guard_missing'}`, status unchanged, zero `application.transitioned` audit rows. Then with a registered guard returning `ok`: `withdraw_offer` by a human with a 10-character reason moves `offered → selected` and writes one audit row; with a 3-character reason: `validation_failed`, status unchanged. A `system` actor on `withdraw_offer`: `human_decision_required` and the guard spy is not called. `pipeline.int.test.ts`: `applicationsWithStatus('selected')` returns only selected applications, oldest first, and an empty array for a status with none.
- [ ] **Step 3: Run** `pnpm test guards transitions` and `pnpm test:int transition-guards pipeline.int`. Expected: FAIL.
- [ ] **Step 4: Implement** the table row, the four events and `applicationsWithStatus` (one SELECT on `applications` ordered by `statusChangedAt`). Run `pnpm typecheck` and fix every `TransitionEvent` exhaustiveness error it reports.
- [ ] **Step 5: Run** the same commands plus `pnpm test && pnpm typecheck && pnpm depcruise`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(pipeline): guard the offer events and add the offer withdrawal transition`

---

### Task A2: Jobs: `offerExpiryDays` and the position reader (O2, D2)

**Files:**
- Modify: `src/modules/jobs/domain/config.ts`, `src/modules/jobs/application/jobs.ts`, `src/modules/jobs/index.ts`, and whatever `pnpm typecheck` flags that spells a full `JobConfig` (expected: `tests/e2e/helpers/job-config.ts`, seed job config)
- Test: `src/modules/jobs/domain/config.test.ts`, `src/modules/jobs/jobs.int.test.ts`

**Interfaces:**
- Produces: `jobConfigSchema` field `offerExpiryDays: z.number().int().min(1).max(30).default(7)`; `TEMPLATE_DEFAULTS.offerExpiryDays = 7`; `type PositionTerms = { positionId: string; titleBn: string; titleEn: string; accessLevel: number; salaryMin: number; salaryMax: number }` and `jobs.getPositionForJob(jobPostingId: string): Promise<PositionTerms | null>` (exported type from `jobs/index.ts`).

- [ ] **Step 1: Failing tests.** Config: an old config without the field parses to `offerExpiryDays: 7`; 0 and 31 are rejected; 1 and 30 are accepted. Integration: `getPositionForJob(job.id)` returns the seeded position's `salaryMin`, `salaryMax`, `accessLevel` and both titles; an unknown uuid and the string `'not-a-uuid'` return `null` (no throw).
- [ ] **Step 2: Run** `pnpm test config` and `pnpm test:int jobs.int`. Expected: FAIL.
- [ ] **Step 3: Implement** (join `jobPostings` to `positions` on `positionId`; guard with `z.uuid()` as `isUuid` does in pipeline).
- [ ] **Step 4: Run** both, then `pnpm typecheck && pnpm depcruise`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(jobs): offer expiry days in the job rules and a position terms reader`

---

### Task A3: Onboarding schema, migration 0024 and domain rules (O2, O4, D4, D7)

**Files:**
- Create: `src/modules/onboarding/infrastructure/schema.ts`, `drizzle/0024_onboarding.sql` (+ journal entry `idx 24`, `tag "0024_onboarding"`, `when` above 1797833202056; there are no snapshots after 0021, so no snapshot file), `src/modules/onboarding/domain/offer.ts`, `domain/name.ts`, `domain/letter.ts`
- Test: `src/modules/onboarding/domain/{offer,name,letter}.test.ts`, `src/modules/onboarding/onboarding-schema.int.test.ts`

**Interfaces:**
- Produces (schema, `onboarding` pgSchema from `@/shared/db/schemas`): `offers` with the columns in the design plus `CHECK offers_approver_differs (approved_by IS NULL OR approved_by <> drafted_by)`, `offers_approved_has_approver (status NOT IN ('approved','accepted') OR approved_by IS NOT NULL)`, `offers_status IN (draft, approved, accepted, declined, expired, withdrawn)`, the two extra CHECKs and `salary > 0` (deviation 3), `uniqueIndex offers_application_open_uq ON (application_id) WHERE status <> 'withdrawn'`; `joining_date` is `date` (string mode), `salary` integer, `version` integer default 1. `employees` with `UNIQUE(user_id)`, `UNIQUE(application_id)`, `UNIQUE(offer_id)`, `access_level integer NOT NULL CHECK (access_level BETWEEN 2 AND 5)`.
- Produces (domain): `type OfferStatus`; `OFFER_STATUSES`; `salaryInBand(salary: number, band: { salaryMin: number; salaryMax: number }): boolean` (inclusive both ends); `expiresAt(approvedAt: Date, days: number): Date` (exactly `days * 86_400_000` ms); `isExpired(now: Date, expiresAt: Date): boolean` (`now >= expiresAt`); `normaliseName(s: string): string` (NFC, collapse whitespace, trim, lower-case, in that order); `namesMatch(typed: string, onFile: string): boolean` (false if either is empty after normalising); `LETTER_VERSION = 'offer-letter-v1'`; `type LetterInput = { candidateName: string; positionTitleBn: string; positionTitleEn: string; salary: number; joiningDate: string; location: string; reportingManagerName: string; reportingManagerEmail: string; expiresAt: Date }`; `renderLetter(input: LetterInput, locale: Locale): string` (HTML, every value escaped, "BDT per month", a "synthetic wording, not HR-reviewed" line, print CSS); `letterSha256(input: LetterInput): string` per deviation 2.

- [ ] **Step 1: Failing unit tests.** `salaryInBand`: min and max pass, min-1 and max+1 fail. `expiresAt` adds exactly 7 days; `isExpired` is false 1 ms before and true at `expiresAt`. `namesMatch`: `'  Rahim   UDDIN '` matches `'Rahim Uddin'`; a Bangla name typed with decomposed vowel signs matches its NFC form; `'Rahim Udin'`, `''` and `'   '` do not match. Letter: `renderLetter` output contains the salary, the joining date and the manager name in both locales; a candidate name of `<script>x</script>` appears escaped and `<script>` never appears raw; `letterSha256` is stable for equal input, and changes when any one of the nine input fields changes (loop over the fields); a **golden** test pins `letterSha256(FIXTURE)` to a literal hex string, so any edit to the `offer-letter-v1` text fails ("immutable once used": change means a new `offer-letter-v2` template, never an edit).
- [ ] **Step 2: Failing integration test** (`onboarding-schema.int.test.ts`, connected as the app role): insert with `approved_by = drafted_by` fails `23514`; status `approved` with `approved_by` NULL fails `23514`; status `approved` without `letter_sha256` fails; status `accepted` without `accept_name` fails; `salary = 0` fails; a second `draft` row for one application fails `23505`; a `withdrawn` row plus a new `draft` for the same application succeeds; two `withdrawn` rows plus one open row succeed. `employees`: a second row with the same `user_id`, `application_id` or `offer_id` each fails `23505`; `access_level = 1` fails.
- [ ] **Step 3: Run** `pnpm test onboarding` and `pnpm test:int onboarding-schema`. Expected: FAIL.
- [ ] **Step 4: Implement** the schema file and `0024_onboarding.sql` by hand (style of `drizzle/0022_scheduling.sql`; run `pnpm db:generate` only to compare, then keep the SQL minimal and `onboarding`-only). Implement the three domain files; domain imports only `@/shared/kernel` and `node:crypto`.
- [ ] **Step 5: Run** both, `pnpm typecheck && pnpm depcruise`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(onboarding): offers and employees tables with approval constraints, letter v1 and name matching`

---

### Task A4: Guards, draft, approve, withdraw, list (O1, O2, O5)

**Files:**
- Create: `src/modules/onboarding/application/guards.ts`, `application/drafting.ts`, `src/modules/onboarding/index.ts`
- Modify: `src/modules/notify/application/templates.ts` (`offer_ready: ['jobTitle','expiresAt','portalUrl']`, `offer_withdrawn: ['jobTitle','portalUrl']`), `messages/en.json` and `messages/bn.json` (`email.offer_ready`, `email.offer_withdrawn`; the existing `templates.test.ts` loop then covers both locales)
- Test: `src/modules/onboarding/guards.int.test.ts`, `src/modules/onboarding/drafting.int.test.ts`

**Interfaces:**
- Consumes: `pipeline.guards`, `pipeline.lockStatus`, `pipeline.transitionInTx`, `pipeline.getForAssessment`, `pipeline.identifiedSubject`, `pipeline.applicationsWithStatus` (A1), `ownedApplication` from `@/modules/pipeline`; `jobs.getPositionForJob`, `jobs.getConfigVersion`, `jobs.getJobTitles` (A2); `identity.getRoles`, `identity.getEmail`; `requireStaff`, `requireRole` from `@/modules/identity`; `notify.enqueueEmail`.
- Produces: `registerGuards(registry: GuardRegistry, deps: { clock: Clock; identity: Pick<Identity,'getRoles'> }): void` registering all four events:
  - `send_offer`: actor `system`; exactly one non-withdrawn offer for the application, status `approved`, `approved_by` not null and `<> drafted_by`, `expires_at > now`.
  - `accept_offer`: actor `candidate` with `ownedApplication(tx, actor.id, applicationId)` non-null; the non-withdrawn offer is `accepted`, `accept_name` and `accepted_at` set, `accepted_at <= expires_at`.
  - `decline_offer`: candidate actor, owner, offer `declined`; or `system` actor, offer `expired` and `expires_at <= now`; any other actor refused.
  - `withdraw_offer`: actor `human` whose role (`getRoles`) is `hr_admin`; **no** non-withdrawn offer exists and the latest `withdrawn` offer has `closed_by = actor.id` and `closed_reason` of at least 10 characters. (Reason this is sound: the application is `offered` only while an `approved` offer exists, so a caller that did not withdraw it through the service still sees that open offer and is refused.)
  - Every refusal is `forbidden` with `details.reason` (`wrong_actor`, `offer_not_approved`, `offer_expired`, `self_approval`, `not_owner`, `no_offer`); the guard takes no row lock of its own (the service holds application then offer locks).
- Produces: `type OfferView = { id; applicationId; version; status: OfferStatus; salary; joiningDate: string; location; reportingManagerName; reportingManagerEmail; expiresAt: Date | null; acceptedAt: Date | null }`; `createDrafting(deps)` returning
  - `draft(user: SessionUser, i: { applicationId: string; salary: number; joiningDate: string; location: string; reportingManagerName: string; reportingManagerEmail: string }): Promise<Result<OfferView>>`
  - `approve(user, i: { offerId: string; expectedVersion: number }): Promise<Result<OfferView>>`
  - `withdraw(user, i: { offerId: string; reason: string }): Promise<Result<OfferView>>`
  - `list(user): Promise<Result<{ waitingForDraft: { applicationId: string; candidateCode: string; fullName: string; jobTitleEn: string; jobTitleBn: string }[]; waitingForApproval: StaffOfferRow[]; approved: StaffOfferRow[] }>>` where `StaffOfferRow = OfferView & { candidateCode: string; fullName: string }`.
  - `createOnboarding(deps)` in `index.ts` returns `{ offers: {...drafting, ...later tasks}, register(runtime) }` and registers the guards when built (a registry takes each guard once, so tests build one pipeline per test, as `transition-guards.int.test.ts` does).

- [ ] **Step 1: Failing guard tests** (`guards.int.test.ts`; insert offer rows directly, build `pipeline` + `registerGuards`, call `pipeline.transitionInTx`). One table, `[name, event, applicationStatus, offerRow, actor, expected]`, each expected `ok` or `forbidden` with a `reason`: send_offer ok for system + approved offer; refused for a `human`, `ai` and `candidate` actor, for a draft offer, for `approved_by` NULL, for `expires_at` in the past, with no offer, with only a `withdrawn` offer. accept_offer: ok for the owner with an `accepted` offer; refused for another candidate, for status `approved` (no name stored), for `accepted_at > expires_at`, for a `system` actor. decline_offer: ok for owner + `declined`; refused for owner + `approved`; ok for `system` + `expired` + `expires_at <= now`; refused for `system` + `expired` + `expires_at` in the future; refused for `human` (the table already says `forbidden`). withdraw_offer: ok for `hr_admin` + a withdrawn offer closed by them with a 10-character reason and no open offer; refused for `hr_recruiter`, for `sys_admin`, for an `hr_admin` when an `approved` offer still exists, and when the only withdrawn offer was closed by someone else. After every refusal the application status is unchanged and no audit row was added.
- [ ] **Step 2: Failing service tests** (`drafting.int.test.ts`, real guards, fixed clock, fake notify via the real `createNotify` + fake email port as `transition-guards.int.test.ts` does): 
  - **draft:** `hr_recruiter` and `hr_admin` ok on a `selected` application; `panel`, `candidate`, `sys_admin` `forbidden`; application not `selected` `conflict`; unknown or malformed application id `not_found`; salary `salaryMax + 1` and `salaryMin - 1` `validation_failed` with nothing stored (O2); joining date today or earlier, a malformed date and a non-email manager address `validation_failed`; a second draft while one is open `conflict`; two concurrent drafts: exactly one `ok`, the other `conflict` (not a 500); one `offer.drafted` audit row, `data` has no `salary`.
  - **approve:** `hr_admin` other than the drafter ok: offer `approved`, `approved_by`, `expires_at = now + 7 days` (and `+ 3 days` with a config of `offerExpiryDays: 3`), `letter_sha256` equals `letterSha256` of the current inputs, application `offered`, one `offer_ready` email enqueued (key `offer_ready:{offerId}`), one `OfferApproved` and one `OfferExpiryDue` job queued (read `pgboss.job` through a registered test handler with `rt.deliver` as `timers.int.test.ts` does). Break it: the drafter approving their own draft `forbidden` (`self_approval`), status unchanged; `hr_recruiter`, `panel`, `candidate`, `sys_admin` and an `ai` actor `forbidden`; band changed to exclude the salary between draft and approve (update the position row) `validation_failed`, offer still `draft`, application still `selected`; stale `expectedVersion` `conflict_version`; approving twice `conflict`; a `publisher` that throws on `OfferApproved` leaves **no** offer change, no email, no audit row and the application `selected` (O5: one transaction); a direct `pipeline.transitionInTx(send_offer, SYSTEM)` on a `draft` offer is `forbidden` (O1).
  - **withdraw:** drafter withdraws own draft ok, no transition, no email; `hr_admin` withdraws any draft; another `hr_recruiter` refused; withdraw of an approved offer needs `hr_admin` (a recruiter `forbidden`), a reason of at least 10 characters (`validation_failed` at 9), then the application is `selected`, `offer_withdrawn` email enqueued, and a new draft is accepted (the partial unique index allows it); withdraw of an `accepted`, `declined` or `expired` offer `conflict`; two audit rows are not written for one change; **the withdrawal reason is stored only in `offers.closed_reason`**: the audit `data`, the `offer_withdrawn` email and any event payload contain none of it (assert with a sentinel reason), and `transitionInTx` is called without a `decision`.
  - **list:** `waitingForDraft` holds a `selected` application with no open offer; moves to `waitingForApproval` after draft, `approved` after approve; a `hr_recruiter` sees the same; a candidate gets `forbidden`.
- [ ] **Step 3: Run** `pnpm test:int guards.int drafting.int` and `pnpm test templates`. Expected: FAIL.
- [ ] **Step 4: Implement.** Lock order in `approve` and `withdraw` (approved): unlocked peek of the offer for `applicationId`, then `pipeline.lockStatus(tx, applicationId)`, then `SELECT ... FOR UPDATE` on the offer, re-check status and version, write the offer, audit, enqueue the email, `transitionInTx` last, then publish. Band is checked with `salaryInBand(offer.salary, await jobs.getPositionForJob(subject.jobPostingId))` on both draft and approve; the approved letter hash uses `pipeline.getForAssessment(...).known.fullName` and the position titles. Error mapping: `23505` on the open-offer index becomes `conflict`. A thrown `Undo(error)` rolls back and maps to `err`, as in `src/modules/scheduling/application/bookings.ts`. Portal URL `${appUrl}/${locale}/me/offers/${offerId}`.
- [ ] **Step 5: Run** both, then `pnpm lint && pnpm typecheck && pnpm depcruise`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(onboarding): HR drafts offers and a second admin approves them behind guards`

---

### Task A5: Accept, decline, expire, withdraw-with-application; employee record and role (O3, O4, O5)

**Files:**
- Create: `src/modules/onboarding/application/acceptance.ts`, `application/expiry.ts`, `application/views.ts`, `src/modules/identity/application/employee-handler.ts`
- Modify: `src/modules/onboarding/index.ts` (`offers.accept/decline/getForCandidate/myOffers`, `register(runtime)`), `src/modules/identity/application/identity.ts` + `index.ts` (`register(runtime: JobsRuntime)`), `src/modules/notify/application/templates.ts` (`offer_expired: ['jobTitle','portalUrl']`, `onboarding_welcome: ['jobTitle','joiningDate','location','managerName','managerEmail']`), `messages/{en,bn}.json` (`email.offer_expired`, `email.onboarding_welcome`; the welcome body lists documents to bring and a day-one checklist as static text and says the upload link comes later)
- Test: `src/modules/onboarding/acceptance.int.test.ts`, `src/modules/onboarding/expiry.int.test.ts`, `src/modules/identity/employee-handler.int.test.ts`

**Interfaces:**
- Consumes: A4 services and guards.
- Produces: 
  - `accept(user: SessionUser, i: { offerId: string; fullName: string; ip: string | null }): Promise<Result<{ offerId: string; employeeId: string }>>`
  - `decline(user, i: { offerId: string }): Promise<Result<void>>`
  - `getForCandidate(user, offerId: string): Promise<Result<{ offer: OfferView; letterHtml: string; letterVersion: string }>>` (own application only; `draft` and `withdrawn` are `not_found`)
  - `myOffers(user): Promise<Result<{ offerId: string; applicationId: string; status: OfferStatus }[]>>` (approved, accepted, declined, expired offers of the user's applications)
  - handler `onboarding.expiry` on `OfferExpiryDue` (payload `{ offerId, applicationId, expiresAt: string }`) and `onboarding.application_withdrawn` on `ApplicationTransitioned`; handler `identity.employee_created` on `EmployeeCreated` (payload `{ employeeId, userId, accessLevel }`).
  - `identity.register(runtime)`; `container.ts` wiring is A6.

- [ ] **Step 1: Failing accept tests** (`acceptance.int.test.ts`; a candidate user owning an `offered` application with an approved offer made through A4's `approve`). Happy path: `ok`; offer `accepted` with `accept_name` as typed (`'  rahim  uddin '` stores that string), `accepted_at = now`, `accept_ip`, `letter_version = 'offer-letter-v1'`; application `hired`; exactly one `employees` row with `access_level` equal to the position's, `position_title` the English title, joining date, location and manager copied; one `onboarding_welcome` email with key `onboarding_welcome:{offerId}`; one `offer.accepted` audit row whose `data` has no name or salary; `OfferAccepted` and `EmployeeCreated` published. Break it (each leaves the offer `approved`, the application `offered`, no employee row, no email, no audit row): another candidate `not_found`; a staff user `forbidden`; a malformed offer id `not_found`; wrong name `validation_failed`; empty name; accept at `expires_at` (clock set to it) `conflict` with `reason: 'offer_expired'` **while the expiry job has not run**; position title changed after approval `conflict` with `reason: 'letter_changed'`; candidate's name on file changed after approval, same; the name on file is null (retention removed it) `validation_failed` with `reason: 'name_unavailable'`; a user who already has an employee row (offers on two jobs) `conflict` with `reason: 'already_employee'`, nothing changed on the second offer; a user with a second live application: accepting withdraws it in the same transaction (status `withdrawn`, its viva booking freed by the existing handler), while a failing accept withdraws nothing; accept twice (second `conflict`, one employee row); `Promise.all` of two accepts: one `ok`, one `conflict`, one employee row, one email; accept racing `decline`: exactly one wins and the application ends `hired` or `offer_declined` consistently with the offer row; a `publisher` that throws on `EmployeeCreated` rolls everything back (O4, O5).
- [ ] **Step 2: Failing decline and expiry tests.** Decline by the owner: offer `declined`, application `offer_declined`, one `offer.declined` audit row, `OfferDeclined` published; another candidate `not_found`; decline after accept `conflict`; decline twice `conflict`. Expiry (`expiry.int.test.ts`, deliver `OfferExpiryDue` with `rt.deliver`): at `expires_at` an `approved` offer becomes `expired`, application `offer_declined` via `decline_offer` as `SYSTEM`, `offer_expired` email, one audit row; delivered before `expires_at` it **throws** and changes nothing (deviation 9); delivered after accept, after decline, after withdraw, or twice: no change and no second email; **stale job**: offer 1 approved, withdrawn, offer 2 drafted and approved, then the job for offer 1 is delivered at offer 1's `expires_at`: offer 2 is untouched (the job carries `offerId`, and the handler also compares the payload `expiresAt` with the row); a candidate's own `withdraw` of the application while `offered`: the application handler closes the open offer as `withdrawn` (reason `application_withdrawn`, `closed_by` NULL) and a later expiry job changes nothing.
- [ ] **Step 3: Failing view tests.** `getForCandidate`: owner sees an `approved` offer with `letterHtml` containing the salary and their locale's heading; sees `accepted`; `draft` and `withdrawn` are `not_found`; another candidate `not_found`; staff `forbidden`. `myOffers` lists only the caller's applications.
- [ ] **Step 4: Failing identity handler tests** (`employee-handler.int.test.ts`, real `createIdentity`-compatible rows in `identity.user`): `candidate` becomes `employee` with the payload's `access_level`; delivering the same event again (new event id) leaves it unchanged; a `panel`, `hr_recruiter`, `hr_admin`, `sys_admin` user with the same payload is **not** changed (role and access level equal before and after); an existing `employee` keeps the higher of the two access levels and nothing else changes; the role change writes one audit entry (`identity.employee_access_granted`, ids only; the handler gets an `AuditWriter` dependency); an unknown `userId` is a no-op; payload `accessLevel` of 1 or 6 throws (goes to retry and then the dead letter) and changes nothing. The same event id delivered twice runs once (`processed_events`).
- [ ] **Step 5: Run** `pnpm test:int acceptance expiry employee-handler onboarding` and `pnpm test templates`. Expected: FAIL.
- [ ] **Step 6: Implement.** `accept` lock order: unlocked peek of the offer, `ownedApplication(tx, user.id, applicationId)` (locks the application; `null` is `not_found`), offer `FOR UPDATE`, checks (status `approved`, `!isExpired`, `namesMatch` against `getForAssessment(...).known.fullName`, re-rendered `letterSha256` equals the frozen hash), update the offer, insert the employee (`access_level` from `jobs.getPositionForJob`), audit, enqueue the welcome email (candidate email from `identity.getEmail`, candidate locale), publish `OfferAccepted` and `EmployeeCreated`, and `transitionInTx(accept_offer, { type: 'candidate', id: user.id })` last. Before the employee insert, check for an existing employee row (`already_employee`), then `transitionInTx(withdraw, candidate)` for each id from `pipeline.openApplicationIds(user.id, applicationId)` (each locks its own application row: take them in ascending id order after this application's lock to keep one lock order). `decline` has the same shape without the employee. The expiry handler follows `scheduling/application/timers.ts` (`pipeline.lockStatus`, then the offer row, then the same checks, `transitionInTx(decline_offer, SYSTEM)`), publishing `OfferExpiryDue` is A4's `approve`. The identity handler runs one `UPDATE identity.user SET role = 'employee', access_level = $1 WHERE id = $2 AND role = 'candidate'` through drizzle (`eq`/`and`) and validates the payload with Zod.
- [ ] **Step 7: Run** the same commands, then `pnpm lint && pnpm typecheck && pnpm depcruise`. Expected: PASS.
- [ ] **Step 8: Commit** `feat(onboarding): candidates accept or decline, offers expire, and acceptance creates the employee`

---

### Task A6: Routes, client IP and container wiring (O1, O3)

**Files:**
- Create: `src/shared/http/client-ip.ts`, `src/app/api/v1/offers/[id]/route.ts` (GET), `offers/[id]/accept/route.ts`, `offers/[id]/decline/route.ts`, `src/app/api/v1/staff/offers/route.ts` (GET list, POST draft), `staff/offers/[id]/approve/route.ts`, `staff/offers/[id]/withdraw/route.ts`
- Modify: `src/container.ts` (add `onboarding: Onboarding` to `Container`; build it after `scheduling` with `{ db, clock, audit, publisher: runtime.publisher, notify, jobs, identity, pipeline, appUrl: cfg.APP_URL }`; call `onboarding.register(runtime)` and `identity.register(runtime)` before `startBackground`)
- Test: `src/shared/http/client-ip.test.ts`, `src/app/api/v1/offers-routes.test.ts`

**Interfaces:**
- Produces: `clientIp(request: Request): string | null` (the `x-forwarded-for` value, trimmed, at most 45 characters and a plausible IPv4/IPv6 token, otherwise `null`; `'unknown'` is `null`). Only `src/proxy.ts` sets the header to one trusted address, so the value is correct only with `TRUSTED_PROXY_HOPS` set (design D4).
- Routes (all through `vivaRoute`): `POST /staff/offers` 201 body `{ applicationId, salary (z.number().int()), joiningDate, location, reportingManagerName, reportingManagerEmail }`, `post: true`; `POST /staff/offers/{id}/approve` body `{ expectedVersion }`, `post: true`; `POST /staff/offers/{id}/withdraw` body `{ reason: z.string().max(2000) }`, `post: true`; `GET /staff/offers`; `GET /offers/{id}`; `POST /offers/{id}/accept` body `{ fullName: z.string().max(200) }`, `post: true`, passes `ip: clientIp(request)`; `POST /offers/{id}/decline`, `post: true`. The offer id always comes from the path, never the body.

- [ ] **Step 1: Failing tests.** `client-ip.test.ts`: `'203.0.113.9'` and `'2001:db8::1'` pass; `'unknown'`, empty, a 60-character string and `'1.2.3.4, 5.6.7.8'` give `null`; no header gives `null`. `offers-routes.test.ts` copies `src/app/api/v1/viva-routes.test.ts` (mocked `onboarding`, mocked `idempotent`): every route with no session is 401 and the service untouched; each calls exactly one service method; service `forbidden`/`not_found`/`conflict` map to 403/404/409; an invalid body is 400 with the service untouched (`salary: 'x'`, missing `fullName`, `expectedVersion: 'a'`); **every POST route calls `idempotent`** (assert the mock was called once per POST, and a request without `Idempotency-Key` through the real `createIdempotency` is 400 `validation_failed`); the offer id comes from the path even if the body carries `offerId: 'evil'`; a user with role `employee` can still `GET /offers/{id}` and `GET /feedback/{applicationId}` for their own application (the read routes must not require role `candidate`); `accept` passes `ip` from `x-forwarded-for` and `null` when absent.
- [ ] **Step 2: Run** `pnpm test client-ip offers-routes`. Expected: FAIL.
- [ ] **Step 3: Implement** the helper and the six route files (each a few lines, like `src/app/api/v1/bookings/[id]/reschedule/route.ts`), then the container wiring.
- [ ] **Step 4: Run** the tests, `pnpm lint && pnpm typecheck && pnpm depcruise && pnpm build`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): offer routes with idempotency, and wire onboarding into the container`

---

### Task A7: Pages and strings (ONB-01, ONB-02), bn and en

**Files:**
- Create: `src/app/[locale]/(candidate)/me/offers/[id]/page.tsx`, `OfferActions.tsx` (typed-name form, decline); `src/app/[locale]/(staff)/staff/offers/page.tsx`, `DraftOfferForm.tsx`, `OfferRowActions.tsx` (approve, withdraw with reason)
- Modify: `src/app/[locale]/(staff)/staff/_tabs.tsx` (add tab `offers`), `src/app/[locale]/(candidate)/me/applications/page.tsx` (a link `openOffer` to `/me/offers/{offerId}` when `onboarding.offers.myOffers` has an `approved` offer for that application), `messages/en.json`, `messages/bn.json` (keys `offers.*` and `staff.offers.*`, `me.openOffer`, `staff.tabs.offers`), print CSS for the letter in the existing global stylesheet
- Test: `src/app/offers-messages.test.ts` (or beside the existing messages parity test: find it with `Grep` for `bn.json`), `tests/e2e/offers-ui.spec.ts`

**Interfaces:**
- Consumes: `c.onboarding.offers.{getForCandidate,myOffers,list,draft,approve,withdraw,accept,decline}` through the API routes from client components (Idempotency-Key generated per submit, as `BookingPicker.tsx` does).

- [ ] **Step 1: Failing tests.** Messages parity: every `offers.*`, `staff.offers.*`, `me.openOffer`, `staff.tabs.offers` key exists in both files and no `bn` value equals its `en` value (letter wording excepted: the letter is rendered by the domain function, not by the catalogue). `offers-ui.spec.ts` (Playwright, mobile and desktop projects like `viva-ui.spec.ts`, axe from `tests/e2e/helpers/axe.ts`): an `approved` offer page (seeded in A8) shows the letter, a "Save or print" button, a typed-name field and the decline button; no axe violations in `bn` and `en`; the accept button stays disabled until a name is typed; a wrong name shows the validation message and the offer stays open; the staff page shows the three groups, and an `hr_recruiter` sees no approve button while an `hr_admin` sees it only on offers they did not draft (the service still refuses; this proves the UI does not rely on hiding alone, so the spec also POSTs the approve as the drafter and expects 403).
- [ ] **Step 2: Run** `pnpm test offers-messages` and `pnpm test:e2e --workers=1 offers-ui`. Expected: FAIL (the e2e needs the A8 seed; until then it is NOT VERIFIED and is run in A8 step 4).
- [ ] **Step 3: Implement** pages with the existing `ui/` components (`Card`, `Button`, `EmptyState`) and `02-design-system.md` spacing; server components call the services, client components call the routes; no business logic in `src/app/**`. Candidates and staff are redirected as `me/viva/[applicationId]/page.tsx` does.
- [ ] **Step 4: Run** `pnpm test offers-messages && pnpm lint && pnpm typecheck && pnpm depcruise && pnpm build`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ui): offer letter and acceptance for candidates, offer drafting and approval for HR, in Bangla and English`

---

### Task A8: Seed, E2E-05, security walk, docs and status

**Files:**
- Create: `seed/offers.ts` (+ call from `seed/index.ts` after `seedViva`), `seed/offers.int.test.ts`, `tests/e2e/offers.spec.ts`, `tests/e2e/helpers/offers.ts`, `src/modules/onboarding/guarantees.test.ts`
- Modify: `docs/03-architecture.md` (§B.3 diagram: `offered --> selected: HUMAN (hr_admin withdraws the offer)`; §B.4: `OfferApproved` consumers become notify only, add `OfferExpiryDue`; §D: a row "Cross-module transaction: onboarding runs `pipeline.transitionInTx` inside its own transaction (approve, accept, expire); no `OfferApproved -> pipeline` event decides a state", and `identity` consumes `EmployeeCreated` instead of `OfferAccepted` (lines 214-215); §E: add `GET /staff/offers` and `POST /staff/offers/{id}/withdraw` (line 317); §F: offers row becomes `CHECK(approved_by <> drafted_by)`, `UNIQUE(application_id) WHERE status <> 'withdrawn'`, plus the `onboarding.employees` row), `docs/01-prd.md` (§11 traceability: split the `ONB-01..05` row into `ONB-01..03` with the real evidence and `ONB-04..05` still Planned), this plan's Status line

**Interfaces:**
- Produces: `seedOffers(db: Db, jobs: SeededJob[], now: Date): Promise<void>` using the real services as `seed/viva.ts` does (staff `hr.recruiter@shapla.test` drafts, `hr.admin@shapla.test` approves; emails and events dropped): one `selected` application with no offer, one `offered`, one `hired` (with an employee row). Moving an application to `selected` directly is the only direct write, as `seedViva` does for `viva_invited`.
- Produces: `selectedCase(page, baseURL, info, tag)` in `tests/e2e/helpers/offers.ts`: `vivaCase` from `tests/e2e/helpers/viva.ts`, then a migrator-connection `UPDATE pipeline.applications SET status = 'selected' WHERE id = $1` (bound parameter); returns `{ applicationId, candidateEmail }`.

- [ ] **Step 1: Failing tests.** `guarantees.test.ts` (unit, reads files with `node:fs`): (a) **route walk for O1**: no file under `src/` outside `src/modules/pipeline/**`, `src/modules/onboarding/**` and `*.test.ts` mentions the strings `send_offer`, `accept_offer`, `decline_offer` or `withdraw_offer`; (b) every `route.ts` under `src/app/api/v1/offers` and `src/app/api/v1/staff/offers` that exports `POST` contains `post: true`. `seed/offers.int.test.ts`: after seeding, one application is `selected` with no offer, one `offered` with an `approved` offer whose `approved_by <> drafted_by`, one `hired` with exactly one employee row whose `access_level` equals the position's; every offer has an `offer.*` audit entry; running the seed twice does not add rows. `offers.spec.ts` **E2E-05**, once in `en` and once in `bn` (labels from `messages/{en,bn}.json` imports): HR recruiter signs in (`staffSignIn`, secret from `.seed-secrets.json`, `test.skip` if missing, as `viva-flow.spec.ts`) and drafts an offer; the same recruiter has no approve action; a salary above the band shows the validation message and stores nothing; `hr.admin` approves; the candidate opens the offer from `/me/applications`, types a wrong name (refused), types the right name and accepts; assert in SQL: offer `accepted`, application `hired`, one employee with the position's access level; poll until `identity.user.role = 'employee'` (the handler lags); exactly one `onboarding_welcome` email in Mailpit (`latestEmail`); reload shows the accepted state with no accept form; a second candidate cannot open the first candidate's offer URL (not found page).
- [ ] **Step 2: Run** `pnpm test guarantees`, `pnpm test:int offers`. Expected: FAIL. (E2E needs `pnpm seed`, the compose stack and `AI_FAKE=1`.)
- [ ] **Step 3: Implement** the seed, the helper and the spec. Apply the doc edits.
- [ ] **Step 4: Run** `pnpm lint && pnpm typecheck && pnpm depcruise && pnpm test && pnpm test:int && pnpm build`, then `pnpm seed`, then `pnpm test:e2e --workers=1 offers` and `pnpm test:e2e --workers=1 offers-ui`. Expected: PASS. Anything not run (E2E without Docker or secrets, real SMTP, real proxy IP) is written in the Status line as NOT VERIFIED with the reason.
- [ ] **Step 5: Status line** at the top of the final plan file: what was built, unit/integration counts, the E2E result, and the NOT VERIFIED list (HR review of letter wording and Bangla strings; D7 salary unit "BDT per month"; `accept_ip` correct only with `TRUSTED_PROXY_HOPS`; concurrency tested with 2 callers, not 20).
- [ ] **Step 6: Commit** `test(onboarding): seed offers, E2E-05, route walk and documentation of the offer flow`

---

### Review focus for Part A

1. **Approver is not the drafter, three ways:** service (`self_approval`), `send_offer` guard, DB CHECK (A3, A4). Try each alone.
2. **Two accepts at once, or accept racing decline or expiry:** the application lock serialises them; one employee row, one welcome email (A5).
3. **Expired but job not run:** accept refused (A5).
4. **Stale expiry job after withdraw-and-redraft:** the new offer survives (A5).
5. **The guard cannot be satisfied by a stale `withdrawn` row:** `withdraw_offer` needs no open offer and a row closed by this actor (A4).
6. **The identity handler never touches staff** and re-delivery changes nothing (A5).
7. **Letter hash:** re-rendered at accept, locale-independent, golden-pinned (A3, A5).


---

## PART B — PR 2: `not_selected` and `lapsed` reports (FBK-05)

Spec: the design doc section "The not_selected and lapsed reports (PR B, FBK-05)", D8, D9, F1. Tasks B1-B4 are in dependency order. Branch from the state after PR A, or from `main`; if PR A is not merged, the migration below is `0025_viva_feedback`, otherwise `0025_viva_feedback`. Everything below says `0025`.

### Deviations from the design (the code forced these)

1. **Uniqueness is `(application_id, kind)`, not `application_id`.** `lapsed -> reschedule_viva -> viva_invited` is a real transition (`pipeline/domain/transitions.ts`). An application can lapse, be reopened by HR, and later become `not_selected`. With `application_id` alone unique, the `not_selected` draft would be silently dropped by `ON CONFLICT DO NOTHING`.
2. **A `lapsed` row is shown to the candidate only while the application is still `lapsed`.** After HR reopens it the notice is stale. The row stays (audit trail); `getForUser` checks `pipeline.getForAssessment(...).status`.
3. **The `not_selected` report is built from the booking with `status = 'completed'`** (the one the outcome closed, see `outcome.ts`). Cancelled and `no_show` bookings of the same application are ignored, so a no-show reschedule cannot feed the report. A reopened no-show booking is a different, earlier booking.
4. **No sheets means no criterion lines.** `averageRatings([])` returns zeros, which would band every criterion "to improve". The builder takes `averages: ... | null`; `null` yields the opening and closing only. (The outcome service does not require sheets, so this can happen.)
5. **`createScheduling` gains `appUrl: string`** (for the `feedback_ready` portal link, as `FeedbackDeps` already has). Every `createScheduling(...)` call (`src/container.ts`, `seed/viva.ts`, scheduling int tests) must pass it.
6. **The `lapsed` notice reuses the `feedback_ready` email.** Its body says "we could not take your application further... we wrote feedback", which is close enough for a notice but not exact. A `lapsed_notice` template is a cheap follow-up if the owner wants distinct wording. NOT decided with the owner.
7. **The composed `GET /feedback/{applicationId}` response gains `kind`.** Existing declined reports become `kind: 'declined'` (additive; `stage`, `report`, `createdAt` keep their shape). The container owns the composition in a new `src/container-feedback.ts`, not inline in `container.ts`, so it is unit-testable.
8. **Bangla sentences are not pinned here.** The English wording is pinned below; the builder writes the Bangla and marks it not HR-reviewed, as with the Plan 3 rubric.

### File map

| Path | Holds |
|---|---|
| `src/modules/scheduling/domain/viva-report.ts` | `bandOf`, `NotSelectedInput`, `buildNotSelected`, `buildLapsed`, `VivaReport`, copy |
| `src/modules/scheduling/infrastructure/schema.ts` | modified: `vivaFeedback` table |
| `drizzle/0025_viva_feedback.sql` (+ `meta`) | generated by `pnpm db:generate` |
| `src/modules/scheduling/application/viva-feedback.ts` | `createVivaFeedback`: handler, `release`, `listDrafts`, `getForUser` |
| `src/modules/scheduling/index.ts` | modified: `vivaFeedback`, registers handler `scheduling.viva-feedback`, `appUrl` dep |
| `src/container-feedback.ts` | `composeFeedback` |
| `src/app/api/v1/staff/viva-feedback/route.ts`, `.../[applicationId]/release/route.ts` | list, release |
| `src/app/[locale]/(staff)/staff/viva-feedback/page.tsx`, `ReleaseButton.tsx` | HR drafts page |
| `src/app/[locale]/(candidate)/me/feedback/[applicationId]/page.tsx` | modified: renders both shapes |

---

### Task B1: Schema, migration 0025 and the report builder (F1 foundation)

**Files:**
- Create: `src/modules/scheduling/domain/viva-report.ts`, `drizzle/0025_viva_feedback.sql` (generated)
- Modify: `src/modules/scheduling/infrastructure/schema.ts`
- Test: `src/modules/scheduling/domain/viva-report.test.ts`, `src/modules/scheduling/viva-feedback-schema.int.test.ts`

**Interfaces:**
- Consumes: `VIVA_CRITERIA`, `VivaCriterion` (`domain/rubric.ts`); `Locale`, `LOCALES` (`@/shared/kernel`).
- Produces (in `viva-report.ts`):
```ts
export type VivaBand = 'strong' | 'ok' | 'to_improve';
export type LapseStep = 'assessment' | 'viva_booking' | 'viva_attendance';
export type VivaReport =
  | { kind: 'not_selected'; language: Locale; opening: string;
      criteria: { criterion: VivaCriterion; band: VivaBand; text: string }[]; closing: string }
  | { kind: 'lapsed'; language: Locale; step: LapseStep; notice: string };
/** The ONLY input to the report. No comment, name, member id, recommendation or count: F1 by construction. */
export type NotSelectedInput = { language: Locale; averages: Record<VivaCriterion, number> | null };
export const bandOf: (average: number) => VivaBand;           // >= 4.0 strong, >= 3.0 ok, else to_improve
export const buildNotSelected: (i: NotSelectedInput) => VivaReport;   // kind 'not_selected'
export const buildLapsed: (i: { language: Locale; step: LapseStep }) => VivaReport; // kind 'lapsed'
export const lapseStepOf: (event: string) => LapseStep | null;  // lapse_assessment | lapse_viva_booking | record_no_show
```
- Produces (schema): `vivaFeedback = scheduling.table('viva_feedback', ...)` with `id uuid pk`, `applicationId uuid not null`, `kind text not null`, `report jsonb $type<VivaReport> not null`, `status text not null default 'draft'`, `releasedBy uuid null`, `releasedAt timestamptz null`, `createdAt timestamptz not null default now()`; `uniqueIndex('viva_feedback_application_kind_uq').on(applicationId, kind)`; CHECKs `kind IN ('not_selected','lapsed')`, `status IN ('draft','released')`, `status = 'draft' OR released_at IS NOT NULL`, `kind = 'not_selected' OR status = 'released' OR report->>'step' = 'viva_attendance'` (a lapsed notice is a draft only for a no-show, D8 and D12). No UPDATE/DELETE revoke (release updates the row).

- [ ] **Step 1: Failing unit tests** in `viva-report.test.ts`:
  - `bandOf` boundaries: `bandOf(4.0)='strong'`, `bandOf(3.9)='ok'`, `bandOf(3.0)='ok'`, `bandOf(2.9)='to_improve'`, `bandOf(0)='to_improve'`, `bandOf(5)='strong'`.
  - `describe.each(LOCALES)`: `buildNotSelected` with averages `{knowledge:4.5, communication:3.2, problem_solving:2.0, role_fit:3.0}` has 4 criteria in `VIVA_CRITERIA` order with bands `['strong','ok','to_improve','ok']`; each `text` is non-empty and the three bands give three different texts for the same criterion; `opening` and `closing` non-empty; `language` matches; Bangla script present iff `bn`.
  - **F1 no numbers:** `JSON.stringify(report)` contains no ASCII or Bangla digit (`/[0-9\u09E6-\u09EF]/`).
  - `averages: null` gives `criteria: []` with opening and closing still present.
  - **F1 type test:** `expectTypeOf<keyof NotSelectedInput>().toEqualTypeOf<'language' | 'averages'>()`.
  - **F1 sentinel:** call the builder with an input object that also carries `comment: 'SENTINEL-COMMENT-9f3'` and `memberName: 'SENTINEL-NAME-Rahela'` (cast through `unknown`); `JSON.stringify` of the result contains neither. (Proves the builder ignores extra fields.)
  - `buildLapsed` for each step and locale: `notice` differs per step; `lapseStepOf('lapse_assessment')='assessment'`, `'lapse_viva_booking'='viva_booking'`, `'record_no_show'='viva_attendance'`, `lapseStepOf('withdraw')=null`.
  - Pinned English copy: opening `Thank you for coming to your viva. The panel looked at four areas. This is how they saw each one.`; closing `We could not offer you the position this time. We hope this helps you prepare, and we would be glad to see you apply again.`; per criterion, strong `You showed strong {area}.`, ok `Your {area} was fair, with room to grow.`, to_improve `{area} is the area to work on most.` with `{area}` = `knowledge`, `communication`, `problem solving`, `fit with the role`; lapsed `assessment`: `You did not start your online assessment before the window closed, so your application has ended.`, `viva_booking`: `You did not book a viva time before the booking window closed, so your application has ended.`, `viva_attendance`: `You did not attend your booked viva, so your application has ended.`
- [ ] **Step 2: Failing integration test** `viva-feedback-schema.int.test.ts` (migrate with `startTestDb`, bound parameters only): inserting a second `(application_id, kind)` fails; the same application with the other kind succeeds; `kind='other'` fails; `status='released'` with null `released_at` fails; `kind='lapsed'` with `status='draft'` and `report.step = 'assessment'` fails, and with `step = 'viva_attendance'` succeeds; the app role (`t.db`) can UPDATE a draft to released (grant check).
- [ ] **Step 3: Run** `pnpm test viva-report` and `pnpm test:int viva-feedback-schema`. Expected: FAIL (module and table missing).
- [ ] **Step 4: Implement** the table in `schema.ts`; run `pnpm db:generate`, rename the file to `0025_viva_feedback.sql` only if the tool picks another name (keep `meta/_journal.json` consistent); write `viva-report.ts` (domain imports only `rubric.ts` and `shared/kernel`, so `domain-imports-only-kernel` holds). `bandOf` compares the already-rounded average, so 3.95 (rounded to 4.0 by `averageRatings`) is strong.
- [ ] **Step 5: Run** the same two commands, then `pnpm typecheck && pnpm depcruise`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(scheduling): viva_feedback table and the fixed-sentence report builder`

---

### Task B2: Handler, HR release and candidate read (F1, D8, D9)

**Files:**
- Create: `src/modules/scheduling/application/viva-feedback.ts`
- Modify: `src/modules/scheduling/index.ts`, `src/container.ts` (pass `appUrl: cfg.APP_URL`), `seed/viva.ts` and the scheduling int tests that call `createScheduling` (add `appUrl`)
- Test: `src/modules/scheduling/viva-feedback.int.test.ts` (setup copied from `timers.int.test.ts` and `guarantees.int.test.ts`: real pipeline, `rt.deliver(handlerName, event)`)

**Interfaces:**
- Consumes: `pipeline.getForAssessment(applicationId)` (`userId`, `status`, `jobPostingId`, `locale`), `pipeline.lockStatus(tx, id)`, `deps.jobs.getJobSchedule`, `deps.notify.enqueueEmail`, `identity.getEmail`, `averageRatings`, `requireStaff`, `requireRole`, `candidateCode`.
- Produces:
```ts
type Deps = { db: Db; clock: Clock; audit: AuditWriter; notify: Notify; appUrl: string;
  jobs: Pick<Jobs, 'getJobSchedule'>; identity: Pick<Identity, 'getEmail'>;
  pipeline: Pick<Pipeline, 'getForAssessment' | 'lockStatus'> };
export type VivaFeedbackDraft = { applicationId: string; candidateCode: string; jobTitle: string;
  report: VivaReport; createdAt: Date };
export type VivaFeedbackRead = { kind: VivaReport['kind']; report: VivaReport; createdAt: Date }; // createdAt = released_at
export function createVivaFeedback(deps: Deps): {
  onTransitioned(event: DomainEvent, tx: Tx): Promise<void>;
  release(user: SessionUser, applicationId: string): Promise<Result<void>>;
  listDrafts(user: SessionUser): Promise<Result<VivaFeedbackDraft[]>>;
  getForUser(userId: string, applicationId: string): Promise<Result<VivaFeedbackRead>>;
};
export type VivaFeedback = ReturnType<typeof createVivaFeedback>;
```
`createScheduling` exposes `vivaFeedback` and `register` adds `runtime.registerHandler('scheduling.viva-feedback', ['ApplicationTransitioned'], vivaFeedback.onTransitioned)`. Add `export type { VivaFeedback, VivaFeedbackDraft, VivaFeedbackRead } from './application/viva-feedback'` and `export type { VivaReport } from './domain/viva-report'` to `scheduling/index.ts`.

Behaviour pinned:
- Handler reads `payload.{applicationId, to, event}`. `to='not_selected'`: lock the application row (`lockStatus`, must still be `not_selected`), load the application's booking with `status='completed'` (newest `closedAt`), `averageRatings(sheets.map(s => ({ ratings: s.ratings })))` (only ratings are selected from `panel_scores`; the query does not select `comment` or `member_id`), insert a **draft** with `onConflictDoNothing`, audit `viva_feedback.created` (`{kind, status:'draft'}`, SYSTEM). No completed booking: throw (retry), never an empty report. `to='lapsed'`: `lapseStepOf(event)`; unknown event: do nothing; step `viva_attendance` (a no-show, D12): insert a **draft**, audit `viva_feedback.created`, no email; otherwise insert `status='released'`, `releasedAt=now`, `releasedBy=null`, audit `viva_feedback.released` (actor SYSTEM), enqueue `feedback_ready`. Any other `to` (`offer_declined`, `withdrawn`, `hired`, `declined`): return before any query.
- Email: template `feedback_ready`, data `{jobTitle, portalUrl: `${appUrl}/${locale}/me/feedback/${applicationId}`}`, `idempotencyKey: 'feedback_ready:${applicationId}:viva:${kind}'`. Only when the insert returned a row.
- `release`: `requireStaff`, `requireRole(user, ['hr_recruiter','hr_admin'])` (`sys_admin` and `panel` refused with `forbidden`); a non-UUID or unknown draft is `not_found`; one transaction: `lockStatus` first (the application must still be `not_selected` or `lapsed`, else `conflict`: a reopened no-show cannot be released), then `UPDATE ... SET status='released', released_by, released_at WHERE application_id=$1 AND kind=<the application's current status, `not_selected` or `lapsed`> AND status='draft' RETURNING` (a reopened application can hold an old no-show draft and a new `not_selected` draft: release only the one that matches); `listDrafts` returns only drafts whose application is still `not_selected` or `lapsed`; no row and a released one exists -> `conflict`; none at all -> `not_found`. Audit `viva_feedback.released` with `{applicationId, kind}` (no report text), enqueue the email above, same transaction.
- `getForUser`: owner check first (`getForAssessment(...).userId === userId`, else `not_found`, same as `evaluation.feedback.getForUser`); only `status='released'` rows; a `lapsed` row only while the application status is `lapsed`; newest `releasedAt` wins; none -> `not_found`.

- [ ] **Step 1: Failing tests** in `viva-feedback.int.test.ts` (fixtures: an application, a slot, a completed booking with sheets, via direct inserts with bound parameters):
  - `not_selected creates a draft from the averaged ratings`: two sheets (ratings 5,4,3,2 and 3,4,3,2 by member) deliver the event; one row `status='draft'`, bands `['strong','ok','ok','to_improve']`... (averages 4.0, 4.0, 3.0, 2.0 -> `['strong','strong','ok','to_improve']`); no email in `notify.emails`.
  - `F1 sentinel`: sheets with `comment` `'SENTINEL-COMMENT-9f3 she hesitated'` and members whose user rows are named `'SENTINEL-NAME-Rahela'`; after delivery, `SELECT report::text FROM scheduling.viva_feedback` contains neither sentinel, no member id (`U(1)`, `U(2)` strings), and no digit; the audit rows for `viva_feedback.%` contain neither sentinel.
  - `no-show reschedule uses the completed booking`: application with a `no_show` booking (sheets all 1) and a later `completed` booking (sheets all 5): bands are all `strong`.
  - `no completed booking throws` (`rejects`) and writes nothing.
  - `no sheets gives an empty criteria list`.
  - `redelivery is idempotent`: delivering twice leaves one row; a second `release` is a `conflict` and sends one email.
  - `lapsed is released at once and emailed once` for `lapse_assessment` and `lapse_viva_booking` (`step` `assessment`, `viva_booking`, `status='released'`, one `feedback_ready` row with key `feedback_ready:{id}:viva:lapsed`); the application must really be `lapsed` (set with a bound UPDATE).
  - `a no-show notice is a draft` (`record_no_show`, `step` `viva_attendance`): no email; HR lists and releases it; after HR reopens the application (`lapsed` to `viva_invited`) the draft is gone from `listDrafts`, `release` is `conflict`, and the candidate read is `not_found`.
  - `no report for offer_declined, withdrawn, hired, declined`: deliver each `to`; table stays empty.
  - `lapsed then reopened then not_selected`: both rows exist (deviation 1).
  - `release`: HR (`hr_recruiter` and `hr_admin`) succeed, row `released`, `released_by` is the user, one email enqueued, one audit row `viva_feedback.released` without report text; **denied**: `panel` (the chair too), `sys_admin`, `candidate`, a user without verified 2FA, unknown id, non-UUID -> `forbidden` / `forbidden` / `forbidden` / `forbidden`-or-`unauthenticated` as `requireStaff` returns (assert the code `requireStaff` gives) / `not_found` / `not_found`; the draft stays `draft` after every denied call.
  - `getForUser`: owner sees a released row; owner of a draft gets `not_found` (candidate cannot read a draft); another candidate gets `not_found` for a released one; a `lapsed` row is hidden after the application moves to `viva_invited` (the owner never saw a draft either way); newest `releasedAt` wins when two rows are released.
- [ ] **Step 2: Run** `pnpm test:int viva-feedback`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `viva-feedback.ts` per the pinned behaviour; wire it in `index.ts` (`registerGuards` stays first); add `appUrl` to `Deps` of `createScheduling` and to its callers. Use `withTx` for `release`; the handler runs on the `tx` it is given (as `timers.ts` does). Reads select explicit columns (never `panel_scores.comment`).
- [ ] **Step 4: Run** `pnpm test:int viva-feedback`, then `pnpm test:int scheduling` (existing scheduling tests still compile with the new dep), `pnpm typecheck && pnpm depcruise && pnpm lint`. Expected: PASS. If `no-circular` fails, a type import from `evaluation` crept in: do not import `FeedbackReport` here.
- [ ] **Step 5: Commit** `feat(scheduling): create and release the not_selected and lapsed reports`

---

### Task B3: Routes and the composed candidate read

**Files:**
- Create: `src/container-feedback.ts`, `src/container-feedback.test.ts`, `src/app/api/v1/staff/viva-feedback/route.ts`, `src/app/api/v1/staff/viva-feedback/[applicationId]/release/route.ts`
- Modify: `src/container.ts` (`feedback: composeFeedback(evaluation.feedback, scheduling.vivaFeedback)`; the `Container['feedback']` type becomes `ReturnType<typeof composeFeedback>`), `src/app/api/v1/feedback/[applicationId]/route.ts` only if its types need it (it already calls `c.feedback.getForUser(userId, applicationId)`)
- Test: `src/container-feedback.test.ts` (unit, fakes), `src/app/api/v1/staff/viva-feedback/viva-feedback-routes.int.test.ts` (pattern: `staff-routes.int.test.ts`, mocked session)

**Interfaces:**
- Consumes: `Evaluation['feedback']['getForUser']` (`Result<{stage; report: FeedbackReport; createdAt}>`), `Scheduling['vivaFeedback']`, `vivaRoute` (`src/app/api/v1/viva-route.ts`, `post: true` replays by `Idempotency-Key`).
- Produces:
```ts
export type CandidateFeedback =
  | { kind: 'declined'; stage: FeedbackStage; report: FeedbackReport; createdAt: Date }
  | { kind: 'not_selected' | 'lapsed'; report: VivaReport; createdAt: Date };
export function composeFeedback(
  declined: Pick<Evaluation['feedback'], 'getForUser'>,
  viva: Pick<VivaFeedback, 'getForUser'>,
): { getForUser(userId: string, applicationId: string): Promise<Result<CandidateFeedback>> };
```
`FeedbackStage` and `FeedbackReport` come from `@/modules/evaluation` (already exported). Routes: `GET /api/v1/staff/viva-feedback` -> `c.scheduling.vivaFeedback.listDrafts(user)`; `POST /api/v1/staff/viva-feedback/{applicationId}/release` (`post: true`) -> `release(user, params.applicationId!)`. Update `docs/03-architecture.md` §E route table in B4.

- [ ] **Step 1: Failing unit tests** `container-feedback.test.ts`: both sources `not_found` -> `not_found`; only declined -> `{kind:'declined', ...}`; only viva -> its `kind`; both present -> the one with the newer `createdAt`; a source returning a non-`not_found` error -> that error is returned (never hidden by the other source).
- [ ] **Step 2: Failing route tests** (`pnpm test:int viva-feedback-routes`): `GET /staff/viva-feedback` and the release POST: anonymous -> 401; candidate -> 403; `panel` (chair) release -> 403 and the draft is unchanged; `sys_admin` -> 403; `hr_recruiter` release -> 200 and a second POST with the **same** `Idempotency-Key` replays the first response with one email row, a second POST with a **new** key -> 409; unknown or malformed `applicationId` -> 404. A route walk: every file under `src/app/api/v1/staff/viva-feedback/**` that exports `POST` uses `vivaRoute` with `post: true` (read the source files; fail otherwise). `GET /feedback/{id}`: owner gets 200 with `kind: 'not_selected'` once released; **owner gets 404 while the row is a draft**; another candidate 404.
- [ ] **Step 3: Run** `pnpm test container-feedback` and `pnpm test:int viva-feedback-routes`. Expected: FAIL.
- [ ] **Step 4: Implement** `composeFeedback`, the two route files (each a few lines, as `staff/viva/mine/route.ts`), and the container wiring.
- [ ] **Step 5: Run** both commands, then `pnpm typecheck && pnpm depcruise && pnpm lint && pnpm test:int staff-routes`. Expected: PASS. The page in `me/feedback` will now fail typecheck on `report.strengths` (union); B4 fixes it, so do B3 and B4 on one branch and run the full typecheck after B4. If you must commit B3 alone, narrow the page with `if (found.value.kind !== 'declined') notFound()` first.
- [ ] **Step 6: Commit** `feat(api): release viva feedback and read both feedback kinds in one route`

---

### Task B4: Pages, strings, seed, E2E, docs

**Files:**
- Create: `src/app/[locale]/(staff)/staff/viva-feedback/page.tsx`, `.../ReleaseButton.tsx`, `tests/e2e/viva-feedback.spec.ts`
- Modify: `src/app/[locale]/(candidate)/me/feedback/[applicationId]/page.tsx`, `src/app/[locale]/(staff)/staff/_tabs.tsx` (add `'viva-feedback'` to `TABS`), `messages/bn.json`, `messages/en.json` (`staff.tabs.viva-feedback`, `staff.vivaFeedback.*`, `feedback.vivaTitle`, `feedback.lapsedTitle`, band labels), `seed/viva.ts` (+ `seed/viva.int.test.ts`), `docs/01-prd.md` (FBK-05 row traceability), `docs/03-architecture.md` (§A/§C/§E)
- Test: `seed/viva.int.test.ts`, `tests/e2e/viva-feedback.spec.ts`, `src/app/api/v1/staff/staff-routes.int.test.ts` untouched

**Interfaces:**
- Consumes: `c.scheduling.vivaFeedback.listDrafts(user)`, `release`; `c.feedback.getForUser` (now `CandidateFeedback`); `StaffTabs`, `staffUser`, `DataTable`, `EmptyState`, `Button`, `postJson` (`@/ui/post-json`), as the staff viva page and `OutcomeForm.tsx` do.
- Produces: page `/{locale}/staff/viva-feedback` (HR only; panel and others see the `forbidden` paragraph as `viva/page.tsx` does for a refused service call); `ReleaseButton({ applicationId }: { applicationId: string })` client component posting to `/api/v1/staff/viva-feedback/${applicationId}/release` with one `Idempotency-Key` per mount (the `useRef` pattern of `OutcomeForm`), then `router.refresh()`; the candidate page switch on `found.value.kind`: `declined` renders the current cards unchanged; `not_selected` renders opening, one `<li>` per criterion (a localised criterion label from messages, the band label, then `text`) and closing; `lapsed` renders `notice`. No new components beyond these.

- [ ] **Step 1: Failing seed test** in `seed/viva.int.test.ts`: after `seedViva`, `scheduling.viva_feedback` holds four rows: a `not_selected` draft, a `not_selected` released, a `lapsed` (assessment) released and a `lapsed` (no-show) draft, each on a different application; none of the report JSON holds a digit, a seeded comment, or a panel user's name or email.
- [ ] **Step 2: Failing E2E** `tests/e2e/viva-feedback.spec.ts`, title `E2E-FBK-05 not_selected report: HR releases a draft and only then the candidate sees it`. Pattern: `viva-flow.spec.ts` (`test.skip` when `.seed-secrets.json` is missing, `vivaCase` from `helpers/viva.ts`, `staffSignIn`). Steps: book and score as in E2E-04 with a sentinel comment `'SENTINEL-COMMENT-9f3'`; the chair records `not_selected`; poll `scheduling.viva_feedback` (via `sql(...)` helper with `$1` parameters) until one `draft` row exists; the candidate opens `/en/me/feedback/{applicationId}` -> expects the not-found view (draft is invisible); the chair (panel role) opens `/en/staff/viva-feedback` -> forbidden text and no Release button; HR signs in, opens the page, the draft is listed and shows no `SENTINEL-COMMENT-9f3`; clicks `Release`; candidate reloads and sees the opening sentence, four criteria and the closing sentence, and not the sentinel; the page has no axe violations (`expectNoAxeViolations`) in `en` and `bn`; an email with subject `/Your feedback is ready/` reaches the candidate (`emailWithSubject`).
- [ ] **Step 3: Run** `pnpm test:int seed/viva` and `pnpm test:e2e --workers=1 tests/e2e/viva-feedback.spec.ts`. Expected: FAIL (E2E may be `skipped` without the compose stack and secrets: record that as NOT VERIFIED, not PASS).
- [ ] **Step 4: Implement** the pages, strings (every key in both `messages/bn.json` and `messages/en.json`; check with the existing messages parity test), seed rows (through `scheduling.vivaFeedback` and the existing seed paths in `seed/viva.ts`: move an application to `not_selected` / `lapsed` with the same direct status update the seed already uses for `viva_invited`, then call the handler with a built event; a released row is the draft plus `release` as `hr.admin@shapla.test`), and the docs: in `docs/01-prd.md` the FBK-05 row gets "Built in `scheduling` (`viva_feedback`), Plan 4 PR B, test ids B1-B4"; in `docs/03-architecture.md` §E add the two staff routes and the `kind` on `/feedback/{applicationId}`, §C add `viva_feedback` owned by `scheduling`, and an amendment note "FBK-05 lives in scheduling, not evaluation (no-circular)"; add a Status line to the Plan 4 doc with evidence and NOT VERIFIED items.
- [ ] **Step 5: Run** `pnpm test:int seed/viva`, `pnpm test:e2e --workers=1 tests/e2e/viva-feedback.spec.ts tests/e2e/viva-flow.spec.ts`, then the gates: `pnpm lint && pnpm typecheck && pnpm depcruise && pnpm test && pnpm test:int`. Expected: PASS (E2E: PASS or skipped-and-recorded).
- [ ] **Step 6: Commit** `feat(web): HR release page and candidate view for viva feedback`, then a separate `docs: record FBK-05 placement and status`.

---

### Part B review focus

1. **F1 leak:** sentinel comments and names reach neither the report, nor the audit rows, nor the email data (B2). The builder's input type is `{ language, averages }` and nothing else (B1).
2. **A draft is invisible to the candidate** (B2 `getForUser`, B3 route, B4 E2E) and only HR roles can release (B2 and B3 denied paths, including the chair).
3. **A reopened application** keeps its old `lapsed` row but does not show it, and still gets its `not_selected` report (deviation 1 and 2).
4. **Retries:** the handler can run twice; one row, one email.

### Residual risk and not verified (Part B)

- A one-member panel makes the averaged band the single member's own judgement; the report shows only a band, never a number, but that member is identifiable to HR from the sheet. Accepted (the guarantee is about the candidate-facing report).
- Bangla wording and all report sentences are synthetic and not HR-reviewed. Cut-offs 4.0 / 3.0 are the owner's defaults (D9).
- E2E needs the compose stack and `pnpm seed` secrets; without them it is skipped and recorded as NOT VERIFIED.
- Whether `niyog_app` gets UPDATE on the new table by default privileges is asserted by the B1 integration test, not assumed.
