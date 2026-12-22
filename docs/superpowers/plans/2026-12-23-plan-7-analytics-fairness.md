# Plan 7 — Analytics and Fairness Monitor: Implementation Plan

**Status (2026-12-23):** DRAFT for the architecture gate. Nothing is built, tested or deployed. Written from the design doc and a read of `main` at `5e11821`; no command or SQL here has been run. **Building waits for the owner's answers to D1–D11 in the design doc.** This plan builds the default (D1 has none: it needs an explicit A or B before Task A2 starts; the steps below show A, with B marked)s; D1 option B is one marked step in A2.

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development (recommended) or superpowers:executing-plans. Steps use checkbox syntax. Read `node_modules/next/dist/docs/` before any page or route code (see `AGENTS.md`).

**Goal:** One staff dashboard per job (funnel, times, agreement, overrides, reviews, pauses, fairness), and a fairness warning that pauses automatic declines. Tests try to break F1–F6.

**Architecture:** SQL views owned by `trust`, read at request time. One hourly cron. Existing `pauses.trigger`. Server-rendered pages with HTML bars. **No new dependency, no read-model table, no GET API.**

**Spec:** `docs/superpowers/specs/2026-12-23-plan-7-analytics-fairness-design.md` (definitions and reasons live there and are not repeated here); `docs/01-prd.md` ANL-01..03, TRU-02, TRU-03, TRU-05, DEC-06, DEC-07; ADR-008.

## Two PRs

| PR | Tasks | Migration | Delivers |
|---|---|---|---|
| 1. Fairness core and pause | A1 → A2 → A3 → A4 | `0031_fairness_analytics` | TRU-03 (calculation), TRU-05, DEC-07 trigger |
| 2. Dashboard | B1, then B2–B4 in parallel, then B5 and B6 in parallel, then B7 | none | ANL-01..03, DEC-06, DEC-07 (display), TRU-03 (screen, mapping editor) |

PR 2 starts from merged PR 1. A2 needs nothing from A1, so those two can also run in parallel. B1 goes first because B2's test compares numbers on seed data. B2–B4 touch different files, except `src/container.ts` and `src/modules/trust/index.ts`: keep both lines when merging. Only B5 and B6 touch `messages/*.json`; use separate key groups (`staff.dashboard`, `staff.overrides`, `staff.groups`).

## Global constraints

- Module rules: `domain/` imports only `shared/kernel`; modules import each other only through `index.ts`; `pipeline` never imports `trust`. `trust` reads other schemas **only through the three views**. `pnpm depcruise` stays clean.
- Every service function starts with `requireStaff`, then `requireRole`, before any query.
- Nothing outside `src/modules/trust` reads `trust.application_groups`. No group name, count or rate in the audit log, a pause metric or a log line.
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
7. **A fairness lift resetting agreement history** (A3).
8. **Seeds that insert decisions without matching statuses, or the reverse** (B1).

---

## PR 1: Fairness core and pause

### Task A1: Migration 0031, mapping tables and views (TRU-03, F1)

**Files:** create `drizzle/0031_fairness_analytics.sql`; modify `drizzle/meta/_journal.json`, `src/modules/trust/infrastructure/schema.ts`, `src/shared/db/upgrade.int.test.ts`; create `src/modules/trust/fairness-schema.int.test.ts`.

- [ ] **Tests first** (`fairness-schema.int.test.ts`, connected as `niyog_app`):
  - 64 districts, exactly the names in `DISTRICTS`, over 8 divisions with 6 Barishal, 11 Chattogram, 13 Dhaka, 10 Khulna, 4 Mymensingh, 8 Rajshahi, 8 Rangpur and 4 Sylhet.
  - Every spelling in `seed/data/bd-universities.json` and the four `NU_COLLEGES` in `seed/candidates.ts` map to a type.
  - `university_key`: case, extra spaces, `Govt.` against `Govt`, `-` against a space, and the two Unicode forms of `য়` give the same key. "Islamic University" and "International Islamic University Chittagong" keep different types.
  - `stage_outcomes`: borderline then human decline → `first_outcome = 'decline'`, `entered_at` = the borderline time. Decline then overturned → still `decline`. Only borderline → null.
  - `application_groups`: null and `prefer_not` → `not_stated`; an unknown university → `unmapped`; an application with a null `candidate_id` has **no row**.
  - `niyog_app` can select all three views, cannot delete from either mapping table and cannot insert a district.
