# Plan 3 — Viva Scheduling and Panel: Implementation Plan

**Status (2026-12-19):** Tasks 1-13 built on `docs/plan-3-viva`, not merged, not deployed. Evidence from the final tree: lint, typecheck and depcruise clean; unit 453 passed; integration 310 passed (30 files); `pnpm build` passed; browser: `viva-ui` and `viva-flow` passed on mobile and desktop, plus the assessment and staff-review regression specs (the full e2e suite was NOT run). An independent review found one High (G2 race), two Medium and several Low issues; all are fixed with regression tests, including L6 (scores and the outcome are refused before the slot starts; decision D13, accepted 2026-12-19). The two DELETE routes now replay by Idempotency-Key (L4). NOT VERIFIED: real SMTP with the `.ics`, 20-way booking concurrency, real phones, HR review of the rubric and Bangla strings. Task 14 steps are done in this status line and `docs/01-prd.md` §11.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** HR opens viva slots, an advanced candidate books one, the panel scores independently, and only the slot's chair or HR records `selected` / `not_selected`, with tests that try to break each human-in-the-loop guarantee (G1–G5).

**Architecture:** A new `scheduling` module (slots, bookings, panel scores). `pipeline` gets a *guard registry*: `transitionInTx` runs a registered guard before four human viva events and refuses them if none is registered (fail closed). `scheduling` registers those guards from the composition root, so `pipeline` never imports `scheduling`. Simple permanent rules are also DB constraints.

**Tech Stack:** The Plan 1/2 stack (Next.js, Drizzle, pg-boss, vitest, Playwright). **No new dependencies.**

**Spec:** `docs/superpowers/specs/2026-12-19-plan-3-viva-scheduling-design.md` (approved 2026-12-19; decisions D1–D12 accepted with it). Also `docs/01-prd.md` VIV-01..05, DEC-05; `docs/03-architecture.md` §B, §E, §F; `docs/adr/ADR-010`.

## Deviations from the spec (found while reading the code)

- **D2 timing:** pipeline cannot import scheduling, so a withdrawn application's booking is cancelled by a handler on `ApplicationTransitioned` (seconds later, with retries), not in the same transaction. The slot stays taken until then. Task 4.
- **D6 rubric:** a constant in `scheduling/domain/rubric.ts`, not in `seed/`. Simpler; still marked not HR-reviewed.
- **No email attachments exist** (`OutgoingEmail = {to, subject, text, html}`), so `.ics` needs a port change. That is the cuttable Task 13.
- **No viva-status seed data exists**, so Task 12 adds it.

## Global Constraints

