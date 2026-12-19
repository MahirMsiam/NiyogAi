# Plan 3 — Viva scheduling and panel: design

**Status:** DRAFT for the architecture gate (2026-12-19). Nothing is built. Base: `origin/main` at `11549ab` (PR #6 merged). The local `main` ref is stale (`783c729`); branch from `origin/main`.
**Spec it extends:** `docs/01-prd.md` VIV-01..05, DEC-05; `docs/03-architecture.md` §B (state machine), §E (API), §F (tables); `docs/adr/ADR-010-auth.md`.

## Intent and why

The owner wants this plan to **prove the human-in-the-loop guarantees at the viva stage**, not to polish the demo. After the AI has scored Levels 1 and 2, people must make the final hiring decision, and the system must be able to show that nothing else could have.

The guarantees (G1–G5):

| # | Guarantee | Source |
|---|---|---|
| G1 | Only a person records `selected` / `not_selected`, and only the slot's chair or an HR user. | DEC-05, VIV-05, ADR-010 |
| G2 | The outcome cannot be recorded until every panel member of that slot has submitted their scores. | VIV-05 |
| G3 | Panel members score independently: nobody sees another member's scores before submitting their own, and submitted scores never change. | VIV-04 |
| G4 | No system or AI actor can book, complete, decide or reject at the viva stage. | DEC-05, §B.3 |
| G5 | Every viva-stage change is audited with who did it, in the same transaction as the change. | ADR-009 |

## Goals, non-goals, anti-goals

**Goals:** VIV-01 (slots), VIV-02 (self-booking, one reschedule), VIV-04 (scoring sheet), VIV-05 (outcome), the viva-booking deadline, and a test suite that tries to break G1–G5.
**Last tasks, cut first if time is short:** VIV-03 reminders and the `.ics` attachment on the confirmation email (P0 in the PRD, but they prove no guarantee).
**Non-goals (later plans):** VIV-06 AI panel brief (P1); offers, onboarding, document checks, check-ins (the Plan 1 roadmap put these in "Plan 3"; they become a later plan); the `not_selected` feedback report (FBK-05, needs this plan's ratings, so it follows); HR dashboard.
**Anti-goals:** a unanimous panel recommendation must never advance or reject anyone by itself. A guarantee that holds only because the UI hides a button is a failure even if it works.

## Constraints

Plan 1 and Plan 2 constraints carry over: no new dependencies; running cost $0; synthetic data; module rules (`scheduling` imports others only through `index.ts`; `pnpm depcruise` clean); handlers only parse and call one application service; every UI string in `messages/bn.json` and `messages/en.json`; Conventional Commits authored by the repository owner, no AI attribution lines. Staff endpoints require staff role and completed 2FA. Another user's id returns `not_found`.

## Approaches considered

| | How | Trade-off |
|---|---|---|
| A. Checks in the scheduling service only | The service checks chair/HR and "all scores in", then calls the pipeline | Least code. Any other caller that moves the pipeline as `human` skips the checks. |
| B. Checks in the database only | Triggers enforce chair, full scores, immutable scores | Hard to bypass, but errors are raw DB failures and the rules are hard to test and read. |
| **C. Guard in the pipeline, plus cheap DB constraints (chosen by the owner)** | `transitionInTx` calls a guard for the viva-stage human events; `scheduling` supplies the guard through DI; simple permanent rules are also DB constraints | One new concept in `pipeline`. Every path to the outcome goes through one place. |

## Design

### The guard (G1, G2, G4)

- `pipeline/domain` declares `GUARDED_EVENTS = complete_viva, select_candidate, reject_candidate, record_no_show`.
- `transitionInTx` gets a `guards` dependency (`event → (tx, {applicationId, actor}) => Result<void>`). After the actor check and before any write, a guarded event runs its guard on the caller's transaction. A guard error aborts the transition.
- **Fail closed:** a guarded event with no registered guard returns an error and changes nothing. The composition root (`container.ts`) registers the `scheduling` guards. `pipeline` does not import `scheduling`.
- `scheduling` guards, all run under a row lock on the active booking so they cannot race a score submission:
  - `complete_viva`, `select_candidate`, `reject_candidate`: the application has an active booking; the actor is that slot's chair or an HR user (G1); every panel member in the slot has a submitted score sheet (G2).
  - `record_no_show`: the actor is on that slot's panel or HR; the slot's start time has passed (by the injected `Clock`).
- `POST /staff/bookings/{id}/outcome` is the one outcome route. It runs `complete_viva` and then `select_candidate` or `reject_candidate` in **one transaction** (a reason of at least 10 characters is required; the pipeline already enforces that) and writes the `viva` decision row.
- The generic `POST /staff/applications/{id}/decisions` accepts only `advance` / `decline` today (checked), so it offers no viva events. If that changes, the guard still protects them, which is the reason for choosing C. A test proves it.

### Scores (G3)

- `scheduling.panel_scores`: one row per `(booking, panel member)` with a rating of 1–5 for each criterion, a comment, a recommendation (`advance` / `hold` / `not_advance`) and `submitted_at`. A `UNIQUE(booking_id, member_id)` constraint plus append-only rules (the migrator-role pattern from the decisions table) make a submitted sheet immutable.
- **Read rule (one query function, enforced server-side):** a panel member reads only their own sheet until they have submitted; after that they read all sheets for that booking. HR reads all sheets only once every member has submitted or an outcome exists. No other staff role reads any sheet.
- The recommendation is advisory. It is stored and shown. No code path reads it to change a status (anti-goal; a test greps the transition callers and a behavioural test submits unanimous sheets and checks the status is unchanged).

### Slots and bookings (VIV-01, VIV-02)

- Tables follow `03 §F`: `scheduling.viva_slots` with the `CHECK(chair_user_id = ANY(panel_user_ids))`, and `scheduling.bookings` with `UNIQUE(slot_id) WHERE status='active'` and `UNIQUE(application_id) WHERE status='active'`. Concurrent booking is decided by these indexes, and the loser gets `conflict` (not a 500).
- Overlap rule: the same panel member cannot be on two slots whose times overlap; the check and the insert share a transaction with an advisory lock per panel member.
- Booking is the candidate event `book_viva`, owner-only. Slots are listed only for the candidate's own `viva_invited` application and job.

## Decisions (my calls, for the owner to accept or change)

The spec does not settle these. They are **my proposals**, in the style of Plan 2's D1–D7.

| # | Question | Proposed decision |
|---|---|---|
| D1 | `viva_invited → lapsed` has no deadline | 7 days from the invitation (`vivaBookingWindowDays`, default 7). A one-shot delayed job fires `lapse_viva_booking` as `system`. If the application has moved on by then, the job changes nothing. |
| D2 | A candidate withdraws while a booking is active (no transition leaves a viva state for `declined`, so there is no overturn case) | The booking becomes `cancelled` and the slot is free again. **As built:** a handler on `ApplicationTransitioned` does this a moment after the withdrawal (own transaction, audited), because `pipeline` cannot import `scheduling`. Until it runs the slot stays taken. |
| D3 | When do staff first see identity? | Only panel members of the slot and HR, and only from `viva_scheduled`. Enforced in the query layer, not the UI. A panel member sees only applications for slots they are on. |
| D4 | Candidate reschedule | Once, at least 24 h before the slot, as one atomic swap to another free slot (`POST /bookings/{id}/reschedule`). This replaces the DELETE-then-rebook shape in `03 §E`, so there is never a moment with no booking. Needs an architecture-doc amendment. |
| D5 | No-show reschedule | The panel (or HR) records the no-show (`lapsed`, booking `no_show`). Only HR can then `reschedule_viva` (`lapsed → viva_invited`), at most once per application; the booking window restarts. |
| D6 | What is rated | Ratings of 1–5 on a fixed 4-criterion viva rubric (`knowledge`, `communication`, `problem_solving`, `role_fit`) in `scheduling/domain/rubric.ts` (synthetic; not HR-reviewed). No per-job rubric yet. |
| D7 | Chair decides against the panel | Allowed, because people decide. The reason is mandatory and the audit entry records the panel's average and the outcome so the gap is visible. |
| D8 | A panel member never submits | HR may remove a member who has **not** submitted from the slot before an outcome (audited). If that member is the chair, HR names another panel member as chair in the same action. Without this, G2 would deadlock a candidate. |
| D9 | Scores after the outcome | Locked. No sheet can be submitted once an outcome exists. |
| D11 | Who is "HR" and "panel" | HR = `hr_recruiter` and `hr_admin`; `sys_admin` has no viva powers. Every `panel_user_ids` entry must hold role `panel`. |
| D12 | Lock order | Always the application row first (as `transitionInTx` already does), then the booking row. Score submission takes them in the same order. |
| D10 | Slot deletion | Refused while any booking row exists for the slot (closed bookings are history and are referenced by foreign keys). |
| D13 | Scores and outcome only after the slot starts | Score sheets and the viva outcome (`complete_viva`, `select_candidate`, `reject_candidate`) are refused with `conflict` / `slot_not_started` until `clock.now() >= slot.startsAt`. Booking, rescheduling and reading stay allowed earlier. The staff brief shows a message instead of the sheet or outcome form. Status: proposed, accepted 2026-12-19 by the owner. |

## Test plan (what "proved" means)

Each guarantee gets a failing-first test that tries to break it, in unit and integration form:

- **G1:** a non-chair panel member, an HR-less staff user, a candidate, a `system` actor and an `ai` actor each try the outcome and are refused; chair and HR succeed. Unregistered guard → refused.
- **G2:** one member short → refused; last sheet submitted in a concurrent request → exactly one consistent result.
- **G3:** a member cannot read others' sheets before submitting; a second submit and an UPDATE are rejected; unanimous recommendations leave the status unchanged.
- **G4:** a table-driven test over every transition with a viva-stage target proves the event is human-only and in `GUARDED_EVENTS`; a route walk proves no other endpoint reaches those events.
- **G5:** every viva transition appends one audit entry in the same transaction; a forced failure after the transition leaves neither.
- Booking race (two candidates, one slot), overlapping panel slots, reschedule at 24 h minus 1 ms, no-show before the slot starts, D1 timeout after the candidate has already booked, D2 withdrawal with a booking.
- E2E-04 (candidate books, panel scores, chair records selected), in `bn` and `en`.

## Left to the builder

Table and file names beyond those in `03 §F`; the exact guard type signature; Zod schemas; the staff UI layout (panel brief page and scoring sheet) within `02-design-system.md`; how the 7-day job reuses the existing delayed-event runtime from Plan 2.

## Status of evidence

Nothing here is implemented, tested or verified. The claims about current code (transition table, `transitionInTx`, `decisions` table) were read on `main` at `11549ab`. Checked since the first draft: the decisions endpoint and the role names (`identity/domain/roles.ts`). Not yet checked: how `JobConfig` would carry `vivaBookingWindowDays`.
