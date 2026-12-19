# Plan 4 — Offers, employee record and the `not_selected` report: design

**Status:** DRAFT for the architecture gate (2026-12-20). Nothing is built. A builder check read this against the code on 2026-12-20; what the repo could answer is applied below. **Two decisions need the owner's answer: D11 and D12.** Base: `origin/main` at `0b0a204` (PR #7, Plan 3). Branch `docs/plan-4-offers`.
**Spec it extends:** `docs/01-prd.md` ONB-01..03, FBK-05; `docs/03-architecture.md` §B (state machine), §E (API), §F (tables); `docs/adr/ADR-019-offer-letter-rendering.md`; Plan 3 design (`2026-12-19-plan-3-viva-scheduling-design.md`) for the guard registry this plan reuses.

## Intent and why

After the viva, a person has said `selected`. This plan carries that candidate to a signed-off job offer and a hired employee, and gives the candidates who were `not_selected` (or who lapsed) a respectful, honest report. The owner's standing concern is the same as Plan 3: **people decide, and the system can prove nothing else could have.** An offer is money and a contract, so the proof matters more here than polish.

Guarantees (O1–O5). Each gets a test that tries to break it.

| # | Guarantee | Source |
|---|---|---|
| O1 | No offer reaches a candidate unless a person approved it, and the approver is not the drafter. The application can reach `offered` only through that approval. | ONB-01, DEC-05 |
| O2 | The salary is inside the position's band when drafted and again when approved. | ONB-01 |
| O3 | Only the candidate who owns the application can accept or decline, once, before the offer expires, and acceptance needs their typed full name. | ONB-02 |
| O4 | `hired` is reachable only by accepting an approved offer, and one acceptance creates exactly one employee record at the position's access level. | ONB-03 |
| O5 | Every offer change is audited with who did it, in the same transaction as the change. Audit data holds IDs, never salary or names. | ADR-009 |

FBK-05 guarantee (F1): a `not_selected` report is built **only** from the panel's averaged ratings. It holds no panel comment, no panel member name and no number a person could trace to one member. Limit: a slot can have a one-member panel, so a band can be that one member's own rating; the report shows no number, and only HR (never the candidate) can see who sat on the panel. A person releases it; it is never sent by itself.

## Goals, non-goals, anti-goals