- No new dependencies; running cost $0; synthetic data.
- Module rules: `domain` imports only `shared/kernel`; modules import each other only through `index.ts`; `pnpm depcruise` clean. No business logic in `src/app/**`: handlers parse with Zod → one service → `Result`.
- Every viva-stage state change goes through `pipeline.transitionInTx`; its audit entry is written in the same transaction. Audit data holds IDs, bands and numbers, never comments or PII.
- Staff endpoints: `requireStaff` (role and completed 2FA). HR = `hr_recruiter` and `hr_admin`; `sys_admin` has no viva powers; every `panel_user_ids` entry holds role `panel`. Another user's id returns `not_found`.
- Lock order: application row first, then booking row.
- Ratings 1–5 on 4 criteria: `knowledge`, `communication`, `problem_solving`, `role_fit`. Recommendation: `advance` | `hold` | `not_advance` (advisory only). Outcome reason ≥ 10 characters (the pipeline already enforces it).
- Booking window: `vivaBookingWindowDays` (default 7, 1–30). Candidate reschedule: once, ≥ 24 h before the slot.
- Every UI string in `messages/bn.json` and `messages/en.json`.
- Conventional Commits authored by the repository owner, **no AI attribution lines** (owner's standing rule).
- Test commands: `pnpm test` (unit), `pnpm test:int` (needs Docker), `pnpm lint`, `pnpm typecheck`, `pnpm depcruise`, `pnpm test:e2e`.

## Review Focus

1. **Two candidates book the last free slot at once**: exactly one wins, the other gets `conflict`, not a 500 (Task 4).
2. **A panel member submits while the chair records the outcome**: the outcome sees either all sheets or refuses, never a half state (Task 7; lock order D12).
3. **The 7-day timer fires after the candidate already booked, or after a no-show reschedule restarted the window**: it changes nothing (Task 5).
4. **Unanimous `advance` recommendations**: status stays `viva_scheduled` until a person decides (Task 6, Task 11).
5. **HR removes the chair while sheets are in**: a new chair is named in the same action; a submitted member cannot be removed (Task 3).

---

## File map

| Path | Holds |
|---|---|
| `src/modules/pipeline/domain/guards.ts` | `GUARDED_EVENTS` |
| `src/modules/pipeline/application/guards.ts` | `TransitionGuard`, `GuardRegistry`, `createGuardRegistry` |
| `src/modules/pipeline/application/transition.ts` | modified: runs guards |
| `src/modules/scheduling/domain/` | `rubric.ts`, `slot.ts` (overlap, 24 h rule), `scores.ts` (average) |
| `src/modules/scheduling/infrastructure/schema.ts` | `viva_slots`, `bookings`, `panel_scores` |
| `src/modules/scheduling/application/` | `slots.ts`, `bookings.ts`, `scoring.ts`, `outcome.ts`, `guards.ts`, `timers.ts` |
| `src/modules/scheduling/index.ts` | `createScheduling(deps)` |
| `drizzle/0022_scheduling.sql` | tables, constraints, append-only scores |
| `src/app/api/v1/viva/**`, `src/app/api/v1/staff/{viva,bookings}/**` | routes |
| `src/app/[locale]/(staff)/staff/viva/**`, `(candidate)/me/viva/**` | pages |

---

### Task 1: Guard registry in the pipeline (G1, G2, G4 foundation)

**Files:**
- Create: `src/modules/pipeline/domain/guards.ts`, `src/modules/pipeline/application/guards.ts`
- Modify: `src/modules/pipeline/application/transition.ts` (Deps and the check before the status update, `:40`), `src/modules/pipeline/index.ts` (export `guards`), `src/container.ts` (pass registry into `createPipeline`)
- Test: `src/modules/pipeline/domain/guards.test.ts`, `src/modules/pipeline/application/transition-guards.int.test.ts`

**Interfaces:**
- Produces: `GUARDED_EVENTS: readonly ['complete_viva','select_candidate','reject_candidate','record_no_show']`; `type TransitionGuard = (tx: Tx, ctx: { applicationId: string; event: TransitionEvent; actor: Actor }) => Promise<Result<void>>`; `createGuardRegistry(): GuardRegistry` with `register(event: GuardedEvent, guard: TransitionGuard): void` and `get(event: TransitionEvent): TransitionGuard | undefined`; `pipeline.guards: GuardRegistry`; `Deps` gains `guards: GuardRegistry`.

- [ ] **Step 1: Failing unit test** `guards.test.ts`: every `TRANSITIONS` row whose target is `viva_completed`, `selected` or `not_selected`, or whose event is `record_no_show`, is human-only **and** its event is in `GUARDED_EVENTS`; `GUARDED_EVENTS` has exactly those four.
- [ ] **Step 2: Failing integration test** `transition-guards.int.test.ts` (use the `pipeline.int.test.ts` setup): (a) guarded event, human actor, **no guard registered** → `err` with code `forbidden`, details `{reason:'guard_missing'}`, status unchanged, no audit row; (b) guard returns `err(conflict)` → same error, status unchanged; (c) guard returns `ok` → transition happens; (d) a `system` actor gets `human_decision_required` before the guard runs (guard spy not called); (e) a non-guarded event never calls guards.
- [ ] **Step 3: Run both** (`pnpm test guards`, `pnpm test:int transition-guards`). Expected: FAIL (modules missing).
- [ ] **Step 4: Implement** the two guard files and the `transitionInTx` change: after `decideTransition` succeeds, if `GUARDED_EVENTS.includes(cmd.event)`, take `guards.get(event)`; none → `err(new DomainError('forbidden','No guard is registered for this decision',{reason:'guard_missing'}))`; otherwise `await guard(tx, {applicationId, event, actor})` and return its error. Every existing `Deps` construction gets `guards` (find them with `pnpm typecheck`).
- [ ] **Step 5: Run** both tests plus `pnpm test && pnpm typecheck && pnpm depcruise`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(pipeline): refuse viva decisions unless a registered guard allows them`

### Task 2: Scheduling schema, migration and config

**Files:**
- Create: `src/modules/scheduling/infrastructure/schema.ts`, `drizzle/0022_scheduling.sql` (+ journal entry), `src/modules/scheduling/domain/rubric.ts`
- Modify: `src/modules/jobs/domain/config.ts` (`vivaBookingWindowDays: z.number().int().min(1).max(30).default(7)`, and `TEMPLATE_DEFAULTS`)
- Test: `src/modules/jobs/domain/config.test.ts`, `src/modules/scheduling/scheduling-schema.int.test.ts`

**Interfaces:**
- Produces tables in schema `scheduling` (exported from `schema.ts`): `vivaSlots(id, jobPostingId → jobs, startsAt, endsAt, location, room, panelUserIds uuid[], chairUserId, createdBy, createdAt)` with `CHECK(chair_user_id = ANY(panel_user_ids))`, `CHECK(ends_at > starts_at)`, `INDEX(job_posting_id, starts_at)`; `bookings(id, slotId, applicationId, status 'active'|'cancelled'|'no_show'|'completed', rescheduleCount int default 0, bookedAt, closedAt)` with `UNIQUE(slot_id) WHERE status='active'` and `UNIQUE(application_id) WHERE status='active'`; `panelScores(id, bookingId, memberId, ratings jsonb, comment, recommendation, submittedAt)` with `UNIQUE(booking_id, member_id)`, `CHECK(recommendation IN ('advance','hold','not_advance'))`. `VIVA_CRITERIA`, `type Rating = 1|2|3|4|5`, `type Recommendation`.

- [ ] **Step 1: Failing tests:** config parses an old config without the field to `vivaBookingWindowDays: 7`, rejects 0 and 31; integration test, as the app role: second active booking for one slot and second active booking for one application each fail with unique-violation; a chair outside the panel fails the CHECK; `UPDATE` and `DELETE` on `panel_scores` fail with `42501` (grant revoked), while `INSERT` works.
- [ ] **Step 2: Run** (`pnpm test config`, `pnpm test:int scheduling-schema`). Expected: FAIL.
- [ ] **Step 3: Implement** the schema file and `0022_scheduling.sql` by hand-checking `pnpm db:generate` output (the snapshot gap for 0015–0018 may make the diff odd, so keep the SQL minimal and only for `scheduling`); add `REVOKE UPDATE, DELETE ON scheduling.panel_scores FROM niyog_app;` in the style of `0020`. Add the config field.
- [ ] **Step 4: Run** the tests and `pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(scheduling): slots, bookings and append-only panel scores`

### Task 3: Slots service (VIV-01, D8, D10, D11)

**Files:**
- Create: `src/modules/scheduling/domain/slot.ts`, `src/modules/scheduling/application/slots.ts`, `src/modules/scheduling/index.ts` (export `createScheduling`, start with slots)
- Modify: `src/container.ts` (build `scheduling` after `pipeline`, register guards in Task 7)
- Test: `src/modules/scheduling/domain/slot.test.ts`, `src/modules/scheduling/slots.int.test.ts`

**Interfaces:**
- Produces: `overlaps(a: {startsAt: Date; endsAt: Date}, b): boolean`; `createSlots(deps: {db; clock; audit; identity: Pick<Identity,'getRoles'>})` returning `{ create(user: SessionUser, i: {jobPostingId; startsAt; endsAt; location; room; panelUserIds: string[]; chairUserId: string}): Promise<Result<Slot>>; list(user, q: {jobPostingId}): Promise<Result<Slot[]>>; remove(user, slotId): Promise<Result<void>>; removeMember(user, i: {slotId; memberId; newChairId?: string}): Promise<Result<Slot>> }`. All gated by `requireStaff` + roles `hr_recruiter`/`hr_admin`. `Slot` includes `bookedBy?: boolean`.
- Consumes: identity lookup of each panel user's role (add `identity.getRoles(ids): Promise<Map<string, Role>>` if missing).

- [ ] **Step 1: Failing tests:** unit `overlaps` (touching ends do not overlap; contained overlaps). Integration: create ok; overlapping slot for the same member → `conflict`; a panel user without role `panel` → `validation_failed`; chair not in panel → `validation_failed`; a `panel`, `candidate` and `sys_admin` user calling `create` → `forbidden`; two concurrent overlapping creates → exactly one wins (advisory lock per member id, `pg_advisory_xact_lock(hashtext(memberId))`); `remove` with an active booking → `conflict`; `removeMember` for a member who has submitted a sheet → `conflict`; removing the chair without `newChairId` → `validation_failed`, with a `newChairId` in the panel → chair swapped; each create/remove/removeMember writes an audit entry (`viva.slot_created` etc.).
- [ ] **Step 2: Run** `pnpm test slot && pnpm test:int slots`. Expected: FAIL.
- [ ] **Step 3: Implement** as specified; membership changes update `panel_user_ids` and `chair_user_id` in one UPDATE so the CHECK holds.
- [ ] **Step 4: Run** the tests, `pnpm lint`, `pnpm depcruise`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(scheduling): HR creates viva slots with overlap and panel rules`

### Task 4: Booking, reschedule and withdrawal (VIV-02, D2, D4)

**Files:**
- Create: `src/modules/scheduling/application/bookings.ts`; email entries `viva_booked`, `viva_rescheduled` in `src/modules/notify/application/templates.ts` (`['jobTitle','startsAt','location','room']`) and `email.*` in both message files
- Modify: `src/modules/scheduling/index.ts`
- Test: `src/modules/scheduling/bookings.int.test.ts`

**Interfaces:**
- Produces: `createBookings(deps: {db; clock; audit; pipeline: Pick<Pipeline,'transitionInTx'|'applicationQueries'>; notify})` returning `{ openSlots(user, applicationId): Promise<Result<Slot[]>>; book(user, i: {applicationId; slotId}): Promise<Result<Booking>>; reschedule(user, i: {bookingId; slotId}): Promise<Result<Booking>> }`; and a handler `scheduling.bookings` on `ApplicationTransitioned` that cancels the active booking when `to === 'withdrawn'` (booking `cancelled`, slot free).
- `book` runs `pipeline.transitionInTx` with event `book_viva`, actor `{type:'candidate', id}`, inserts the booking in the same tx, enqueues `viva_booked` (idempotency key `viva_booked:<bookingId>`), publishes `VivaBooked`. Unique-violation → `err(conflict)`.

- [ ] **Step 1: Failing integration tests:** `openSlots` for another candidate's application → `not_found`; only `viva_invited` applications of the same job see free future slots; `book` succeeds, status becomes `viva_scheduled`, one email enqueued, audit entry exists; two concurrent `book` calls for one slot → one `ok`, one `conflict`, one booking row; booking when already `viva_scheduled` → `conflict`; `reschedule` swaps atomically (old booking `cancelled`, new `active`, `rescheduleCount = 1`, status stays `viva_scheduled`); a second reschedule → `conflict`; reschedule at slot start − 24 h + 1 ms ok, at − 24 h − 1 ms refused (`fixedClock`); withdrawal with an active booking → handler cancels it and the slot can be booked again; the handler ignores other transitions.
- [ ] **Step 2: Run** `pnpm test:int bookings`. Expected: FAIL.
- [ ] **Step 3: Implement.** The 24 h rule is a pure function in `domain/slot.ts` (`canReschedule(now, startsAt, rescheduleCount)`); add its unit test there.
- [ ] **Step 4: Run** tests, `pnpm typecheck`, `pnpm depcruise`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(scheduling): candidates book and reschedule a viva slot`

### Task 5: Booking window lapse (D1)

**Files:**
- Create: `src/modules/scheduling/application/timers.ts`
- Modify: `src/modules/scheduling/index.ts` (`register(runtime)`), `src/container.ts` (`scheduling.register(runtime)`)
- Test: `src/modules/scheduling/timers.int.test.ts`

**Interfaces:**
- Consumes: `runtime.registerHandler(name, eventType[], fn(event, tx))`, `publisher.publish(tx, event, {startAfter})`, `jobs.getConfigVersion(id)` for `vivaBookingWindowDays`.
- Produces: handler `scheduling.timers` on `ApplicationTransitioned` (when `to === 'viva_invited'`, publish `VivaBookingWindowClosed {applicationId, invitedAt}` with `startAfter = invitedAt + days`) and on `VivaBookingWindowClosed` (if the application is still `viva_invited` **and** `statusChangedAt` equals the event's `invitedAt`, run `transitionInTx` `lapse_viva_booking` as `SYSTEM`; else do nothing).

- [ ] **Step 1: Failing integration tests:** invite → timer published with `startAfter` = invite + 7 days; timer fires while still `viva_invited` → `lapsed`; timer fires after the candidate booked → no change; timer from the first invitation fires after a no-show reschedule restarted the window (`statusChangedAt` differs) → no change; timer fired twice → one transition.
- [ ] **Step 2: Run** `pnpm test:int timers`. Expected: FAIL.
- [ ] **Step 3: Implement** as above, mirroring `evaluation/assessment/application/attempts.ts:380-405` (state re-check, no reliance on timer order).
- [ ] **Step 4: Run** tests and `pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(scheduling): lapse a viva invitation when the booking window closes`

### Task 6: Panel scoring and the read rule (G3)

**Files:**
- Create: `src/modules/scheduling/domain/scores.ts`, `src/modules/scheduling/application/scoring.ts`
- Test: `src/modules/scheduling/domain/scores.test.ts`, `src/modules/scheduling/scoring.int.test.ts`

**Interfaces:**
- Produces: `averageRatings(sheets: {ratings: Record<Criterion, Rating>}[]): Record<Criterion, number>`; `createScoring(deps: {db; clock; audit})` returning `{ submit(user, i: {bookingId; ratings: Record<Criterion, Rating>; comment: string; recommendation: Recommendation}): Promise<Result<void>>; read(user, bookingId): Promise<Result<{ own: Sheet | null; others: Sheet[] | null; submittedCount: number; panelSize: number }>> }`.
- Rules: `submit` requires role `panel` and membership in that slot's panel; takes the application row lock then the booking row lock (D12); refuses when the booking is not `active` or an outcome exists (D9); a second submit → `conflict`. `read`: a panel member gets `others = null` until their own sheet exists; HR gets `others` only when `submittedCount === panelSize` or the booking is `completed`; any other staff role → `forbidden`; a non-member panel user → `not_found`.

- [ ] **Step 1: Failing tests:** unit `averageRatings`; integration: ratings outside 1–5 or a missing criterion → `validation_failed`; non-member → `not_found`; submit twice → `conflict` and the stored row unchanged; direct `UPDATE`/`DELETE` as the app role fails; member A cannot see B's sheet before submitting and can after; HR sees none until all submitted; submit after outcome → `conflict`; **unanimous `advance` recommendations from the whole panel leave the application `viva_scheduled`** (Review Focus 4).
- [ ] **Step 2: Run** `pnpm test scores && pnpm test:int scoring`. Expected: FAIL.
- [ ] **Step 3: Implement.** The audit entry for `viva.score_submitted` holds booking id, member id and the recommendation, never the comment.
- [ ] **Step 4: Run** tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(scheduling): independent panel score sheets with a blind read rule`

### Task 7: Outcome, no-show, reopen and the registered guards (G1, G2, G4, G5, D5, D7)

**Files:**
- Create: `src/modules/scheduling/application/guards.ts`, `src/modules/scheduling/application/outcome.ts`
- Modify: `src/modules/scheduling/index.ts`, `src/container.ts` (call `registerGuards(pipeline.guards, deps)` before the app serves anything)
- Test: `src/modules/scheduling/outcome.int.test.ts`

**Interfaces:**
- Produces: `registerGuards(registry: GuardRegistry, deps: {db; clock})` registering one guard per `GUARDED_EVENTS` entry: `complete_viva`, `select_candidate`, `reject_candidate` require an active booking for the application, `actor.type === 'human'`, the actor is that slot's chair **or** an HR user, and `submittedCount === panelSize`; `record_no_show` requires the actor on the slot's panel or HR, and `now ≥ slot.startsAt`. `createOutcome(deps)` returning `{ record(user, i: {bookingId; outcome: 'selected'|'not_selected'; reason: string}): Promise<Result<void>>; recordNoShow(user, bookingId): Promise<Result<void>>; reopen(user, i: {applicationId; reason: string}): Promise<Result<void>> }`.
- `record` runs `complete_viva` then `select_candidate`/`reject_candidate` in one transaction with `decision: {stage:'viva', outcome}`, marks the booking `completed`, and appends `viva.outcome_recorded` with the panel average per criterion and the outcome (D7). `recordNoShow` marks the booking `no_show`. `reopen` (HR only) runs `reschedule_viva` and refuses a second time for the same application (count `no_show` bookings ≥ 1 → `conflict`).

- [ ] **Step 1: Failing tests (each one tries to break a guarantee):** G1: a non-chair panel member, a candidate, `sys_admin`, a `system` actor and an `ai` actor each get a refusal and the status is unchanged; chair succeeds; HR succeeds; G2: one sheet missing → refusal naming the count; the last sheet submitted concurrently with `record` → one consistent result (either outcome recorded with all sheets or refused); G5: forced failure after the transition (inject a throwing audit writer) leaves status, decision and booking unchanged; D7: chair selects against a panel average of 1 → allowed with a reason, audit holds average and outcome, and a reason of 9 characters is refused; no-show before the slot starts → refused, after → `lapsed` + booking `no_show`; `reopen` as HR once ok, twice `conflict`, as chair or candidate `forbidden`, resulting `viva_invited` restarts the window (Task 5 timer publishes again); with `registerGuards` not called, `record` is refused (fail closed, via Task 1).
- [ ] **Step 2: Run** `pnpm test:int outcome`. Expected: FAIL.
- [ ] **Step 3: Implement.** Guards take the booking lock `FOR UPDATE` after the application lock the transition already holds.
- [ ] **Step 4: Run** tests, `pnpm typecheck`, `pnpm depcruise`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(scheduling): only the chair or HR records the viva outcome, after every sheet is in`

### Task 8: Identity reveal and staff read models (D3)

**Files:**
- Modify: `src/modules/pipeline/application/queries.ts` (+ export through `index.ts`): `identifiedSubject(applicationId): Promise<{ candidateCode: string; fullName: string; phone: string; district: string } | null>` (same decryption path the existing reads use)
- Create: `src/modules/scheduling/application/views.ts`
- Test: `src/modules/scheduling/views.int.test.ts`

**Interfaces:**
- Produces: `createViews(deps)` returning `{ myVivas(user): Promise<Result<VivaListItem[]>>; brief(user, bookingId): Promise<Result<{ candidate: {fullName; phone; district}; candidateCode: string; slot: Slot; assessment: AssessmentSummary; scores: Awaited<ReturnType<Scoring['read']>> }>> }`. `AssessmentSummary` comes from the existing evaluation assessment reader (`createAssessmentSummaries`).
- Rule: identity is returned only to a panel member on that slot or an HR user, and only while the application is `viva_scheduled` or later; a `panel` user never sees applications for slots they are not on.

- [ ] **Step 1: Failing tests:** panel member on the slot sees name; panel member on another slot → `not_found`; HR sees name; before `viva_scheduled` (status `viva_invited`) → no booking, no identity; `sys_admin` → `forbidden`; the staff queue and assessment queue responses still contain no identity fields (regression).
- [ ] **Step 2: Run** `pnpm test:int views`. Expected: FAIL.
- [ ] **Step 3: Implement** as specified.
- [ ] **Step 4: Run** tests and `pnpm depcruise`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(scheduling): identity is shown only to the slot's panel and HR`

### Task 9: API routes and the architecture amendment

**Files:**
- Create: `src/app/api/v1/viva/slots/route.ts` (GET `?applicationId=`), `src/app/api/v1/bookings/route.ts` (POST), `src/app/api/v1/bookings/[id]/reschedule/route.ts` (POST), `src/app/api/v1/staff/viva/slots/route.ts` (GET, POST), `.../staff/viva/slots/[id]/route.ts` (DELETE), `.../staff/viva/slots/[id]/members/[memberId]/route.ts` (DELETE), `.../staff/bookings/[id]/scores/route.ts` (GET, POST), `.../staff/bookings/[id]/outcome/route.ts` (POST), `.../staff/bookings/[id]/no-show/route.ts` (POST), `.../staff/applications/[id]/viva-reopen/route.ts` (POST), `.../staff/viva/mine/route.ts` (GET), `.../staff/bookings/[id]/brief/route.ts` (GET)
- Modify: `docs/03-architecture.md` §E (replace `DELETE /bookings/{id}` with `POST /bookings/{id}/reschedule`, add the new staff routes)
- Test: `src/app/api/v1/viva-routes.test.ts`

**Interfaces:** each handler follows `staff/applications/[id]/decisions/route.ts` (session → rate limit → Zod via `route({input, status, handler})` → `c.idempotent(scopedKey(request), user.id, …)` for POSTs) and the candidate pattern in `applications/[id]/assessment/stage-route.ts`. Zod bodies: book `{applicationId, slotId}`; scores `{ratings, comment (≤ 2000), recommendation}`; outcome `{outcome, reason}`.

- [ ] **Step 1: Failing route tests** (stub container like `assessment-routes.test.ts`): unauthenticated → 401; wrong role → 403; invalid body → 400; each route calls exactly one service method; `scheduling` errors map to 404/409.
- [ ] **Step 2: Run** `pnpm test viva-routes`. Expected: FAIL.
- [ ] **Step 3: Implement** the routes and the doc amendment.
- [ ] **Step 4: Run** `pnpm test && pnpm typecheck && pnpm lint`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): viva booking, scoring and outcome endpoints`

### Task 10: UI and messages

**Files:**
- Create: `src/app/[locale]/(candidate)/me/viva/[applicationId]/page.tsx` (free slots, book, reschedule once), `src/app/[locale]/(staff)/staff/viva/page.tsx` (HR: slot list and create form; panel: my vivas), `.../staff/viva/[bookingId]/page.tsx` (brief, scoring sheet, outcome form shown only to chair/HR)
- Modify: `messages/en.json`, `messages/bn.json` (`viva`, `staff.viva`, `email.viva_booked`, `email.viva_rescheduled`), `src/app/[locale]/(candidate)/me/applications/status-view.ts` (link `viva_invited` to the booking page), staff nav tabs
- Test: `tests/e2e/viva-ui.spec.ts` (axe check on the three pages, both locales; the outcome form is absent for a non-chair panel member, and the scoring sheet hides others' scores until submit)

- [ ] **Step 1: Failing Playwright spec** as above.
- [ ] **Step 2: Run** `pnpm test:e2e viva-ui`. Expected: FAIL.
- [ ] **Step 3: Implement** pages with existing `@/ui` components; all copy in both message files; a message-key parity test already exists (`pnpm test`) and must pass.
- [ ] **Step 4: Run** `pnpm test && pnpm test:e2e viva-ui`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ui): viva booking, panel sheet and outcome screens in Bangla and English`

