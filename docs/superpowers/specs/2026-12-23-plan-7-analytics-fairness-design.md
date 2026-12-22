# Plan 7 — Analytics and fairness monitor: design

**Status:** APPROVED by the owner on 2026-12-23: **D1 = B**, and the defaults for D2–D12. Nothing is built. Base: `main` at `5e11821` (Plans 1–6 merged). Branch `docs/plan-7-analytics`.
**Spec it extends:** `docs/01-prd.md` ANL-01..03, TRU-03, TRU-05, DEC-06, DEC-07, APP-02; `docs/02-design-system.md` (`FairnessChart`); `docs/03-architecture.md` §B.5, §C; ADR-008.
**Plan:** `docs/superpowers/plans/2026-12-23-plan-7-analytics-fairness.md`.

**D1–D12 below are decided. D1–D4 and D12 matter most.** D1 changes the PRD: its original pause rule (option A) would pause almost every job, including perfectly fair ones.

## Intent

HR needs to see how a job is going and whether the process treats groups differently. When it does, automatic declines must stop until a person has looked. The risk is that the monitor itself does harm: it can show a reviewer the gender of the "blind" candidate they just decided, or it can raise alarms from noise until nobody reads them. The design is built around those two risks.

| # | Guarantee | Source |
|---|---|---|
| F1 | Every fairness figure uses one definition of "pass", written once in SQL, for both the dashboard and the pause. | TRU-03 |
| F2 | A group with fewer than 10 candidates shows "too few to compare" and nothing else. An empty group looks the same. In small jobs its size can sometimes be worked out (see residual risks). | TRU-03 |
| F3 | A reviewer cannot read one candidate's group by deciding their case and refreshing the page: decisions move a fairness figure only when 10 more have been counted. Mapping edits, a repeated application and a future purge also move figures (see residual risks). | DEC-01 |
| F4 | Gender, division, university type and group figures never reach an AI prompt, a log line or the audit log. The pause stores which dimension was affected and a rounded ratio, never the group. | TRU-02, business rule 11 |
| F5 | A fairness warning that meets the D1 rule pauses automatic declines for that job and stage at the next hourly check. A lifted fairness pause does not come back on the same applications. | TRU-05, DEC-07 |
| F6 | Funnel numbers add up: at each stage, reached = passed + not passed + left + in progress. | ANL-01 |

## Goals and non-goals

**Goals:** one staff dashboard per job with the funnel, drop-off, time to shortlist, time to offer (ANL-01); audit agreement, override count and review-request outcomes (ANL-02); the fairness monitor (ANL-03, TRU-03); active pauses and why (DEC-07); a filterable override list (DEC-06); the fairness pause trigger (TRU-05); a screen where HR admin edits the two group mappings.

**Non-goals:** ANL-04, ANL-05, JOB-04, JOB-05, AST-07; figures across all jobs; date or group filters; gender crossed with division; CSV export; email alerts; charts of change over time; a candidate-data purge job (IAM-03, see residual risks).

## What already exists and is reused

| Need | Already there |
|---|---|
| Start, hold, lift, list and audit a pause | `src/modules/trust/application/pauses.ts`: `trigger` (line 58) already accepts `'adverse_impact'`; `gateBand` (47), `lift` (101), `list` (144) |
| At most one active pause per job and stage | partial unique index in `src/modules/trust/infrastructure/schema.ts:23`. This plan adds the cause to it, so each cause has its own pause |
| Holding a would-be decline for a person | `evaluation/screening/application/screen.ts:121`, `evaluation/assessment/application/score.ts:219` |
| Pause banner for staff, pause history and lift form | `src/app/[locale]/(staff)/layout.tsx:20`, `staff/jobs/[id]/pauses/` |
| Stage history | `pipeline.decisions`: one row per decision; the app role cannot update or delete it (`drizzle/0020_revoke_evidence_writes.sql`) |
| Agreement, override and review data | `pipeline.audit_samples`, `decisions.is_override` (`transition.ts:77`), `pipeline.review_requests` |
| Group fields | `pipeline.candidates.gender`, `.district` (one of 64 names, `form.ts:5`), `.university` (free text, `form.ts:86`) |
| Scheduled work | `runtime.registerCron`, as in `audit-sampling.ts:120` |
| Bars, tables, badges, page guard, POST wrapper | `ScoreBreakdown.tsx`, `DataTable.tsx`, `StatusBadge.tsx`, `staff/_guard.ts`, `api/v1/viva-route.ts` |

