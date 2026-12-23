# Plan 7 — Analytics and Fairness Monitor: Implementation Plan

**Status (2026-12-23):** APPROVED by the owner (D1 = B, defaults for D2–D12). PR 1 (A1–A5) is merged (PR #24). PR 2 (B1–B7) is built and its tests pass on a developer machine. Nothing is deployed. Written from the design doc and a read of `main` at `5e11821`; no command or SQL here has been run. This plan builds the approved decisions in the design doc.

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development (recommended) or superpowers:executing-plans. Steps use checkbox syntax. Read `node_modules/next/dist/docs/` before any page or route code (see `AGENTS.md`).

**Goal:** One staff dashboard per job (funnel, times, agreement, overrides, reviews, pauses, fairness), and a fairness warning that pauses automatic declines. Tests try to break F1–F6.

**Architecture:** SQL views owned by `trust`, read at request time. One hourly cron. Existing `pauses.trigger`. Server-rendered pages with HTML bars. **No new dependency, no read-model table, no GET API.**

**Spec:** `docs/superpowers/specs/2026-12-23-plan-7-analytics-fairness-design.md` (definitions and reasons live there and are not repeated here); `docs/01-prd.md` ANL-01..03, TRU-02, TRU-03, TRU-05, DEC-06, DEC-07; ADR-008.

## Two PRs

| PR | Tasks | Migration | Delivers |
|---|---|---|---|
| 1. Fairness core and pause | A1 → A2 → A3 → A4 → A5 | `0031_fairness_analytics` | TRU-03 (calculation), TRU-05, DEC-07 trigger, `consent.v2` (D12) |
| 2. Dashboard | B1, then B2–B4 in parallel, then B5 and B6 in parallel, then B7 | none | ANL-01..03, DEC-06, DEC-07 (display), TRU-03 (screen, mapping editor) |

PR 2 starts from merged PR 1. A2 needs nothing from A1, so those two can also run in parallel. B1 goes first because B2's test compares numbers on seed data. B2–B4 touch different files, except `src/container.ts` and `src/modules/trust/index.ts`: keep both lines when merging. Only B5 and B6 touch `messages/*.json`; use separate key groups (`staff.dashboard`, `staff.overrides`, `staff.groups`).

## Global constraints

- Module rules: `domain/` imports only `shared/kernel`; modules import each other only through `index.ts`; `pipeline` never imports `trust`. `trust` reads other schemas **only through the four views**. `pnpm depcruise` stays clean.
- Every service function starts with `requireStaff`, then `requireRole`, before any query.
- Nothing outside `src/modules/trust` reads `trust.application_groups` or `trust.unmapped_universities`. No group name, count or rate in the audit log, a pause metric or a log line.
- Semgrep: only the tagged `sql` template with bound values; no `sql.raw`; no `dangerouslySetInnerHTML`; no `process.env` outside `src/shared/config`.
- Every UI string in both `messages/bn.json` and `messages/en.json`. Bangla is not HR-reviewed; say so in the PR.
- Conventional Commits by the configured git user, **with no AI attribution**.
- Before each push: `pnpm format:check && pnpm lint && pnpm typecheck && pnpm depcruise && pnpm test && pnpm test:int`. Integration tests need Docker.

## Review focus (likeliest mistakes first)

1. **A reviewer can read a group from a change:** using the latest decision instead of the first, or skipping the whole-tens cut (A3).
2. **A lift that pauses again on the same people:** filtering on the time of the final decision instead of the first decision of any kind (A3).
3. **Exact values leaking:** a raw count or unrounded rate in the object passed to the page, even if the page does not print it (A2, A3).
4. **0.8 in floating point:** 12/25 ÷ 15/25 is 0.7999…, which must not warn (A2).
5. **A purged candidate counted as "not stated"** (A1).
6. **Group names in the pause metric** (A3).
7. **One cause hiding the other:** a fairness lift that resets agreement history, or a fairness pause that stops an agreement pause from starting (A3).
8. **Seeds that insert decisions without matching statuses, or the reverse** (B1).

---

## PR 1: Fairness core and pause

### Task A1: Migration 0031, mapping tables and views (TRU-03, F1)

**Files:** create `drizzle/0031_fairness_analytics.sql`; modify `drizzle/meta/_journal.json`, `src/modules/trust/infrastructure/schema.ts`, `src/shared/db/upgrade.int.test.ts`, `seed/candidates.ts` (export `NU_COLLEGES`, line 46); create `src/modules/trust/fairness-schema.int.test.ts`.

- [ ] **Tests first** (`fairness-schema.int.test.ts`, connected as `niyog_app`):
  - 64 districts, exactly the names in `DISTRICTS`, over 8 divisions with 6 Barishal, 11 Chattogram, 13 Dhaka, 10 Khulna, 4 Mymensingh, 8 Rajshahi, 8 Rangpur and 4 Sylhet.
  - Every spelling in `seed/data/bd-universities.json` and the four `NU_COLLEGES` in `seed/candidates.ts` map to a type.
  - `university_key`: case, extra spaces, `Govt.` against `Govt`, `-` against a space, and the two Unicode forms of `য়` give the same key. "Islamic University" and "International Islamic University Chittagong" keep different types.
  - `stage_outcomes`: borderline then human decline → `first_outcome = 'decline'`, `entered_at` = the borderline time. Decline then overturned → still `decline`. Only borderline → null.
  - `application_groups`: null and `prefer_not` → `not_stated`; an unknown university → `unmapped`; an application with a null `candidate_id`, or one under `consent.v1`, has **no row**.
  - `unmapped_universities`: two spellings of one unknown name give one row; a mapped name, a name made only of punctuation and a name used only under `consent.v1` give none.
  - `decline_pauses`: one active pause per cause is allowed for a job and stage; a second one of the same cause is refused.
  - `niyog_app` can select all four views, cannot delete from either mapping table and cannot insert a district.
- [ ] Write the whole migration **by hand**, as `0024_onboarding.sql` was. **Do not run `pnpm db:generate`:** the snapshots in `drizzle/meta` stop at 0021, so it would emit 0022–0030 again and edit the journal. Add the journal entry by hand too, in the shape of entry 30, with no snapshot file: `idx` 31, tag `0031_fairness_analytics`, `when` **1798524402056** (must be greater than 1798438002056 or Drizzle skips it). If another migration has merged first, renumber and use a later `when`.

```sql
CREATE FUNCTION trust.university_key(name text) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT btrim(regexp_replace(lower(normalize(name, NFC)), '[\s.,''"()&-]+', ' ', 'g'))
$$;--> statement-breakpoint
CREATE TABLE trust.district_divisions (
  district text PRIMARY KEY,
  division text NOT NULL CONSTRAINT district_divisions_division CHECK (division IN
    ('Barishal','Chattogram','Dhaka','Khulna','Mymensingh','Rajshahi','Rangpur','Sylhet'))
);--> statement-breakpoint
CREATE TABLE trust.university_types (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  name_key text GENERATED ALWAYS AS (trust.university_key(name)) STORED UNIQUE,
  type text NOT NULL CONSTRAINT university_types_type CHECK (type IN
    ('public','private','national','foreign_other'))
);--> statement-breakpoint
CREATE VIEW trust.stage_outcomes AS
SELECT d.application_id, a.job_posting_id, d.stage,
  min(d.decided_at) AS entered_at,
  (array_agg(d.outcome ORDER BY d.decided_at, d.id) FILTER (WHERE d.outcome <> 'borderline'))[1] AS first_outcome,
  min(d.decided_at) FILTER (WHERE d.outcome <> 'borderline') AS outcome_at
FROM pipeline.decisions d
JOIN pipeline.applications a ON a.id = d.application_id
GROUP BY d.application_id, a.job_posting_id, d.stage;--> statement-breakpoint
CREATE VIEW trust.application_progress AS
SELECT a.id AS application_id, a.job_posting_id, a.status, a.submitted_at,
  min(d.decided_at) FILTER (WHERE d.stage = 'screening' AND d.outcome = 'advance') AS screening_passed_at,
  min(d.decided_at) FILTER (WHERE d.stage = 'assessment' AND d.outcome = 'advance') AS assessment_passed_at,
  min(d.decided_at) FILTER (WHERE d.stage = 'viva' AND d.outcome = 'selected') AS viva_passed_at,
  (SELECT min(o.approved_at) FROM onboarding.offers o WHERE o.application_id = a.id) AS offered_at
FROM pipeline.applications a
LEFT JOIN pipeline.decisions d ON d.application_id = a.id
GROUP BY a.id, a.job_posting_id;--> statement-breakpoint
CREATE VIEW trust.application_groups AS
SELECT a.id AS application_id,
  CASE WHEN c.gender IN ('female','male','other') THEN c.gender ELSE 'not_stated' END AS gender,
  coalesce(dd.division, 'unmapped') AS division,
  coalesce(ut.type, 'unmapped') AS university_type
FROM pipeline.applications a
JOIN pipeline.candidates c ON c.id = a.candidate_id
LEFT JOIN trust.district_divisions dd ON dd.district = c.district
LEFT JOIN trust.university_types ut ON ut.name_key = trust.university_key(c.university)
-- consent.v1 does not tell the candidate about this comparison (D12).
WHERE a.consent_version <> 'consent.v1';--> statement-breakpoint
CREATE VIEW trust.unmapped_universities AS
SELECT trust.university_key(c.university) AS name_key, min(btrim(c.university)) AS name
FROM pipeline.applications a
JOIN pipeline.candidates c ON c.id = a.candidate_id
LEFT JOIN trust.university_types ut ON ut.name_key = trust.university_key(c.university)
WHERE ut.id IS NULL AND trust.university_key(c.university) <> '' AND a.consent_version <> 'consent.v1'
GROUP BY 1;--> statement-breakpoint
-- One active pause per cause, so that one cause cannot hide the other.
DROP INDEX trust.decline_pauses_active_uq;--> statement-breakpoint
CREATE UNIQUE INDEX decline_pauses_active_uq ON trust.decline_pauses (job_posting_id, stage, reason)
  WHERE lifted_at IS NULL;--> statement-breakpoint
REVOKE DELETE ON trust.district_divisions, trust.university_types FROM niyog_app;--> statement-breakpoint
REVOKE INSERT ON trust.district_divisions FROM niyog_app;
```

  Put the seed `INSERT`s before the `REVOKE`s. Districts by division:
  - **Barishal:** Barguna, Barishal, Bhola, Jhalokati, Patuakhali, Pirojpur
  - **Chattogram:** Bandarban, Brahmanbaria, Chandpur, Chattogram, Cox's Bazar, Cumilla, Feni, Khagrachhari, Lakshmipur, Noakhali, Rangamati
  - **Dhaka:** Dhaka, Faridpur, Gazipur, Gopalganj, Kishoreganj, Madaripur, Manikganj, Munshiganj, Narayanganj, Narsingdi, Rajbari, Shariatpur, Tangail
  - **Khulna:** Bagerhat, Chuadanga, Jashore, Jhenaidah, Khulna, Kushtia, Magura, Meherpur, Narail, Satkhira
  - **Mymensingh:** Jamalpur, Mymensingh, Netrokona, Sherpur
  - **Rajshahi:** Bogura, Chapai Nawabganj, Joypurhat, Naogaon, Natore, Pabna, Rajshahi, Sirajganj
  - **Rangpur:** Dinajpur, Gaibandha, Kurigram, Lalmonirhat, Nilphamari, Panchagarh, Rangpur, Thakurgaon
  - **Sylhet:** Habiganj, Moulvibazar, Sunamganj, Sylhet

  Universities: insert every spelling in `bd-universities.json`, Bangla and short forms included, plus the four colleges.
  - **private:** North South (NSU), BRAC (and ব্র্যাক), East West, Independent University Bangladesh, American International (AIUB), United International, Daffodil International, University of Asia Pacific, Ahsanullah (AUST), Southeast, Stamford, Liberal Arts (ULAB), Green, Northern, Primeasia, State University of Bangladesh, University of Development Alternative, World University, Gono Bishwabidyalay, International Islamic University Chittagong, Manarat
  - **national:** National University, জাতীয় বিশ্ববিদ্যালয়, Govt. Azizul Haque College, Govt. Titumir College, Rajshahi Govt. City College, Govt. Brojomohun College
  - **public:** every other name in the file

  These types come from general knowledge. **Mark them NOT VERIFIED until HR checks them against the UGC list.**
- [ ] Drizzle schema, matching the SQL by hand: both tables, the views as `trust.view(name, {...}).existing()`, and `reason` added to `decline_pauses_active_uq` (`schema.ts:23`).
- [ ] `upgrade.int.test.ts` expects 31 applied migrations at lines 185 and 203: make it 32, and check the other cases in that file.
- [ ] **Accept when** the schema and upgrade tests pass. Commit `feat(trust): fairness mappings and analytics views`.

### Task A2: The comparison, pure (TRU-03, F2)

**Files:** create `src/modules/trust/domain/fairness.ts`, `src/modules/trust/domain/fairness.test.ts`.

```ts
export const MIN_GROUP = 10;
export const COHORT_STEP = 10;
export const DIMENSIONS = {
  gender: ['female', 'male', 'other', 'not_stated'],
  division: ['Barishal', 'Chattogram', 'Dhaka', 'Khulna', 'Mymensingh', 'Rajshahi', 'Rangpur', 'Sylhet'],
  university_type: ['public', 'private', 'national', 'foreign_other'],
} as const;
export type Dimension = keyof typeof DIMENSIONS;
/** Exact counts. Never leaves the trust module. */
export type GroupCount = { dimension: Dimension; group: string; n: number; passed: number };
/** What a page may see: no exact count, no exact rate. */
export type GroupLine = {
  group: string;
  state: 'highest' | 'ok' | 'warning' | 'too_few' | 'no_ratio' | 'not_compared';
  size: '10-19' | '20-49' | '50-99' | '100+' | null;
  ratePct: number | null; // a multiple of 5
  ratio: number | null; // a multiple of 0.05, rounded down
};
export type Comparison = {
  lines: Record<Dimension, GroupLine[]>;
  limit: number; // 0.8 by default
  breach: { dimension: Dimension; ratio: number } | null;
};
/** limitPct: a multiple of 5, from FAIRNESS_RATIO_LIMIT_PCT. */
export function compare(counts: GroupCount[], limitPct: number): Comparison;
```

- [ ] **Tests first (UNIT-FAIR):**
  - 7/10 against 9/10 warns. 8/10 against 10/10 and 12/25 against 15/25 are exactly 0.8 and do **not** warn. 79/100 against 100/100 warns and shows 0.75.
  - A group of 9 with a 100% rate is never the reference and shows only `too_few`. A group with nobody gives the same line as a group of 9.
  - One group of 10 or more, or nobody passed → `no_ratio`, no breach.
  - Every group of the dimension is always listed, in the fixed order. `unmapped` adds a last line: `not_compared` with a size range from 10 up, otherwise `too_few`; it is never the reference and never a breach.
  - With `limitPct` 90, 12/25 against 15/25 warns. The cases above use 80.
  - Tied top rates are both `highest`. `breach` follows the pair rule below, over all dimensions.
  - For every `n` from 10 to 99 and every `passed`: no displayed pair (`size`, `ratePct`) fits fewer than 5 real counts.
- [ ] Implement. Compare in whole numbers: warn when `100 * p * bestN < limitPct * bestP * n`. Shown ratio: `Math.floor((20 * p * bestN) / (n * bestP)) / 20`.
- [ ] **`breach` (D1 = B)** is stricter than the warning lines. Look at **every pair** of compared groups in a dimension. A pair counts when the lower rate is below the limit against the higher one, by the same whole-number test, **and** `(high - low) / sqrt(q * (1 - q) * (1/nLow + 1/nHigh)) >= 3`, where `q` is the pooled rate. `breach` is the lowest ratio **among the pairs that count**, rounded down like the shown ratio. Update the text of TRU-05 and DEC-07 in the PRD in the same commit. Tests:
  - 7/10 against 9/10 warns without a breach. 60/200 against 120/200 is a breach of 0.5.
  - **A noisy group with the lowest ratio:** 90/100, 6/10 and 68/100. The 6/10 group has the lowest ratio (0.67) at only 2.7 standard errors, so the breach is 0.75, from 68/100.
  - **A noisy reference:** 9/10, 320/400 and 232/400. The third group is a breach of 0.70 against the second, although it is only 2.0 standard errors below the first.
- [ ] Commit `feat(trust): adverse-impact comparison`.

### Task A3: Counting, hourly check, pause (TRU-05, DEC-07, F1, F3–F5)

**Files:** create `src/modules/trust/application/fairness.ts`, `src/modules/trust/fairness.int.test.ts`, `src/modules/trust/guarantees.test.ts`; modify `application/pauses.ts`, `index.ts`, `src/container.ts`, `src/shared/config/config.ts` and its test, `.env.example`, `docs/03-architecture.md`, `src/modules/pipeline/audit-sampling.int.test.ts`.

```ts
export type FairnessStage = 'screening' | 'assessment' | 'viva';
export function createFairness(deps: {
  db: Db;
  pauses: Pauses;
  jobs: Pick<Jobs, 'getJobTitles'>;
  limitPct: number;
}): {
  /** hr_admin only. Whole job, one entry per stage. */
  forJob(user: SessionUser, jobPostingId: string): Promise<Result<Record<FairnessStage, Comparison>>>;
  /** One cron tick. Returns how many pauses it asked for. */
  check(tx: Tx, now: Date): Promise<number>;
  register(runtime: Pick<JobsRuntime, 'registerCron'>): void; // 'trust.fairness-check', '5 * * * *', 'Asia/Dhaka'
};
```

Both go through one private function, `groupCounts(tx, jobId, stage, since: Date | null)`:

```sql
WITH cohort AS (
  SELECT s.first_outcome, g.gender, g.division, g.university_type,
    row_number() OVER (ORDER BY s.outcome_at, s.application_id) AS rn, count(*) OVER () AS total
  FROM trust.stage_outcomes s JOIN trust.application_groups g USING (application_id)
  WHERE s.job_posting_id = $job AND s.stage = $stage AND s.first_outcome IS NOT NULL
    AND ($since::timestamptz IS NULL OR s.entered_at > $since)
)
SELECT v.dimension, v.grp AS "group", count(*)::int AS n,
  count(*) FILTER (WHERE first_outcome IN ('advance','selected'))::int AS passed
FROM cohort CROSS JOIN LATERAL
  (VALUES ('gender', gender), ('division', division), ('university_type', university_type)) v(dimension, grp)
WHERE rn <= total - total % 10
GROUP BY 1, 2
```

- [ ] **Tests first (INT-FAIR, INT-PAUSE-01).** Build applications, candidates and decisions with a small factory; the seed is too random for this.
  - **Definition:** one case per row of the "Pass, and who is counted" table in the design.
  - **F3.** Build 40 counted applications: 9 women, 10 of gender "other" with 5 passed, 21 men. The output must stay identical after (a) 9 more decisions, all women, which would show the group of 9 if the whole-tens cut were missing; and (b) overturning one decline in the group of exactly 10, which would show 60% instead of 50% if the latest decision were used. After one more decision (50 in all) the output **must differ** and show the women.
  - The output contains no key holding an exact count, and an extra argument changes nothing.
  - A malformed or unknown job id gives `not_found`. A known job with no applications gives `ok`, with every group `too_few`.
  - **Pause:** a breach at screening pauses screening only, writes one audit entry and leaves the chain intact. The metric has exactly the keys `dimension`, `ratio`, `limit`. The next would-be decline is held as `decline_paused` and an advance still advances.
  - A viva breach never pauses. A job and stage with no counted decision in the last 24 hours is skipped.
  - Running `check` twice, and twice at once, gives one active pause and one audit entry.
  - **Lift**, with a clock the test moves forward at each step (`fixedClock` never moves, so nothing would ever be "after" a lift). Use 10 of 10 men and 1 of 10 women passing wherever a breach is needed; it breaches under the 3-standard-error rule too.
    1. A breach pauses the job. Twenty more applications, 10 men and 10 women, are then held as `borderline`.
    2. HR admin lifts the pause. The next check does nothing.
    3. HR decides the 20 held cases: 10 of 10 men pass, 1 of 10 women. The next check **still does nothing**. Filtering on the final decision's time would pause here.
    4. Twenty new applications arrive with the same split. The next check pauses again.
  - **Separate causes**, with the same moving clock, reviewing samples through `auditSampling.review`:
    1. With a fairness pause active, reviews reach 16 of 20 agreeing: an agreement pause starts too. After the fairness pause is lifted, `isActive` is still true and a would-be decline is still held.
    2. With an agreement pause active, a fairness breach starts a fairness pause too.
    3. Ten disagreeing reviews, then a fairness pause that starts and is lifted, then ten more disagreeing reviews: an agreement pause starts, because all 20 count.
- [ ] Fix the lift test in `audit-sampling.int.test.ts` (from line 210), which passes today without testing anything: `eq(auditSamples.reviewedAt, null)` never matches, so `if (fresh)` skips the last review, and the clock never moves. Use `isNull`, assert that the row exists instead of the `if`, move the clock forward before the lift, and to the **next Dhaka day** before adding the new decision, then draw that day. On the same day the 5% draw can pick only decisions already sampled.
- [ ] `pauses.ts`: move the "latest pause" query out of `evaluateAudit` into `latest(tx, jobPostingId, stage, reason)` and **filter it by cause**; both causes use it (no row: count everything; `liftedAt` null: already paused; a date: count only what came after). `isActive`, `gateBand`, `lift` and `list` stay as they are: any active cause holds declines. Change the "Plan 5" comment at line 57 to say the hourly fairness check calls `trigger`, and "one active pause per job and stage" at `docs/03-architecture.md:254` to include the cause.
- [ ] `check`: list jobs and stages (`screening`, `assessment`) whose `outcome_at` is within 24 hours of `now`, **ordered by job and stage** so that two checks insert in the same order; skip those with an active fairness pause; count and compare all of them; **then** call `pauses.trigger` for each breach.
- [ ] `forJob`: check the id and that `jobs.getJobTitles([id])` knows it before counting, as B2 does. In `container.ts`, create it after `jobs` and `pauses`.
- [ ] `FAIRNESS_RATIO_LIMIT_PCT` in `src/shared/config/config.ts`, whole number, multiple of 5, 80 to 95, default 80; add it to `.env.example`. A test: 75 and 82 are refused.
- [ ] `guarantees.test.ts`, same style as `src/modules/onboarding/guarantees.test.ts`: no file under `src/modules/trust` imports `@/shared/ai`, and neither `application_groups` nor `unmapped_universities` appears in `src` outside `src/modules/trust`.
- [ ] Commit `feat(trust): fairness check pauses automatic declines`.

### Task A4: Say why a job is paused (DEC-07)

**Files:** create `src/app/[locale]/(staff)/staff/_pause-why.ts`; modify `staff/jobs/[id]/pauses/page.tsx`, `messages/{bn,en}.json`.

- [ ] **Test first:** a unit test for `pauseWhy(t, pause)`: `adverse_impact` gives the dimension, ratio and limit; `audit_agreement` gives agreeing of samples and the 85% limit; an unexpected metric falls back to the cause label and does not throw.
- [ ] Use it in the cause column of the pause history. When both causes are active for one stage, say above the table that declines stay held until both are lifted. Remove the unused message `staff.pauses.saved` ("Automatic declines resume"), which would no longer always be true.
- [ ] Commit `feat(staff): pause history says why`.

### Task A5: Tell candidates (D12)

This ships in the same PR as the check, so that no comparison runs before the text exists. The owner chose `consent.v2`.

**Files:** modify `src/modules/pipeline/application/form.ts`, `src/app/[locale]/(candidate)/apply/[slug]/ApplyForm.tsx`, `messages/{bn,en}.json`, `seed/index.ts`, `tests/helpers/cv.ts`, `src/modules/pipeline/pipeline.int.test.ts`, `docs/01-prd.md`.

- [ ] **Test first:** an application stores `consent.v2` (`pipeline.int.test.ts:131` and `tests/helpers/cv.ts:59` change to it). `consent.v1` is still accepted, because a form opened before the release sends it; it is stored as `consent.v1` and stays out of the figures.
- [ ] Add `'consent.v2'` to `CONSENT_VERSIONS` and `apply.consent.v2` to both message files: the v1 text plus the sentence in D12. **Keep the v1 text**, as the record of what earlier candidates agreed to. `ApplyForm.tsx:13` and `:213` use v2. The e2e label match (`tests/e2e/apply.spec.ts:53`) still fits, because the first sentence does not change.
- [ ] `seed/index.ts:215` and `:227` use `consent.v2`. A database seeded before this shows no fairness figures until it is seeded again.
- [ ] PRD APP-02: say that district and university are also used for fairness statistics.
- [ ] Commit `feat(pipeline): consent.v2 covers the fairness comparison`.
- [ ] **PR 1 done when** the full pre-push list passes, an independent reviewer has read `git diff origin/main` against the review focus, and the PR text states the D1 = B rule and what it means in practice.

---

## PR 2: Dashboard

### Task B1: Make the seed consistent (needed for ANL-01, ANL-02)

**Files:** modify `seed/index.ts`, `seed/viva.ts`, `seed/offers.ts`, `seed/seed.int.test.ts`; create `seed/oversight.ts`.

- [ ] **Tests first:** after `runSeed` with 60 candidates, every application at or past `viva_invited` has an assessment `advance`, and every one at or past `selected` has a viva `selected`. At least one reviewed "agree" sample, one "disagree", one override, and one open, one upheld and one overturned review request exist. **Running the seed twice succeeds** (today the reset leaves `audit_samples` and `review_requests`, which reference what it deletes).
- [ ] Reset: delete `audit_samples`, then `review_requests`, before `decisions`; also delete `trust.decline_pauses` of the seed jobs.
- [ ] Where the seed sets `viva_invited` directly (`viva.ts:125` and `:171`), insert the assessment `advance` decision. Where it sets `selected` (`offers.ts:107`), insert the viva `selected` decision with `actor_type = 'human'`; the table's check requires that. `viva.ts:225` sets `lapsed` for a missed assessment; that needs no decision row.
- [ ] `seed/oversight.ts` adds the samples, override and requests. Skip quietly when there are too few candidates, as `offers.ts` does: CI seeds only 50.
- [ ] Commit `fix(seed): decisions match statuses, reset clears samples and requests`.

### Task B2: Funnel and times (ANL-01, F6)

**Files:** create `src/modules/trust/domain/funnel.ts` and its test, `src/modules/trust/application/analytics.ts`, `src/modules/trust/analytics.int.test.ts`; modify `src/modules/trust/index.ts`, `src/container.ts`.

```ts
export type FunnelStage = 'screening' | 'assessment' | 'viva' | 'offer';
export type FunnelRow = {
  stage: FunnelStage;
  reached: number; passed: number; notPassed: number; left: number; inProgress: number;
};
export type Duration = { medianDays: number | null; n: number };
createAnalytics({ db, jobs }): {
  jobsWithApplications(user): Promise<Result<{ id: string; titleBn: string; titleEn: string }[]>>;
  forJob(user, jobId): Promise<Result<{ funnel: FunnelRow[]; toShortlist: Duration; toOffer: Duration }>>;
}; // hr_recruiter and hr_admin
```

- [ ] **Tests first:**
  - Unit: an application stands at the first stage it has not passed. `declined` and `not_selected` → not passed; `lapsed`, `withdrawn`, `offer_declined` → left; `hired` → passed the offer; anything else → in progress. For a mixed list, every row adds up, and the reached count equals the passed count of the row before.
  - INT-ANL-01: on seed data (60 candidates), each number equals a **reference query written separately** over `pipeline` and `onboarding` tables, without the views.
  - A declined and then overturned application counts as passed. An application with a null `candidate_id` is still counted. An offer withdrawn and approved again uses the first approval.
  - A malformed or unknown job id gives `not_found`.
- [ ] Implement with one grouped query and one query using `percentile_cont(0.5)` over the elapsed time. Titles come from `jobs.getJobTitles`.
- [ ] INT-ANL-PERF: with 500 and then 5,000 applications in one job, time `analytics.forJob`, `fairness.forJob` and `fairness.check` (it scans the decisions of all jobs, and a 5 s statement timeout would silently stop TRU-05) and record the numbers and `EXPLAIN (ANALYZE, BUFFERS)` in the PR. Over 500 ms at 5,000: add an index in a new migration (0032). Do not assert a tight time in CI.
- [ ] Commit `feat(trust): job funnel and hiring times`.

### Task B3: Oversight figures and override list (ANL-02, DEC-06)

**Files:** create `src/modules/pipeline/application/oversight.ts`, `src/modules/pipeline/oversight.int.test.ts`; modify `staff-queue.ts` (export `encode` and `decode`), `src/modules/pipeline/index.ts`, `src/container.ts`.

```ts
createOversight({ db, jobs }): {
  /** hr_recruiter and hr_admin */
  stats(user, jobId): Promise<Result<{
    agreement: { stage: 'screening' | 'assessment'; drawn: number; reviewed: number; agreed: number }[];
    overrides: number;
    reviews: { open: number; upheld: number; overturned: number };
  }>>;
  /** hr_admin only. Newest first, 25 a page, maximum 100. */
  overrides(user, f: { jobId?: string; stage?: 'screening' | 'assessment'; outcome?: 'advance' | 'decline'; cursor?: string; limit?: number }):
    Promise<Result<{ data: OverrideItem[]; nextCursor: string | null }>>;
};
type OverrideItem = {
  id: string; candidateCode: string; jobTitleBn: string; jobTitleEn: string;
  stage: 'screening' | 'assessment'; aiBand: 'advance' | 'decline'; outcome: 'advance' | 'decline';
  reason: string; decidedAt: Date;
};
```

- [ ] **Tests first (INT-ANL-02):** the figures equal hand-counted fixtures; a sample not yet reviewed is in `drawn` only; deciding a borderline case is not in the list; each filter and a combination of all three; paging returns every row once when two share a time; the item has exactly the keys above; a recruiter gets `forbidden` on `overrides`.
- [ ] Commit `feat(pipeline): oversight figures and override list`.

### Task B4: Mapping editor, server side (TRU-03, TRU-01)

**Files:** create `src/modules/trust/application/groups.ts`, `src/modules/trust/groups.int.test.ts`, `src/app/api/v1/staff/fairness-groups/route.ts`, `src/app/api/v1/fairness-groups-route.test.ts`; modify `src/modules/trust/index.ts`, `src/container.ts`.

```ts
export const groupInput = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('district'), district: z.string().max(50), division: z.enum(DIMENSIONS.division) }),
  z.strictObject({ kind: z.literal('university'), name: z.string().trim().min(1).max(150), type: z.enum(DIMENSIONS.university_type) }),
]);
createGroups({ db, audit }): {
  list(user): Promise<Result<{ districts: {...}[]; universities: {...}[]; unmapped: string[] }>>; // hr_admin
  set(user, input: z.infer<typeof groupInput>): Promise<Result<void>>; // hr_admin
};
```

- [ ] **Tests first (INT-MAP):**
  - A new university is added; a different spelling of a known one updates that row instead of adding another. An unknown district gives `not_found`. A name with quotes and `;` is stored as text. A name made only of punctuation is refused, because its key is empty.
  - One audit entry per real change: action `fairness.mapping_changed`, entity id = the district name or the row's uuid, data exactly `{ from, to }` (`from` is null for a new row). The typed university name is never in the entry. Setting the same value again writes nothing.
  - `unmapped` comes from `trust.unmapped_universities`: one name per key over all jobs, alphabetical, at most 100, with no count and no job. A name leaves the list once it has a type.
  - Two admins adding the same new university at once: one row and no error.
  - Route: `POST` through `vivaRoute({ input: groupInput, post: true, ... })`; no session → 401; recruiter → 403; an extra key → 400; the same `Idempotency-Key` replays.
- [ ] University: `INSERT … ON CONFLICT (name_key) DO NOTHING RETURNING id`. A returned row is new (`from` is null). Otherwise read the existing row by `name_key` with `FOR UPDATE`, compare and update its type; `FOR UPDATE` alone cannot lock a row that does not exist yet. District: rows always exist, so `FOR UPDATE` is enough. Append the audit entry last.
- [ ] Commit `feat(trust): HR admin edits fairness mappings`.

### Task B5: Dashboard page (ANL-01..03, DEC-07)

**Files:** create `src/app/[locale]/(staff)/staff/dashboard/page.tsx`, `src/ui/FairnessChart.tsx`, `src/ui/FairnessChart.test.ts`, `src/app/api/v1/analytics-authz.test.ts`; modify `staff/_tabs.tsx`, `staff/jobs/[id]/pauses/page.tsx`, `messages/{bn,en}.json`.

- [ ] **Tests first:** `analytics-authz.test.ts` calls every function of `analytics`, `fairness.forJob`, `oversight` and `groups` for each role, and without a second factor, with a database that throws if touched (pattern: `plan2-routes-authz.test.ts:36`). `FairnessChart.test.ts` renders each state and checks that a warning has text, that `too_few` prints no number, and that the bars are `aria-hidden`.
- [ ] Page order: job picker (a GET form like the queue page; an invalid or missing `jobId` uses the first job) → active pauses and why, with a link to lift → funnel table with drop-off → the two times with their counts → agreement and review outcomes → fairness. Load the services with `Promise.all`.
- [ ] Fairness section, HR admin only: per stage and dimension, the chart and then the table. Fixed text next to it: a warning is a reason to look, not proof; figures update every 10 decisions; while a pause is on, declines wait, so rates look higher. After a lifted fairness pause (from `pauses.list`): the lift date, and that only later applications count towards a new pause.
- [ ] Recruiters do not see that section; do not call `fairness.forJob` for them.
- [ ] On the pause page, for HR admin: if the stage has a fairness warning now, say so above the lift form.
- [ ] Empty states: no job has an application (one message, no picker, because the picker lists only jobs with applications); a job opened by link with no applications (zero funnel, every group "too few"); an unknown job id in the link falls back to the first job. Check 360 px in bn and en.
- [ ] Commit `feat(staff): hiring dashboard with fairness monitor`.

### Task B6: Override and mapping pages (DEC-06, TRU-03)

**Files:** create `staff/dashboard/overrides/page.tsx`, `staff/dashboard/groups/page.tsx`, `staff/dashboard/groups/GroupForms.tsx`; modify `messages/{bn,en}.json`.

- [ ] Overrides: a GET form with three selects and "next page", copied from the queue page. Reasons are plain text.
- [ ] Mappings: two forms using `postJson` with a fresh `Idempotency-Key`, the unmapped names, both tables. State on the page that a change also affects past applications and is logged.
- [ ] **Test:** a university named `<img src=x onerror=alert(1)>` renders as text.
- [ ] Commit `feat(staff): override list and fairness mappings`.

### Task B7: End-to-end, documents, PR

- [ ] **E2E-ANL** (`tests/e2e/dashboard.spec.ts`, mobile, bn and en): HR admin opens the dashboard, changes job, sees funnel and fairness, filters overrides, changes a mapping. A recruiter sees the dashboard without the fairness section and is refused on both sub-pages. No sideways page scroll at 360 px; axe finds nothing (helpers: `tests/e2e/helpers/axe.ts`, `plan6-layout.spec.ts`).
- [ ] The hourly check also runs during e2e. With CI's 50 seeded candidates no group reaches 10, so nothing should pause; by calculation none of the three seeded jobs pauses at the default 500 either. If a local e2e run fails on a decline, look there first.
- [ ] Update documents:
  - `01-prd.md` §11: rows DEC-07/TRU-05, DEC-01..06, TRU-01..04 and ANL-01..03, each with the tests actually run.
  - `03-architecture.md`: remove `/staff/analytics/*`, add `/staff/fairness-groups`; in §F add the two tables and four views; in §B.4 drop trust as a consumer of `JobPublished`.
  - `05-security-threat-model.md`: add the design's matrix with real statuses; correct P2-07.
  - `06-test-strategy.md`: UNIT-FAIR, INT-FAIR, INT-MAP, INT-ANL, E2E-ANL. ADR-008: the pass definition, whole tens and rounding. ADR-011: the new cron.
- [ ] Full pre-push list and `pnpm test:e2e`; independent reviewer; open PR 2.

---

## Verification table

Fill in during the build. Statuses are only PASS, FAIL, NOT VERIFIED or NOT APPLICABLE. The PASS rows for PR 1 were run at `9d1759e`: unit 798 of 798; the full integration suite 815 passed, 6 skipped (they need a real model). A3's four mutations (latest decision, no whole-tens cut, `since` on the decision time, pauses without their cause) each failed the intended test. The PASS rows for PR 2 were run at `206cba4`: unit 855 of 855; integration 845 passed, the same 6 skipped; the full mobile e2e suite 43 of 43 before the review fixes, and the dashboard spec again after them.

| Requirement or guarantee | Test | Task | Status |
|---|---|---|---|
| ANL-01, F6 numbers match a reference query on seed data | INT-ANL-01 | B1, B2 | PASS |
| ANL-02 agreement, overrides, reviews | INT-ANL-02 | B3 | PASS |
| ANL-03, TRU-03, F1 pass rates and ratio | UNIT-FAIR, INT-FAIR | A1–A3 | PASS |
| TRU-03 mappings editable and logged | INT-MAP, E2E-ANL | B4, B6 | PASS |
| TRU-05, DEC-07, F5 warning pauses; a lift holds | INT-PAUSE-01 | A3 | PASS |
| DEC-07 dashboard shows the pause and why | `pauseWhy` test, `dashboard/page.test.ts`, `pauses/page.test.ts` | A4, B5 | PASS |
| DEC-07 the same in a browser, with a pause active | `dashboard.spec.ts` | after PR 2 | PASS (CI, mobile) |
| DEC-06 filterable override list | INT-ANL-02, E2E-ANL | B3, B6 | PASS |
| F2 small groups hidden | UNIT-FAIR | A2 | PASS |
| F3 changes only in whole tens | INT-FAIR | A3 | PASS |
| TRU-02, F4 no protected data in audit, metric or AI | INT-PAUSE-01, INT-MAP, `guarantees.test.ts` | A3, B4 | PASS |
| Roles and second factor | `analytics-authz.test.ts`, `fairness-groups-route.test.ts` | B4, B5 | PASS |
| Query time at 5,000 applications, with migration 0032 (about 2 s at 10,000 offers without it) | INT-ANL-PERF (manual measurement) | B2 | PASS for the median of 5 calls (one call took 1.7 s, cause not found). p95 under load: NOT VERIFIED |
| Upgrade from an existing database | `upgrade.int.test.ts` | A1 | PASS, including existing pause rows |
| D12 `consent.v2` stored, `consent.v1` not counted | INT-APP-01, INT-FAIR | A1, A5 | PASS |
| University types correct | HR review | – | NOT VERIFIED |
| Bangla wording; screen-reader pass | HR; a person | – | NOT VERIFIED |

## Left open after this plan

The IAM-03 purge, which must store a closed job's fairness figures before deleting candidates; ANL-04; ANL-05; a fuller university list from HR.