### Task 11: Guarantee suite (G1–G5 as one reviewable file)

**Files:**
- Create: `src/modules/scheduling/guarantees.int.test.ts`, `src/modules/scheduling/guarantees.test.ts`

- [ ] **Step 1: Write the tests** (they should pass if Tasks 1–9 are right; a failure is a real hole):
  - **G4 table:** for every `TransitionEvent` whose target status is `viva_scheduled`, `viva_completed`, `selected`, `not_selected` or whose event is `record_no_show`/`lapse_viva_booking`: `decideTransition` refuses `ai` for all; refuses `system` except `lapse_viva_booking`; refuses `candidate` except `book_viva`.
  - **G4 route walk:** grep-style test over `src/app/api/v1/**/route.ts` and all `transitionInTx`/`transition(` callers (list from `rg`): the only callers that can pass a `GUARDED_EVENTS` event are in `scheduling`; the generic decisions route schema rejects those events.
  - **G1/G2 through the HTTP-level services** with real roles: matrix of (candidate, panel non-chair, panel chair, hr_recruiter, hr_admin, sys_admin) × (record outcome) with the expected result.
  - **G5:** every viva-stage transition appends exactly one `application.transitioned` entry and the audit chain verifies afterwards.
- [ ] **Step 2: Run** `pnpm test guarantees && pnpm test:int guarantees`. Expected: PASS; if anything fails, fix the code (not the test) in the owning task's files.
- [ ] **Step 3: Commit** `test(scheduling): prove the human-in-the-loop guarantees at the viva stage`