**Goals:** ONB-01 (draft and approve with salary band and two-person rule), ONB-02 (printable letter, typed-name acceptance, 7-day expiry), ONB-03 (one onboarding email, employee record at the position's access level), FBK-05, and a test suite that tries to break O1–O5 and F1.
**Non-goals (Plan 5 or later):** document checklist and verifier (ONB-04); check-ins, risk score and supervisor alert (ONB-05); HRIS export (ONB-06, P2); e-signature; server-side PDF; counter-offers or negotiation; talent pool (FBK-04, P1); VIV-06 AI panel brief (P1).
**Anti-goals:** a system or AI actor must never approve or send an offer, and a green path that holds only because the UI hides a button is a failure. A rejection report must never be sent without a person releasing it. The report must never reveal how the panel voted.

## Constraints

Plan 1–3 constraints carry over: no new dependencies; running cost $0; synthetic data; module rules (`pnpm depcruise`, including `no-circular`, which counts type-only imports); handlers only parse and call one application service; every UI string in `messages/bn.json` and `messages/en.json`; Conventional Commits authored by the repository owner, **no AI attribution lines**. Staff endpoints require staff role and completed 2FA. Another user's id returns `not_found`. Semgrep forbids string-built SQL, even in tests.

## Approaches considered

| | How | Trade-off |
|---|---|---|
| **A. One transaction per action, with guards (chosen by the owner)** | Approve = offer row + `send_offer`; accept = offer row + `accept_offer` + employee row; all in one transaction through `pipeline.transitionInTx`. A guard per offer event refuses it unless the offer row is in the matching state. | Atomic, no half states. Amends `03 §D`, which lists `OfferApproved → pipeline` as an event. Same pattern as Plan 3. |
| B. Events only, as `03` reads literally | `OfferApproved` event; a pipeline handler later runs `send_offer`. | Matches the doc. But an offer can be approved while the application is still `selected`, a failed handler leaves them apart, and acceptance would need a pending state. |
| Thinner: offer columns on the application | No new module. | Cannot hold the `approved_by <> drafted_by` CHECK, revision history or the expiry job. Dropped. |

**FBK-05 placement.** I first proposed adding a `viva` stage to `evaluation/feedback`. **That does not work:** `scheduling` already imports `evaluation` (the assessment summaries), so `evaluation` importing `scheduling` for the ratings is a cycle, and `depcruise` `no-circular` fails on it. FBK-05 therefore lives in `scheduling` (which owns the ratings) as `scheduling/application/viva-feedback.ts`. The container composes the candidate read route over both feedback sources. This is my call; the owner agreed to "FBK-05 in feedback", not to this placement.

## Design

### Offers (PR A)

**Module** `onboarding` (new, schema `onboarding` already exists empty). Tables, in migration `0024`:

- `onboarding.offers`: `id`, `application_id`, `version` (optimistic lock), `status` (`draft | approved | accepted | declined | expired | withdrawn`), `salary`, `joining_date`, `location`, `reporting_manager_name`, `reporting_manager_email`, `drafted_by`, `approved_by`, `approved_at`, `expires_at`, `letter_version`, `letter_sha256`, `accepted_at`, `accept_name`, `accept_ip`, `closed_at`, `closed_by`, `closed_reason`. `CHECK(approved_by IS NULL OR approved_by <> drafted_by)`, `CHECK(status NOT IN ('approved','accepted') OR approved_by IS NOT NULL)`. **Unique index on `application_id` where `status <> 'withdrawn'`** (`03 §F` says plain `UNIQUE(application_id)`, which would forbid a revised offer; this amends it).
- `onboarding.employees`: `id`, `user_id` (unique), `application_id` (unique), `offer_id` (unique), `position_title`, `access_level`, `joining_date`, `location`, `reporting_manager_name`, `reporting_manager_email`, `created_at`. The reporting manager is a name and email on the offer and the employee record, **not** a user account and not a field on the position (owner-approved default).

**Flow and who may do it** (HR = `hr_recruiter` and `hr_admin`; `sys_admin` has no offer powers):

| Step | Actor | What happens, in one transaction |
|---|---|---|
| Draft | HR | Application must be `selected`. Salary validated against the position band (O2). One non-withdrawn offer per application. |
| Approve | `hr_admin`, not the drafter | Re-validate the band (O2); freeze the rendered letter's SHA-256; set `expires_at = now + offerExpiryDays`; **write the offer row first, then** `send_offer` as `SYSTEM` through `transitionInTx`; audit; enqueue `offer_ready`; publish `OfferApproved` and a delayed `OfferExpiryDue` at `expires_at`. |
| Withdraw | drafter or `hr_admin` for a draft; `hr_admin` only for an approved offer, with a reason of at least 10 characters | Draft: status `withdrawn`, no transition. Approved: status `withdrawn` plus the new transition `withdraw_offer` (`offered → selected`, human, reason required), then HR may draft a new offer. Audited; the candidate is emailed (`offer_withdrawn`). An accepted offer cannot be withdrawn. |
| Accept | the owning candidate | See below. |
| Decline | the owning candidate | Offer `declined`, `decline_offer` as the candidate, audit, `OfferDeclined`. |
| Expire | `SYSTEM`, delayed job | If the offer is still `approved` and `now >= expires_at`: offer `expired`, `decline_offer` as `SYSTEM`, audit, candidate emailed. A job that fires after acceptance, decline or withdrawal changes nothing. |

**Lock order** (as D12 in Plan 3): application row first (`pipeline.lockStatus`), then the offer row `FOR UPDATE`, then write the offer, then call `transitionInTx` (which appends the audit entry last).

**The guards** (O1, O3, O4). `GUARDED_EVENTS` grows from four to `+ send_offer, accept_offer, decline_offer, withdraw_offer`. A guarded event with no registered guard is refused (fail closed, already built). `onboarding` registers them from the composition root:

- `send_offer`: actor is `SYSTEM`; the application has an offer with status `approved`, `approved_by` set and different from `drafted_by`, and `expires_at` in the future.
- `accept_offer`: the actor is a candidate who owns the application; the offer is `accepted` with `accept_name` and `accepted_at` set, and `accepted_at <= expires_at`.
- `decline_offer`: for a candidate actor the offer is `declined`; for `SYSTEM` the offer is `expired` and `expires_at <= now`.
- `withdraw_offer`: the actor is `hr_admin` and the offer is `withdrawn` with a reason.

**Acceptance** (`POST /offers/{id}/accept`, `Idempotency-Key` required). Body `{ fullName }`. The name must equal the candidate's name on file (`pipeline.candidates.full_name`, read through `getForAssessment().known.fullName`) after normalisation (trim, collapse whitespace, NFC, case-fold); a mismatch is `validation_failed` and stores nothing. If retention has already removed the name on file, acceptance is refused (`validation_failed`, `name_unavailable`): nothing to match against means no acceptance. On success the offer stores `accept_name` as typed, `accepted_at`, `accept_ip` (`src/proxy.ts` overwrites `x-forwarded-for` with the one address it computed, so the client cannot spoof it, and config refuses to boot outside dev and test without `TRUSTED_PROXY_HOPS`; whether that address is the right one depends on the hop count matching the real proxy chain, which is NOT VERIFIED), the `letter_version`, and the SHA-256 of the letter **re-rendered at acceptance**, which must equal the hash frozen at approval or the call is refused (`conflict`, `letter_changed`). The same transaction writes the employee row (`access_level` copied from the position), runs `accept_offer`, audits, enqueues the `onboarding_welcome` email with idempotency key `onboarding_welcome:{offerId}` (sent once), and publishes `OfferAccepted` and `EmployeeCreated`. An offer past `expires_at` is refused even if the expiry job has not run yet. **One person, one hire (D11, proposed):** a candidate can hold offers for two jobs, and the employee row is unique per user. If the user already has an employee record the acceptance is refused (`conflict`, `already_employee`). Otherwise, in the same transaction, the candidate's other live applications are withdrawn as that candidate (the accept page says so before the click), because the role change to `employee` would lock them out of the candidate-only routes anyway.

**Access level.** `identity` owns users, so `onboarding` never writes them. A new handler in `identity` on `EmployeeCreated` (payload: `userId`, `accessLevel`; own transaction; idempotent) sets `role = 'employee'` and `access_level` **only for a user whose role is currently `candidate`**. It can never change a staff user. There is a short lag between acceptance and the role change.

**Letter** (ADR-019). Server-rendered HTML from a versioned template (`offer-letter-v1`), Bangla and English, print CSS, self-hosted Noto Sans Bengali. Candidates view, print or "Save as PDF" in the browser; no server PDF. The wording is **synthetic and not HR-reviewed**, as with the Plan 3 rubric. Templates are immutable once a version has been used.

**Routes** (`03 §E`): `GET /offers/{id}`, `POST /offers/{id}/accept`, `POST /offers/{id}/decline`; `GET /staff/offers`, `POST /staff/offers`, `POST /staff/offers/{id}/approve`, `POST /staff/offers/{id}/withdraw`. Every POST takes an `Idempotency-Key` and replays by it (the Plan 3 DELETE routes missed this once; a route walk now checks it). Pages: `/me/offers/[id]` (letter, typed-name form, decline), `/staff/offers` (waiting for a draft, waiting for approval, approved), and a draft form.

**Emails** (new templates, bn + en): `offer_ready`, `offer_withdrawn`, `offer_expired`, `onboarding_welcome`. The welcome email carries joining date, location, reporting manager, the documents to bring and a day-one checklist as static text; the upload link arrives with Plan 5.

### The `not_selected` and `lapsed` reports (PR B, FBK-05)

- `scheduling.viva_feedback`: `application_id` and `kind` (unique together, because a lapsed application can be reopened and later become `not_selected`), `kind` (`not_selected | lapsed`), `report` (jsonb), `status` (`draft | released`), `released_by`, `released_at`, `created_at`.
- A handler on `ApplicationTransitioned` creates the row when the application becomes `not_selected` or `lapsed`. Nothing else creates it; `offer_declined` and `withdrawn` get none.
- **`not_selected`:** the panel's averaged ratings per criterion (`averageRatings()`, already built) banded **strong ≥ 4.0, ok ≥ 3.0 and < 4.0, to improve < 3.0** (owner default). The report holds, per criterion, the band and one fixed respectful sentence in the candidate's language; a fixed opening and closing; no numbers, comments or names. It is **created as a draft; HR releases it** (`POST /staff/viva-feedback/{applicationId}/release`, HR roles, audited). Release enqueues the existing `feedback_ready` email.
- **`lapsed`:** a fixed notice naming the step that was missed (assessment, viva booking, or viva attendance), chosen from the transition event. Missing the assessment or the booking window is final, so that notice is sent automatically. **A no-show is different** (HR can reopen it with `reschedule_viva`, Plan 3 D5): that notice is created as a draft and HR releases it, so a candidate is not told "you missed the viva" and then given a new slot (D12, proposed). A draft whose application was reopened disappears from HR's list and can no longer be released.
- **Read:** `GET /feedback/{applicationId}` stays one route. The container composes `evaluation.feedback.getForUser` and `scheduling.vivaFeedback.getForUser`; the candidate sees only a `released` row, only their own.
- **F1 test:** sheets whose comments and member names contain sentinel strings produce a report with none of them, and the report builder's input type contains no comment or name field at all.

## Decisions (my calls, for the owner to accept or change)

The owner has answered the five product questions with "defaults OK" (2026-12-20). D1–D8 and D10 are my proposals on top of those answers.

| # | Question | Proposed decision |
|---|---|---|
| D1 | Who drafts and approves | HR (`hr_recruiter` or `hr_admin`) drafts; `hr_admin` approves; approver ≠ drafter (service and DB CHECK). Owner-approved default. |
| D2 | Offer expiry | `offerExpiryDays`, default 7, 1–30, in the job config version (like `vivaBookingWindowDays`). Counted from approval. Owner-approved default. |
| D3 | Revising an approved offer | Not edited. `hr_admin` withdraws it and drafts a new one. **This needs a new transition `offered → withdraw_offer → selected`** (`03 §B.3` has none). Owner-approved default; the transition is my addition. |
| D4 | Acceptance proof | Typed full name only, no e-signature. Stores name, time, IP, letter version and SHA-256. The name must match the name on the application. The match rule is my call. |
| D5 | Reporting manager | Name and email on the offer and employee record; no user account. The Plan 5 alert goes to that email and to HR. Owner-approved default. |
| D6 | Letter wording | Synthetic, versioned, marked not HR-reviewed. HR supplies real text before real use. |
| D7 | Salary unit | The position band is a bare integer; the letter will say "BDT per month". **Assumed, not stated anywhere in the repo or PRD.** HR to confirm. |
| D8 | `lapsed` notices for a missed assessment or booking window are sent automatically; `not_selected` is held for HR | My call. The owner said HR reviews "each report"; these notices state a fact, not a judgement. Change it if you want all held. (No-show: see D12.) |
| D9 | FBK-05 cut-offs and send mode | Strong ≥ 4.0, ok ≥ 3.0, otherwise to improve; HR releases. Owner-approved default. |
| D10 | Numbering | This is Plan 4. Plan 5 = documents and check-ins (ONB-04, ONB-05). The old roadmap's assistant/practice and analytics/fairness plans become 6 and 7. Owner agreed the 4/5 split; 6 and 7 are my proposal. |
| D11 | **Owner to answer.** A candidate holds offers for two jobs, or accepts one while another application is live | Proposed: refuse a second acceptance (`already_employee`); on acceptance withdraw the person's other live applications in the same transaction, after a plain warning on the accept page. Alternatives: let `employee` keep candidate-route access (touches the apply and assessment routes), or refuse acceptance while another application is live (blocks a good hire on a slow second process). |
| D12 | **Owner to answer.** A no-show notice goes out, then HR reopens the viva | Proposed: the no-show notice is held as a draft for HR to release; the other two lapse notices are automatic (D8). Alternative: send all lapse notices automatically and accept that a reopened candidate may have been told they missed it. A notice HR has already released stays released: if HR then reopens the viva, the notice is hidden from the portal (a stale lapsed notice is not shown) but the email already sent cannot be recalled. |

## Test plan (what "proved" means)

Failing-first tests that try to break each guarantee:

- **O1:** a non-HR user, an HR user as approver of their own draft, a `candidate`, a `SYSTEM` actor with no approved offer and an `ai` actor each try to approve or send; refused. A route walk proves no route other than the onboarding service reaches `send_offer`, `accept_offer`, `decline_offer` or `withdraw_offer`. No guard registered: refused.
- **O2:** a salary above the max or below the min at draft; the band changed between draft and approve.
- **O3:** another candidate accepts (`not_found`); a wrong name; accept after `expires_at` with the job not yet run; accept twice; accept and decline racing; a repeated `Idempotency-Key`.
- **O4:** `hired` only through accept; two simultaneous accepts create one employee; access level equals the position's; the identity handler is idempotent and cannot touch a staff user.
- **O5:** one audit entry per change, in the same transaction; a forced failure after the transition leaves neither.
- Expiry job after acceptance, after withdrawal, after a withdraw-and-redraft (a stale job must not expire the new offer); withdraw of an accepted offer refused; welcome email sent once.
- **F1:** the leak test above; `offer_declined`, `withdrawn` and `hired` get no report; release by a non-HR user refused; a candidate cannot read a draft.
- E2E-05 (draft, second admin approves, candidate accepts, employee exists), in `bn` and `en`, plus a `not_selected` release e2e.

## Amendments this plan makes to the architecture doc (applied in task A8 and B4)

`03 §B.3` gains `offered → selected` (`withdraw_offer`, human, reason). `03 §D`: `identity` consumes `EmployeeCreated` (not `OfferAccepted`), and `onboarding` runs the state change in its own transaction instead of `OfferApproved → pipeline`. `03 §E`: add `GET /staff/offers`, `POST /staff/offers/{id}/withdraw`, the viva-feedback routes and `kind` on `GET /feedback/{applicationId}`. `03 §F`: the partial unique index on offers, the `employees` and `viva_feedback` tables. Plan 3 tests that hard-code four guarded events or scan for event names must change (listed in task A1).

## Left to the builder

Table and file names beyond those above; the exact guard signatures; Zod schemas; how the candidate's application page links to the offer; UI layout within `02-design-system.md`; how the position band and access level are read through `jobs`' public index; how the application's name is read through `pipeline`'s index; which booking's sheets feed the report when an application had a no-show reschedule; seed data for an offered, an accepted and a `not_selected` application.

## Status of evidence

Nothing here is implemented, tested or verified. Claims about current code were read on `origin/main` at `0b0a204`: the transition table, `GUARDED_EVENTS` and the guard registry, `transitionInTx`, `averageRatings`, `FeedbackReport`, the empty-or-absent `onboarding` module, `Position` columns, the `depcruise` rules and the proxy's `x-forwarded-for` handling. **Not checked:** the identity API for changing a role; where the application's full name is stored; `messages/*.json` layout for the new strings; (resolved by the builder check) which existing tests hard-code the guarded events: see task A1.