- [ ] Write the migration. Table DDL can come from `pnpm db:generate`; the function, views, seed rows and grants are written by hand. Journal entry: `idx` 31, tag `0031_fairness_analytics`, `when` **1798524402056** (must be greater than 1798438002056 or Drizzle skips it). If another migration has merged first, renumber and use a later `when`.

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
LEFT JOIN trust.university_types ut ON ut.name_key = trust.university_key(c.university);--> statement-breakpoint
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
- [ ] Drizzle schema: both tables, and the views as `trust.view(name, {...}).existing()` so `drizzle-kit` does not manage them. Then run `pnpm db:generate` once and discard any new file it wants to create for them.
- [ ] `upgrade.int.test.ts` expects 31 applied migrations at lines 185 and 203: make it 32, and check the other cases in that file.
- [ ] **Accept when** the schema and upgrade tests pass. Commit `feat(trust): fairness mappings and analytics views`.

### Task A2: The comparison, pure (TRU-03, F2)

**Files:** create `src/modules/trust/domain/fairness.ts`, `src/modules/trust/domain/fairness.test.ts`.

```ts
export const MIN_GROUP = 10;
export const COHORT_STEP = 10;
export const RATIO_LIMIT = 0.8;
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
  breach: { dimension: Dimension; ratio: number } | null;
};
export function compare(counts: GroupCount[]): Comparison;
```

- [ ] **Tests first (UNIT-FAIR):**
  - 7/10 against 9/10 warns. 8/10 against 10/10 and 12/25 against 15/25 are exactly 0.8 and do **not** warn. 79/100 against 100/100 warns and shows 0.75.
  - A group of 9 with a 100% rate is never the reference and shows only `too_few`. A group with nobody gives the same line as a group of 9.
  - One group of 10 or more, or nobody passed → `no_ratio`, no breach.
  - Every group of the dimension is always listed, in the fixed order. `unmapped` adds a last line: `not_compared` with a size range from 10 up, otherwise `too_few`; it is never the reference and never a breach.
  - `breach` holds the lowest ratio over all dimensions. Tied top rates are both `highest`.
  - For every `n` from 10 to 99 and every `passed`: no displayed pair (`size`, `ratePct`) fits fewer than 5 real counts.
- [ ] Implement. Compare in whole numbers: warn when `5 * p * bestN < 4 * bestP * n`. Shown ratio: `Math.floor((20 * p * bestN) / (n * bestP)) / 20`.
- [ ] **Only if the owner chose D1 = B:** a breach also needs `(bestRate - rate) / sqrt(q * (1 - q) * (1/n + 1/bestN)) >= 3`, where `q` is the pooled rate. Warning lines do not change. Test: 7/10 against 9/10 warns without a breach; 60/200 against 120/200 is a breach. Update the text of TRU-05 and DEC-07 in the PRD in the same commit.
- [ ] Commit `feat(trust): adverse-impact comparison`.

### Task A3: Counting, hourly check, pause (TRU-05, DEC-07, F1, F3–F5)

**Files:** create `src/modules/trust/application/fairness.ts`, `src/modules/trust/fairness.int.test.ts`, `src/modules/trust/guarantees.test.ts`; modify `application/pauses.ts`, `index.ts`, `src/container.ts`, `src/modules/pipeline/audit-sampling.int.test.ts`.