### Task 12: Seed data and E2E-04

**Files:**
- Modify: `seed/index.ts` (a few applications at `viva_invited`, `viva_scheduled` with booking and sheets), `seed/staff.ts` only if panel users need extra slots
- Create: `seed/viva.ts` (slots for two panel users on the seeded jobs), `tests/e2e/viva-flow.spec.ts`
- Test: `seed/viva.int.test.ts`

- [ ] **Step 1: Failing tests:** seed creates slots without overlap and the seeded `viva_scheduled` application has an active booking; `viva-flow.spec.ts` (E2E-04): candidate books, panel member 1 and 2 submit, chair records `selected`, candidate status shows the next stage; a non-chair cannot see the outcome form.
- [ ] **Step 2: Run** `pnpm test:int seed/viva && pnpm test:e2e viva-flow`. Expected: FAIL.
- [ ] **Step 3: Implement** the seed through the real services (not raw inserts) so the guards run.
- [ ] **Step 4: Run** the same commands. Expected: PASS.
- [ ] **Step 5: Commit** `feat(seed): viva slots and bookings; test(e2e): E2E-04 viva flow`

### Task 13: Reminders and `.ics` (VIV-03; cuttable)

**Files:**
- Modify: `src/modules/notify/application/email-port.ts` (`OutgoingEmail.attachments?: {filename; contentType; content: string}[]`), `src/modules/notify/infrastructure/smtp.ts`, notify send handler, `viva_booked` template
- Create: `src/modules/scheduling/domain/ics.ts` (`buildIcs(i: {uid; startsAt; endsAt; summary; location}): string`, RFC 5545 with CRLF), `viva_reminder` template; reminder publish in `timers.ts` (`VivaReminderDue` at slot start − 24 h to candidate and every panel member, idempotency key per recipient)
- Test: `src/modules/scheduling/domain/ics.test.ts`, extend `bookings.int.test.ts` and `timers.int.test.ts`

- [ ] **Step 1: Failing tests:** `.ics` has `BEGIN:VCALENDAR`, `DTSTART` in UTC, CRLF line ends, escaped commas; booking email carries the attachment; reminder sent once per recipient even if the job runs twice; no reminder when the booking was cancelled or rescheduled (stale timer).
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** tests and `pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(scheduling): booking calendar file and 24-hour reminders`

### Task 14: Docs and full verification

**Files:**
- Modify: `docs/01-prd.md` §11 (VIV-01, 02, 04, 05 → Verified only for what ran; VIV-03 per Task 13; VIV-06 stays open), `docs/06-test-strategy.md`, `docs/superpowers/plans/2026-12-19-plan-3-viva-scheduling.md` status line, spec "Status of evidence"

- [ ] **Step 1: Run the full gate:** `pnpm lint && pnpm typecheck && pnpm depcruise && pnpm test && pnpm test:int && pnpm build && pnpm test:e2e`. Record exact counts. Anything not run is written as NOT VERIFIED.
- [ ] **Step 2: Update the docs** with the recorded evidence and the residual risks (real SMTP and real phones not tested; viva rubric not HR-reviewed).
- [ ] **Step 3: Commit** `docs: record Plan 3 verification status`