## Approaches considered

| Question | Options | Pick and reason |
|---|---|---|
| Where numbers come from | (a) SQL at request time; (b) read-model tables fed by events | **(a).** The PRD's load is 500 applications and 3 jobs. Read-model tables need handlers, backfill and repair. `03-architecture.md:235` already says trust reads other schemas through SQL views it owns. |
| How trust reads other modules' data | (a) views owned by trust; (b) a stats function in each module | **(a) for data that crosses modules.** Agreement, overrides and review requests live entirely in pipeline, so pipeline answers those with its own queries and no view. |
| Chart | (a) a chart library; (b) HTML and CSS bars | **(b).** At most 8 bars per dimension. No dependency, no client JavaScript, and `ScoreBreakdown` already draws bars this way. |
| When the check runs | (a) inside each decision; (b) on each decision event; (c) scheduled | **(c), hourly.** (a) runs a group query while holding the application row. (b) runs once per decision, although figures change only every 10. The cost of (c) is up to an hour's delay. |
| Dashboard API | (a) REST GET routes; (b) the page calls the services | **(b).** Staff pages already do this and nothing else needs the data. The `/staff/analytics/*` row in `03-architecture.md:332` is removed. |

New code: 1 migration (2 small tables, 4 views, 1 function, 1 changed index), 1 cron, 1 POST route, 3 pages, 1 setting, 1 consent text, no dependency.

## Data flow

```
pipeline.decisions ─┐
pipeline.applications ─┼─> trust.stage_outcomes ─────┐
                       ├─> trust.application_progress ─> funnel, times ─────> dashboard (both HR roles)
onboarding.offers ─────┘                              │
pipeline.candidates + 2 mapping tables ─> trust.application_groups
                                                      │
                stage_outcomes + application_groups ──┴─> compare() ─┬─> fairness table (HR admin)
                                                                     └─> hourly check ─> pauses.trigger ─> gateBand holds declines
pipeline.audit_samples, decisions, review_requests ─> pipeline oversight ──> dashboard, override list
```

Two views touch protected fields: `application_groups`, which only the fairness code reads, and `unmapped_universities` (typed names with no type yet), which only the mapping editor reads.

## Definitions

### Pass, and who is counted

Three stages have a selection decision: **screening**, **assessment** and **viva**. The offer stage is the candidate's choice, so it has no pass rate.

An application enters a stage's denominator with its **first decision there that is not `borderline`**. It passes if that decision is `advance` (or `selected` at the viva).

| Case | Treatment | Reason |
|---|---|---|
| Waiting, or borderline and not yet decided | Not counted yet | There is no outcome. It shows as "in progress" in the funnel. |
| Borderline, then decided by a person | Counted by the person's decision | That is the outcome at that stage. |
| Failed the eligibility rules | Counted as not passed at screening | Rules can hurt one group more too, and this is an automatic decline the pause also holds (`screen.ts:215`). |
| Decline held by a pause | Not counted until a person decides | It is stored as `borderline`. While a pause is on, advances land at once and declines wait, so rates look higher than they are. The page says so. |
| Declined, then reversed by a person (DEC-03, DEC-04) | Still counted as **not passed** | See below. The funnel counts it as passed, because it shows where people stand now. |
| Withdrew, lapsed or missed the viva before a decision | Not counted | The process did not decide about them. |
| Withdrew after a decision | Counted | The decision was made. |
| Applied under `consent.v1` (D12) | Not counted in fairness; still in the funnel | That text does not say groups are compared. |
| Candidate data deleted (`candidate_id` is null) | Not counted in fairness; still in the funnel | The group is unknown. It must not become "not stated". |

**Why the first decision and not the latest (D2).** The monitor asks whether the process treats groups differently. If corrections counted, a group whose members appeal more would look fairly treated while those who stay silent remain declined. First decisions also never change, so nobody can reverse one case and read that person's group from the change.

### Groups