```ts
export type FairnessStage = 'screening' | 'assessment' | 'viva';
export function createFairness(deps: { db: Db; pauses: Pauses }): {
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
  - **F3:** with 40 decided, `forJob` output is identical after 9 more decisions and after one overturned decline; it can change at 50.
  - The output contains no key holding an exact count, and an extra argument changes nothing. A malformed or unknown job id gives `not_found`.
  - **Pause:** a breach at screening pauses screening only, writes one audit entry and leaves the chain intact. The metric has exactly the keys `dimension`, `ratio`, `limit`. The next would-be decline is held as `decline_paused` and an advance still advances.
  - A viva breach never pauses. A job and stage with no counted decision in the last 24 hours is skipped.
  - Running `check` twice, and twice at once, gives one active pause and one audit entry.
  - **Lift:** the next check does nothing. HR then declining the cases held before the lift still does nothing. Twenty new applications that breach pause it again.
  - **Separate causes:** with an agreement pause active and a fairness breach present, no second pause; after the agreement pause is lifted, the next check starts a fairness pause. Lifting a fairness pause leaves earlier disagreements counting towards agreement.
- [ ] `pauses.ts`: add `lastLift(tx, jobPostingId, stage, reason)`, the latest non-null `lifted_at` for that cause. `evaluateAudit` returns early when `isActive`, then uses `lastLift(..., 'audit_agreement')`. Change the "Plan 5" comment at line 57 to say the hourly fairness check calls `trigger`. The existing pause tests must still pass.
- [ ] `check`: list jobs and stages (`screening`, `assessment`) whose `outcome_at` is within 24 hours of `now`; skip active pauses; count and compare all of them; **then** call `pauses.trigger` for each breach.
- [ ] `guarantees.test.ts`, same style as `src/modules/onboarding/guarantees.test.ts`: no file under `src/modules/trust` imports `@/shared/ai`, and `application_groups` appears nowhere in `src` outside `src/modules/trust`.
- [ ] Commit `feat(trust): fairness check pauses automatic declines`.

### Task A4: Say why a job is paused (DEC-07)

**Files:** create `src/app/[locale]/(staff)/staff/_pause-why.ts`; modify `staff/jobs/[id]/pauses/page.tsx`, `messages/{bn,en}.json`.

- [ ] **Test first:** a unit test for `pauseWhy(t, pause)`: `adverse_impact` gives the dimension, ratio and limit; `audit_agreement` gives agreeing of samples and the 85% limit; an unexpected metric falls back to the cause label and does not throw.
- [ ] Use it in the cause column of the pause history.
- [ ] **PR 1 done when** the full pre-push list passes, an independent reviewer has read `git diff origin/main` against the review focus, and the PR text states which D1 option was built and what it means in practice.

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
  - `unmapped` lists distinct typed names over all jobs, alphabetical, at most 100, with no count and no job.
  - Route: `POST` through `vivaRoute({ input: groupInput, post: true, ... })`; no session → 401; recruiter → 403; an extra key → 400; the same `Idempotency-Key` replays.
- [ ] Lock the row (`FOR UPDATE`) before reading `from`, and append the audit entry last.
- [ ] Commit `feat(trust): HR admin edits fairness mappings`.

### Task B5: Dashboard page (ANL-01..03, DEC-07)

**Files:** create `src/app/[locale]/(staff)/staff/dashboard/page.tsx`, `src/ui/FairnessChart.tsx`, `src/ui/FairnessChart.test.ts`, `src/app/api/v1/analytics-authz.test.ts`; modify `staff/_tabs.tsx`, `staff/jobs/[id]/pauses/page.tsx`, `messages/{bn,en}.json`.

- [ ] **Tests first:** `analytics-authz.test.ts` calls every function of `analytics`, `fairness.forJob`, `oversight` and `groups` for each role, and without a second factor, with a database that throws if touched (pattern: `plan2-routes-authz.test.ts:36`). `FairnessChart.test.ts` renders each state and checks that a warning has text, that `too_few` prints no number, and that the bars are `aria-hidden`.
- [ ] Page order: job picker (a GET form like the queue page; an invalid or missing `jobId` uses the first job) → active pauses and why, with a link to lift → funnel table with drop-off → the two times with their counts → agreement and review outcomes → fairness. Load the services with `Promise.all`.
- [ ] Fairness section, HR admin only: per stage and dimension, the chart and then the table. Fixed text next to it: a warning is a reason to look, not proof; figures update every 10 decisions; while a pause is on, declines wait, so rates look higher. After a lifted fairness pause (from `pauses.list`): the lift date, and that only later applications count towards a new pause.
- [ ] Recruiters do not see that section; do not call `fairness.forJob` for them.
- [ ] On the pause page, for HR admin: if the stage has a fairness warning now, say so above the lift form.
- [ ] Empty states: no applications yet; no job at all. Check 360 px in bn and en.
- [ ] Commit `feat(staff): hiring dashboard with fairness monitor`.

### Task B6: Override and mapping pages (DEC-06, TRU-03)

**Files:** create `staff/dashboard/overrides/page.tsx`, `staff/dashboard/groups/page.tsx`, `staff/dashboard/groups/GroupForms.tsx`; modify `messages/{bn,en}.json`.

- [ ] Overrides: a GET form with three selects and "next page", copied from the queue page. Reasons are plain text.
- [ ] Mappings: two forms using `postJson` with a fresh `Idempotency-Key`, the unmapped names, both tables. State on the page that a change also affects past applications and is logged.
- [ ] **Test:** a university named `<img src=x onerror=alert(1)>` renders as text.
- [ ] Commit `feat(staff): override list and fairness mappings`.

### Task B7: End-to-end, documents, PR

- [ ] **E2E-ANL** (`tests/e2e/dashboard.spec.ts`, mobile, bn and en): HR admin opens the dashboard, changes job, sees funnel and fairness, filters overrides, changes a mapping. A recruiter sees the dashboard without the fairness section and is refused on both sub-pages. No sideways page scroll at 360 px; axe finds nothing (helpers: `tests/e2e/helpers/axe.ts`, `plan6-layout.spec.ts`).
- [ ] The hourly check also runs during e2e. With CI's 50 seeded candidates no group reaches 10, so nothing should pause; **with the default 500, all three seeded jobs pause** under D1 = A. If a local e2e run on 500 fails on a decline, look there first.
- [ ] Update documents:
  - `01-prd.md` §11: rows DEC-07/TRU-05, DEC-01..06, TRU-01..04 and ANL-01..03, each with the tests actually run.
  - `03-architecture.md`: remove `/staff/analytics/*`, add `/staff/fairness-groups`; in §F add the two tables and three views; in §B.4 drop trust as a consumer of `JobPublished`.
  - `05-security-threat-model.md`: add the design's matrix with real statuses; correct P2-07.
  - `06-test-strategy.md`: UNIT-FAIR, INT-FAIR, INT-MAP, INT-ANL, E2E-ANL. ADR-008: the pass definition, whole tens and rounding. ADR-011: the new cron.
- [ ] Full pre-push list and `pnpm test:e2e`; independent reviewer; open PR 2.

---

## Verification table

Fill in during the build. Statuses are only PASS, FAIL, NOT VERIFIED or NOT APPLICABLE.

| Requirement or guarantee | Test | Task | Status |
|---|---|---|---|
| ANL-01, F6 numbers match a reference query on seed data | INT-ANL-01 | B1, B2 | NOT VERIFIED |
| ANL-02 agreement, overrides, reviews | INT-ANL-02 | B3 | NOT VERIFIED |
| ANL-03, TRU-03, F1 pass rates and ratio | UNIT-FAIR, INT-FAIR | A1–A3 | NOT VERIFIED |
| TRU-03 mappings editable and logged | INT-MAP | B4, B6 | NOT VERIFIED |
| TRU-05, DEC-07, F5 warning pauses; a lift holds | INT-PAUSE-01 | A3 | NOT VERIFIED |
| DEC-07 dashboard shows the pause and why | `pauseWhy` test, E2E-ANL | A4, B5 | NOT VERIFIED |
| DEC-06 filterable override list | INT-ANL-02, E2E-ANL | B3, B6 | NOT VERIFIED |
| F2 small groups hidden | UNIT-FAIR | A2 | NOT VERIFIED |
| F3 changes only in whole tens | INT-FAIR | A3 | NOT VERIFIED |
| TRU-02, F4 no protected data in audit, metric or AI | INT-PAUSE-01, INT-MAP, `guarantees.test.ts` | A3, B4 | NOT VERIFIED |
| Roles and second factor | `analytics-authz.test.ts`, `fairness-groups-route.test.ts` | B4, B5 | NOT VERIFIED |
| Query time at 5,000 applications | INT-ANL-PERF | B2 | NOT VERIFIED |
| Upgrade from an existing database | `upgrade.int.test.ts` | A1 | NOT VERIFIED |
| University types correct | HR review | – | NOT VERIFIED |
| Bangla wording; screen-reader pass | HR; a person | – | NOT VERIFIED |

## Left open after this plan

The IAM-03 purge, which must store a closed job's fairness figures before deleting candidates; ANL-04; ANL-05; a fuller university list from HR.