- **Gender:** female, male, other, not stated. Empty and `prefer_not` both mean not stated. The PRD lists "not stated" as a group, so it is compared like the others.
- **Home division:** the 8 divisions, from the 64 districts. Every district in the form is mapped, and rows can be changed but not deleted.
- **University type:** public, private, National University (including affiliated colleges), foreign or other. The typed name is normalised (Unicode NFC, lower case, punctuation and spaces collapsed) and must match exactly. There is no fuzzy matching: "Islamic University" is public and "International Islamic University Chittagong" is private. No match gives **not mapped**, which is shown as a data-quality line and never compared, never the reference and never a cause for a pause.

A mapping edit applies to past applications at once, because groups are looked up when the page is read.

### Ratio and reference group

- Ratio = the group's pass rate ÷ the highest pass rate among groups with **at least 10** candidates in that dimension. A group of 4 with a 100% rate is never the reference.
- With fewer than two groups of 10, or when nobody passed, there is no ratio and no warning.
- The warning is a ratio **strictly below 0.8**, compared in whole numbers so that rounding cannot turn exactly 0.8 into a warning.

### Cohort

- **Dashboard:** every application to the job, from opening until now. No date filter: a job posting is already one intake, and each filter would allow a subtraction attack.
- **Whole tens only:** applications are ordered by the time of their counted decision and only the first 10, 20, 30… are used. With 47 decided, the figures cover the first 40.
- **Pause check after a fairness pause was lifted:** only applications whose first decision of any kind at that stage came **after** the lift. Cases held during the pause are left out even when HR declines them later; otherwise clearing the queue would pause the job again.

### Funnel and times

- **Funnel (live, final standing):** screening → assessment → viva → offer. At each stage: reached, passed, not passed (declined, not selected), left (lapsed, withdrew, offer declined), in progress. Drop-off = (not passed + left) ÷ reached. Passing the offer stage means hired.
- **Time to shortlist (D4):** median days from application to the first assessment advance, which is when the candidate is invited to the viva.
- **Time to offer (D4):** median days from application to the first approved offer, including one withdrawn later.
- Durations are elapsed time between two stored instants, shown in days with one decimal and the number of candidates. The time zone does not affect them. **Dates** on the page use Asia/Dhaka, the app's default (`src/shared/i18n/request.ts:11`).

### Agreement, overrides, review requests

- **Agreement:** samples marked "agree" ÷ samples reviewed, per stage, for the whole job. This is the population the agreement pause uses (`audit-sampling.ts:250`), so it includes declines made by eligibility rules, where no AI score exists.
- **Overrides:** decisions with `is_override`. Reversing a rule-based decline is not one, because DEC-06 speaks of an AI band.
- **Review requests:** counts of open, upheld and overturned.

## What each role sees

| | HR admin | HR recruiter | Panel, system admin, candidate, employee |
|---|---|---|---|
| Funnel, times, agreement, override count, review outcomes | yes | yes | no |
| Active pauses and why | yes | yes | no |
| Fairness table and chart (D3) | yes | no | no |
| Override list with reasons (DEC-06) | yes | no | no |
| Edit mappings, lift a pause | yes | no | no |

Every row is enforced in the service with `requireStaff` (staff role and verified second factor) and `requireRole`, before any query. The page only hides links.

### How a small group stays private

Hiding groups under 10 is not enough. With exact counts, totals minus the visible groups give the hidden one. So for each group of 10 or more the table shows only:

- the pass rate to the **nearest 5%**;
- the size as a **range**: 10–19, 20–49, 50–99, 100 or more;
- the ratio **rounded down to a step of 0.05**, so a value under 0.80 always means a warning.

I checked this by listing every possible count. With whole percents, 44 of the displays for a group of 10–19 fit only one count (30% can only be 3 of 10). With 5% steps, every display fits at least 5. That holds **for one row taken alone**; the whole page can reveal more (see residual risks).

There is no date filter, group cross or all-jobs total, so two views cannot be subtracted. Whole tens stop the before-and-after comparison (F3).

## The fairness check and the pause

Cron `trust.fairness-check`, at minute 5 of every hour:

1. Find the jobs and stages (screening and assessment) with a counted decision in the last 24 hours. A finished job is left alone, so it does not gain a pause that nobody needs.
2. Skip any that already have an active **fairness** pause.
3. Count groups over the cohort and apply `compare()`.
4. After all counting is done, call the existing `pauses.trigger` with `adverse_impact` for each job and stage that meets the D1 rule. The audit log takes a global lock until commit (`audit-writer.ts`), so the slow part comes first. Triggers run in job and stage order, which makes a deadlock between two overlapping checks unlikely. If one happens, Postgres aborts one check and the next hourly run covers it.

**What the pause stores:** `{ dimension, ratio, limit }`, for example `{ "dimension": "gender", "ratio": 0.7, "limit": 0.8 }`, taking the lowest ratio among the gaps that cause the pause. `limit` is the setting `FAIRNESS_RATIO_LIMIT_PCT`: 80 by default, and it can only be raised, because ADR-008 says thresholds are configuration that an employer may tighten. `trigger` copies this into the append-only audit log and `list` returns it to recruiters, so it holds no group name and no counts.

| Situation | What happens |
|---|---|
| The check runs twice, or two workers run it | The unique index allows one active pause per cause; the second `trigger` does nothing and writes no audit entry. |
| An agreement pause is active and fairness also calls for a pause | Both pauses are active, each with its own cause. Declines stay held until HR admin has lifted both. |
| A fairness pause is lifted | Only applications that entered the stage after the lift count towards a new one. The dashboard still shows the whole-job figures, with the lift date and this rule beside them. |
| Agreement falls below 85% while a fairness pause is active | An agreement pause starts too, so lifting the fairness pause does not restart declines. Today `evaluateAudit` looks at pauses of any cause (`pauses.ts:82`): it would return early here, and a fairness lift would also reset the agreement history. This plan filters that query by cause. |
| The check and an audit review start pauses at the same moment | They insert different causes, so neither waits for the other's row. With one index entry for both causes they could deadlock, because the check inserts and then takes the audit lock, and a review does the reverse (`audit-sampling.ts:243-260`). |
| A decline is being written as the pause starts | Its transaction may already have read "not paused", so that decline goes through. The candidate can still ask for a review within 7 days. |
| Only the viva warns | The warning is shown. No pause, because viva decisions are always human. |

**With the real AI configuration, AI scoring is in shadow mode** (`ai.config.ts:80`): a person already decides every AI result, so until shadow mode ends a pause changes only the rule-based eligibility declines.

## What the 0.8 rule can and cannot tell you

The four-fifths rule is a screening heuristic. With small groups it mostly measures luck, and it always compares with the luckiest group, which makes it worse. I ran a throwaway simulation of a job that is **perfectly fair**: every candidate has the same 60% chance; group shares follow the seed; 4 genders, 8 divisions, 3 university types; figures move in tens.

| Decided at the stage | Approved rule: fair job warns at one look | Approved rule: at any point so far | Option B: one look | Option B: at any point so far | Option B: notices a gender passing at 0.6× the rate of others |
|---|---|---|---|---|---|
| 100 | 99% | 100% | 4% | 8% | 25% |
| 160 | 99% | 100% | 6% | 15% | 46% |
| 300 | 97% | 100% | 8% | 30% | 81% |
| 500 | 87% | 100% | 8% | 36% | 98% |
| 1,000 | 51% | 100% | 7% | 44% | 100% |

(1,000–2,000 runs per cell, so read them as about ±3 points. Option B pauses when a group's rate is below 0.8 of **any** other compared group's rate and that gap is at least 3 standard errors.)

Option B checks every pair, not only the highest group, because a small lucky group can hide a large gap. With 9 of 10, 320 of 400 and 232 of 400 passing, the third group is not clearly below the first (2.0 standard errors), but it is far below the second (6.7).

The standard seed shows the same. Its outcomes are random and unrelated to group, yet with 500 candidates and seed 42 **all three jobs would pause** under the approved rule and none under option B.

So a warning means "look here", never "discrimination found", and the absence of one proves nothing. The page says this in one sentence.

## Decisions

**★ = matters most.** **The owner approved B for D1 and the default for every other row.**

| # | Question | Default | If you choose otherwise |
|---|---|---|---|
| **D1 ★** | When does a fairness warning pause automatic declines? | **Decided: B** (right-hand column). **A, not chosen: the PRD's original rule** (TRU-05, DEC-07), any ratio below 0.8 with n ≥ 10, **with these refinements:** the reference group also needs 10 or more; "not mapped" and `consent.v1` applications are left out; figures move in whole tens; after a lift, only later applications count. It fails safe, but in practice automatic declines stop on nearly every job soon after two groups reach 10, and stop again after each lift. | **B, chosen:** the same refinements, and still every warning, but pause only when a gap below 0.8 between two groups is also at least 3 standard errors. Far fewer false pauses, but it misses real gaps in small jobs (table above). It is a few lines in `compare()` plus a change to the PRD text. It changes an approved requirement; the owner chose it explicitly. |
| **D2 ★** | Which decision counts as "pass"? | The first final decision at the stage; later reversals do not change it. | Latest decision: figures match the final result, but appeals can hide a problem, and reversing one case can reveal that person's group. Changes one view column. |
| **D3 ★** | Who sees group pass rates, and how exactly? | HR admin only; rates to 5%, sizes as ranges, updated every 10 decisions. In a small job HR admin can still sometimes work out exact counts (see residual risks). Recruiters see that a pause exists, which dimension and the ratio. | Recruiters too: one role list, but more people who review blind also see group data. Exact figures: easier to read, but F2 and F3 no longer hold. |
| **D4 ★** | Where do the two times start? | At the candidate's application. | The proposal measured "from deadline to shortlist, and from vacancy to offer" (line 118 of the SMC proposal). Screening is rolling, so deadline to shortlist is often negative. Vacancy to offer is a second line on the page (`opens_at` to first offer) if you want it. |
| D5 | How often does the check run? | Hourly. | Daily: up to a day of declines before a pause. After every decision: faster by up to an hour, for more load and code. |
| D6 | What does lifting a pause end? | Only its own cause. If both causes are active, HR admin lifts each with its own reason. | One lift ends both: one step less, but lifting for one cause would silently discard the other. |
| D7 | Is "not stated" compared like other genders? | Yes, as the PRD lists it. | Show it without comparing: fewer false warnings, but a real gap there stays silent. |
| D8 | Where do the mappings come from? | Seeded by the migration: 64 districts and the 74 spellings in `seed/data/bd-universities.json`, plus the four colleges the demo uses. HR checks the types. Everything else is "not mapped" until HR adds it. | A larger list from HR or the UGC goes into the same table. Real National University colleges number far more than four, so expect many unmapped names at first. |
| D9 | Can mapping rows be deleted? | No. Change the type instead; every change is logged. | Deleting needs one more action and a rule for districts. |
| D10 | Does the override list name who decided? | No: candidate code, stage, AI band, decision, reason, date. The person is in the audit log. | Showing the person needs a lookup in `identity`. |
| D11 | Is the viva stage in the fairness table? | Yes, with a warning but no pause. | Leave it out: less to read, but the only fully human stage goes unwatched. |
| **D12 ★** | What are candidates told about the comparison? | **`consent.v2`.** It is `consent.v1` plus one sentence: "My gender, district and university are also used to compare results between groups of candidates, to check that selection is fair." Applications made under `consent.v1` stay out of the fairness figures. | Details below the table. (a) A hint on the form and no new consent: less work, but no record of who was told. (b) `consent.v2`, with `consent.v1` applications included: no gap in the figures, but it uses data in a way those candidates were not told about. |

**About D12.** Today the candidate agrees to this text (`messages/en.json`, `apply.consent.v1`):

> I agree that Niyog AI may process my answers and CV to assess this application. AI scores Level 1 without my name, university, district or gender, and a person reviews borderline results. I can ask for a human review of any automated decision.

It does not mention comparing results by gender, district and university, and the form has no hint beside those fields. APP-02 says gender is "used only for fairness statistics" and gives district and university no such purpose. Gender is optional on the form; district and university are required, and nobody can apply without agreeing. Whether one consent box is enough, or whether this needs its own choice, is a question for the legal review (PRD R8) before any real use. This release has no real candidates, so leaving `consent.v1` out costs nothing now; the seed moves to `consent.v2`.

## Security matrix

Status is exactly PASS, FAIL, NOT VERIFIED or NOT APPLICABLE. PASS means the named test passed on a developer machine on 2026-12-23; nothing is deployed. Test names are defined in the plan.

| Threat/control | Applicability | Risk | Mitigation | Verification | Status | Owner |
|---|---|---|---|---|---|---|
| Wrong role reads fairness, overrides or mappings | Yes | High | `requireStaff` + `requireRole` in each service, before any query | `analytics-authz.test.ts`: every function × every role and no MFA, with a database that throws if touched; no session: `fairness-groups-route.test.ts` | PASS | Repo owner |
| A group's exact count is worked out | Yes | High | No size or rate for small groups; ranges and 5% steps for the rest; HR admin only. Reduced, not removed: totals from the funnel can still reveal it in small jobs | UNIT-FAIR: no row's size and rate together fit fewer than 5 counts (the ratio is not included); small and empty groups look the same | PASS for a row's size and rate. With the ratio, other rows or totals: FAIL, accepted as a residual risk (HR admin only) | Repo owner |
| A reviewer decides one case and reads the group from the change | Yes | High | Whole-tens cohort; first decision only | INT-FAIR: after a full ten, 9 more decisions or one reversal leave the output unchanged | PASS | Repo owner |
| Subtracting two filtered views | Yes | Medium | The only input is one job id | INT-FAIR: an extra parameter has no effect | PASS | Repo owner |
| Protected data in the audit log or pause metric | Yes | High | Metric is dimension, rounded ratio and limit; mapping entries hold a district or row id with from and to | INT-PAUSE-01 (pause metric and entry) and INT-MAP (mapping entry) check the exact keys | PASS | Repo owner |
| Candidates' group data is compared without telling them | Yes | High | `consent.v2` (D12); the view leaves out `consent.v1` | INT-FAIR: a `consent.v1` application is not counted. Legal fit is for the R8 review | PASS for the technical part. Legal fit: NOT VERIFIED | Repo owner |
| Protected data in an AI prompt | Yes | High | `trust` does not import the AI gateway; no other module reads the two views with group data | `guarantees.test.ts` scans the source | PASS | Repo owner |
| Protected data in logs | Yes | Medium | New code logs only a failing scheduled check, with query values stripped (`safeError`) | `logger.test.ts` (query values stripped), `groups.int.test.ts` (no typed name in the log line), `jobs.int.test.ts` (a failing cron is logged) | PASS | Repo owner |
| SQL injection by job id or university name | Yes | High | Bound parameters only; UUID and Zod checks first | Semgrep `niyog-string-built-sql`; a name containing quotes is stored as text | PASS | Repo owner |
| Stored XSS from a typed university or a reason | Yes | Medium | React escaping; no raw HTML | Component test with an `<img onerror>` name | PASS | Repo owner |
| CSRF or replay on the mapping POST | Yes | Medium | `src/proxy.ts` refuses a foreign `Origin`; `Idempotency-Key` and rate limit from `vivaRoute` | `fairness-groups-route.test.ts` (roles), `groups.int.test.ts` (replay) | PASS for replay and roles. A foreign `Origin` and the rate limit on this route: NOT VERIFIED (the shared proxy `Origin` rule is tested in `security-headers.spec.ts`) | Repo owner |
| An admin edits a mapping to hide a warning or probe one university | Yes | Medium | Every edit is in the audit chain with the actor; 5% steps blur the effect | INT-MAP: one audit entry per change | PASS for the audit entry. Probing by editing a mapping: FAIL, accepted as a residual risk (HR admin only) | Repo owner |
| App role deletes mappings | Yes | Low | `REVOKE DELETE` in the migration | INT-MAP: a delete as `niyog_app` fails | PASS | Repo owner |
| Slow query exhausts the database | Yes | Medium | Pages read one job. The hourly check reads the decisions of **all** jobs to find recent ones. The existing 5 s statement timeout (`client.ts`) limits both, but a check that times out starts no pause | INT-ANL-PERF at 5,000 applications, including the check: a manual measurement, not a test in the repo | PASS for the median of 5 calls (one call took 1.7 s, cause not found). p95 under load: NOT VERIFIED | Repo owner |
| File upload, SSRF, external calls | No | – | The feature has none | – | NOT APPLICABLE | – |

## Performance

Indexes, all existing except the one below: `applications(job_posting_id, status)`, `decisions(application_id)`, `audit_samples(job_posting_id, stage, reviewed_at)`, `review_requests(application_id, stage)`. A job with 5,000 applications has at most about 15,000 decision rows. Measured at 5,000 applications: the fairness figures and the hourly check stayed under 0.3 s. The hiring times took about 2 s once the offers table held 10,000 rows, so migration `0032_offers_application_idx` adds an index; with it they take about 40 ms.

## Interface

- `/staff/dashboard?jobId=…` is a new tab: job picker, active pauses and why, funnel, times, agreement and reviews, fairness.
- `/staff/dashboard/overrides`: filters for job, stage and decision; paged like the review queue.
- `/staff/dashboard/groups`: two short forms (district → division, university → type), both tables, and the names not mapped.
- **`FairnessChart`:** one horizontal bar per group showing the ratio, a line at the limit (0.8), and the rate in text. The bars are hidden from screen readers because the table below, always visible, holds the same facts. A warning has an icon and a word, never colour alone.
- **360 px:** the bar label sits above its bar; tables scroll inside `DataTable`; the page itself does not scroll sideways.
- Every string is in `messages/bn.json` and `messages/en.json`; numbers use the active locale. HR has not reviewed the wording.

## Where the code and the PRD disagree today

1. TRU-05 and the fairness half of DEC-07 do not exist: nothing calls `trigger` with `adverse_impact`. Known since Plan 2 (D4). `pauses.ts:57` and `docs/01-prd.md:321` still say "Plan 5".
2. DEC-06's override list does not exist. `is_override` is written and never read by a screen.
3. The seed sets `viva_invited` (`seed/viva.ts:125`, `171`) and `selected` (`seed/offers.ts:107`) with no decision row, so statuses and decisions disagree and "numbers match on seed data" cannot hold. The plan fixes the seed.
4. The seed reset deletes decisions and applications (`seed/index.ts:109`, `114`) but not `audit_samples` or `review_requests`, which reference them. From the foreign keys, `pnpm seed` should fail once either table has a row. Read, not run. The plan fixes it.
5. APP-02 names a fairness purpose only for gender, and the consent text names none (D12).
6. IAM-03 says aggregated statistics are kept after candidate data is deleted. No candidate purge job exists yet.

## Residual risks

- **Noise (D1).** Under option A most pauses would be false alarms. Under the chosen B some still are, and real gaps in small jobs are missed (table above), so a job without a pause is not shown to be fair.
- **Working backwards from the ratio.** A row's rate and ratio together can fit only one count: 10% against 75% with ratio 0.10 is 1 of 10. HR admin only, and F3 still holds.
- **Working backwards from totals.** The funnel is exact, so HR admin can usually tell how many applications the fairness table covers. With 20 covered and two genders both showing 10–19, each must be exactly 10, a rate of 30% is exactly 3 people, and the "too few" groups are empty. This fades as jobs grow. Closing it would mean rounding the funnel too, which ANL-01 needs exact.
- **Unfairness towards `consent.v1` applicants is not seen** by the monitor, because they are left out (D12). This risk goes away if D12 (b) is chosen. Agreement sampling still covers them.
- **Changes not caused by decisions.** Editing a mapping regroups past applications at once, so HR admin could edit one university and compare before and after. Each edit is in the audit log.
- **All-or-nothing rates.** If a group of 10 or more has a 0% or 100% rate, everyone's outcome in it is known. Hiding that would hide the worst unfairness, so it stays visible, to HR admin only.
- **A reviewer who decides nearly all of one batch of ten** learns roughly how those ten changed the groups.
- **The list of unmapped names** shows HR admin what candidates typed, across all jobs and with no counts. A rare name appearing just after an application arrives is a hint. Without the list, HR could not map anything.
- **Groups follow the current profile.** A candidate who applies again overwrites their gender, district and university (`apply.ts:74`), which changes older jobs' figures too.
- **Future purge.** When IAM-03's purge is built, deleting candidates will shift the batches and lose their statistics. That job must first store the final fairness figures of a closed job. Until then nothing is deleted and request-time queries are correct.
- **View dependency.** Postgres refuses to drop or retype a column a view uses. A later migration that does so must drop and recreate the view.
- **Cases where AI scoring failed** have no system decision row, so they enter the stage only when a person decides.

## Evidence

Nothing here is implemented, tested or deployed. Code claims were read at `5e11821`. The simulation, the seed calculation and the rounding check were scripts I ran and did not commit; the seed calculation ran the real candidate generator with stand-in jobs, so it covers screening only.

**Could not determine:** real query times and plans (no database was used); real group sizes and pass rates; whether HR agrees with the university types; whether the legal review (PRD R8) will accept the four-fifths rule in Bangladesh. **NOT VERIFIED by this plan even after the build:** the Bangla wording, and a screen-reader pass by a person.
