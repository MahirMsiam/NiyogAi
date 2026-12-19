# Plan 2 — Level 2 Assessment, Feedback and Oversight: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status (2026-12-19):** Decisions D1–D7 accepted on 2026-12-11. Merged on `feat/assessment` (not on `main`, not deployed): Tasks 1-6 and 8-13, plus the Task 14 eval plumbing (Step 1) and route walk (Step 2). Task 7 (stage 3 voice page) is being finished in another lane. Evidence: the unit project passes (43 files, 381 tests); integration tests exist for most tasks but have NOT been run (no Docker/Postgres where this was checked), so they are NOT VERIFIED. Task 14 Step 3 (full run including build and e2e) is NOT VERIFIED; Steps 4-5 are done in the docs.

**Goal:** A candidate who passes Level 1 takes a three-stage assessment (knowledge test, written task, voice interview), gets a decision and, if declined, feedback and the right to a human review. HR reviews borderline cases and a daily audit sample, and automatic declines pause when the audit says the AI is wrong too often.

**Architecture:** Assessment and feedback live in `evaluation`, the question bank in `jobs`, review requests and audit samples in `pipeline`, the decline pause in a new `trust` module (ownership per 03 §C). All status changes still go through `pipeline.transitionInTx`. Timers are delayed events on the existing pg-boss runtime; the one daily job uses a new `registerCron`.

**Tech Stack:** The Plan 1 stack. Voice uses the browser's `MediaRecorder`, `speechSynthesis` and IndexedDB, and Groq `whisper-large-v3` through the installed `openai` SDK. **No new dependencies.**

**Spec:** `docs/01-prd.md` (ASM-01..08, DEC-03/04/07, FBK-01..03), `docs/02-design-system.md` (QuestionCard, VoiceRecorder, assessment mode), `docs/03-architecture.md` §B–F, `docs/04-ai-agent-spec.md` (A2–A4, §7), `docs/adr/ADR-007`, `ADR-008`, `docs/06-test-strategy.md`.

## Decisions

The spec does not settle these. The repository owner accepted every proposed answer on 2026-12-11.

| # | Question | Decision |
|---|---|---|
| D1 | The window closes while an assessment is half done | Submit what exists; unfinished stages score 0; send it to HR review. Never auto-decline an incomplete assessment. |
| D2 | A voice answer fails to upload and the stage timer runs out | Accept uploads for 5 minutes after the deadline. The server cannot know when the audio was recorded, so this is also 5 minutes of possible extra recording; the lateness is stored as an integrity flag. |
| D3 | A written-accommodation request is still waiting when the window closes | The window cannot close while a request is pending; HR's answer gives at least 48 more hours. |
| D4 | The fairness-monitor pause trigger (TRU-05) needs the monitor, which is Plan 5 | Build the pause with the audit-agreement trigger and a `trigger('adverse_impact', …)` entry point that Plan 5 calls. DEC-07 stays partly met until then. |
| D5 | Question bank content (≥ 45 questions × 3 roles, bilingual) | Generated synthetic content in `seed/`, marked as not HR-reviewed. Fine for the demo, not for real hiring. |
| D6 | After a pause is lifted, old disagreements would re-trigger it at once | Agreement counts only samples reviewed after the last lift. |
| D7 | Shadow mode | `written.score` and `voice.score` stay in shadow, so a person decides every assessment until their eval gates pass. EVAL-VOICE needs recordings of real speakers, which this plan does not produce. |

## Global Constraints

- Running cost **$0**; synthetic data only; `AI_DATA_CLASS=synthetic`.
- Module rules as in Plan 1 (`domain` imports only `shared/kernel`; modules import each other only through `index.ts`). `pnpm depcruise` stays clean.
- No business logic in `src/app/**`. Handlers parse with Zod → one application service → `Result`.
- Every state change, score, decision and pause appends to the audit chain in the same transaction. Audit data holds IDs, bands and scores, never answers or PII.
- Every candidate endpoint checks ownership server-side; another candidate's id returns `not_found`. Every staff endpoint requires staff role and completed 2FA.
- Answer keys, scoring rubrics and undrawn questions never appear in any response to a candidate.
- Redaction runs on written answers and transcripts before any LLM call; scoring functions accept only `RedactedText`.
- A failure (AI, STT, quota, dead letter) never declines anyone.
- Stage 1: 15 questions from a bank of ≥ 45, 20 min. Stage 2: 2 scenarios, ≤ 300 words each, 25 min. Stage 3: 5 fixed questions, ≤ 120 s each; stage timer 20 min (**assumption**: the spec gives none).
- Weights from `JobConfig.stageWeights` (default 30/30/40); band from `assessmentThresholds` (default ≥ 70 advance, < 65 decline).
- Assessment window: `assessmentWindowDays` (default 5) from invitation; one reminder 24 h before close.
- LLM limits: `written.score` 800 output tokens, `voice.score` 1,000, `feedback.write` 600; one repair retry; 30 s timeout. STT timeout 60 s.
- Audio: ≤ 5,242,880 bytes, `audio/webm`, `audio/ogg` or `audio/mp4`, checked by file signature; `Idempotency-Key` required.
- Every UI string in `messages/bn.json` and `messages/en.json`.
- Conventional Commits, authored by the repository owner, **no AI attribution lines**.

## Review Focus

1. **Phone sleeps or the tab reloads mid-recording or mid-upload**: the recorded blob survives in IndexedDB and uploads later without re-recording (Task 7).
2. **Two tabs, or double-tapping Submit**: one attempt per stage, one submission, one scoring job (Task 3).
3. **Browser records `audio/mp4` (iOS Safari), or has no microphone or no Bangla voice**: mp4 is accepted; denied permission shows help and the written-alternative request; questions are always readable as text (Task 6, Task 7).
4. **Bangla written answers**: the 300-word limit counts Bangla words correctly, and a candidate's name inside an answer is redacted (Task 4, Task 8).
5. **A candidate is overturned or withdraws while scoring or feedback is running**: the late job changes nothing and sends no email (Task 8, Task 10).

---

## File map

| Path | Holds |
|---|---|
| `src/modules/jobs/{domain,application,infrastructure}` | `Question` types, bank reader |
| `src/modules/evaluation/assessment/domain/` | draw, marking, combined score, timers (pure) |
| `src/modules/evaluation/assessment/application/` | attempts, audio, scoring, agents |
| `src/modules/evaluation/feedback/` | feedback coach, template fallback, leak check |
| `src/modules/pipeline/application/` | `review-requests.ts`, `audit-sampling.ts` |
| `src/modules/trust/` | decline pause (new module) |
| `src/shared/ai/stt.ts` | `SttPort`, Groq transport, fake |
| `src/app/[locale]/(candidate)/me/assessment/[applicationId]/` | assessment screens |
| `src/app/[locale]/(staff)/staff/` | queue tabs, assessment review, audit, requests, pauses |

---

### Task 1: Assessment rules (pure domain)

**Files:** Create `src/modules/evaluation/assessment/domain/{draw.ts,marking.ts,combine.ts,timer.ts}` and `rules.test.ts`.

**Produces:**
```ts
type Stage = 1 | 2 | 3;
const STAGE_MINUTES: Record<Stage, number>; // { 1: 20, 2: 25, 3: 20 }
function drawQuestions(bank: { id: string; topic: string }[], count: number, seed: string): string[];
function markMcq(drawn: string[], key: Map<string, number>, answers: Map<string, number>): number; // 0–100
function combine(scores: Record<Stage, number>, w: StageWeights): number; // 0–100, rounded
function deadlineFor(stage: Stage, startedAt: Date): Date;
function isOpen(deadlineAt: Date, now: Date, graceMs?: number): boolean;
```

- [ ] **Step 1: Failing tests:** same seed → same 15 ids, different seed → different order; with 5 topics × 9 questions each topic contributes exactly 3; a bank smaller than `count` throws; `markMcq` with 12 of 15 correct → `80`; an unanswered question counts as wrong; an answer for an undrawn id is ignored; `combine({1:80,2:60,3:70},{s1:30,s2:30,s3:40})` → `70`; `isOpen(d, d)` is false; `isOpen(d, d+299_999, 300_000)` is true and `d+300_000` false.
- [ ] **Step 2:** `pnpm test src/modules/evaluation/assessment` → FAIL.
- [ ] **Step 3:** Implement. Draw order: sort by `sha256(seed + id)`, take from topics round-robin.
- [ ] **Step 4:** Run → PASS. **Step 5:** Commit `feat(assessment): question draw, marking, weighting and timers`.

### Task 2: Question bank and assessment tables

**Files:** Modify `src/modules/jobs/{infrastructure/schema.ts,index.ts}`, `seed/{index.ts,jobs.ts}`. Create `src/modules/jobs/application/questions.ts`, `seed/questions/<role>.json` (×3), `src/modules/evaluation/assessment/infrastructure/schema.ts`, migration `0012`, `questions.int.test.ts`.

**Produces:**
```ts
type Question =
  | { id: string; kind: 'mcq'; topic: string; textBn: string; textEn: string; optionsBn: string[]; optionsEn: string[]; correct: number }
  | { id: string; kind: 'scenario' | 'voice'; textBn: string; textEn: string; rubric: Rubric; position: number };
jobs.getQuestions(jobPostingId: string, kind: Question['kind']): Promise<Question[]>; // server only
jobs.getQuestionsByIds(ids: string[]): Promise<Question[]>;
```
Tables: `jobs.questions` (retired flag, never deleted); `evaluation.assessment_attempts` (`UNIQUE(application_id, stage)`; `status 'in_progress'|'submitted'`, `question_ids`, `started_at`, `deadline_at`, `submitted_at`, `integrity jsonb`, `score`, `score_meta jsonb`); `evaluation.responses` (`UNIQUE(attempt_id, question_id)`; `choice`, `answer_text`, `audio_file_id`, `transcript`, `status`, `evidence jsonb`); `evaluation.assessment_results` (`application_id` PK, `combined`, `ai_band`, `band`, `review_reason`, `completed_at`).

- [ ] **Step 1: Failing test:** after seeding, each job has ≥ 45 `mcq` over ≥ 5 topics, exactly 2 `scenario` and 5 `voice`; every `mcq` has 4 options in both languages and `0 ≤ correct < 4`; rubric weights sum to 100; no rubric label matches `/fluency|accent|grammar|উচ্চারণ|ব্যাকরণ/i` (ASM-05).
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement schema, migration, seed (D5). **Step 4:** Run → PASS. `pnpm db:migrate && pnpm seed` works.
- [ ] **Step 5:** Commit `feat(jobs): bilingual question bank and assessment tables`.

### Task 3: Attempt lifecycle, invitation timers, resume

**Files:** Create `src/modules/evaluation/assessment/application/attempts.ts`, `assessment.int.test.ts`. Modify `src/modules/evaluation/index.ts`, `src/modules/pipeline/index.ts` + `application/queries.ts`, `src/container.ts`, `src/modules/notify/application/templates.ts`, messages.

**Consumes:** Task 1, Task 2, `pipeline.transitionInTx`.

**Produces:**
```ts
pipeline.getForAssessment(applicationId): Promise<AssessmentSubject | null>; // { applicationId, userId, status, jobPostingId, configVersionId, locale, known, invitedAt }
assessment.overview(user, applicationId): Promise<Result<{ closesAt: Date; stages: { stage: Stage; state: 'locked'|'ready'|'in_progress'|'submitted'; deadlineAt?: Date }[] }>>;
assessment.start(user, applicationId, stage): Promise<Result<StageView>>;   // idempotent: returns the existing attempt
assessment.get(user, applicationId, stage): Promise<Result<StageView>>;     // no answer key, no rubric
assessment.save(user, applicationId, stage, patch: { answers?: { questionId: string; choice?: number; text?: string }[]; integrity?: { pastes?: number; tabSwitches?: number } }): Promise<Result<{ savedAt: Date }>>;
assessment.submit(user, applicationId, stage): Promise<Result<{ next: Stage | null }>>;
```
Events: on `ApplicationTransitioned` to `assessment_invited`, publish `AssessmentReminderDue` (close − 24 h) and `AssessmentWindowClosed` (close) with `startAfter`; on `start`, publish `StageDeadlinePassed` (deadline, plus grace for stage 3). Submitting stage 3 fires `submit_assessment` and publishes `AssessmentSubmitted`. Template added: `assessment_reminder` (`jobTitle`, `deadline`, `portalUrl`).

- [ ] **Step 1: Failing tests** (fixed clock, `runtime.deliver`):
  - start stage 2 before stage 1 is submitted → `conflict`;
  - start after the window → `conflict`, and `AssessmentWindowClosed` moves an untouched application to `lapsed`;
  - two concurrent `start` calls → one attempt row, same `questionIds`;
  - save, then `get` returns the saved answers (ASM-08);
  - save at `deadline_at` → `conflict`; `StageDeadlinePassed` submits with what was saved;
  - two concurrent `submit` → one `AssessmentSubmitted`;
  - the serialised `StageView` contains neither `correct` nor `rubric`;
  - another candidate gets `not_found` from all five methods;
  - reminder is sent once, and not at all if the assessment was already submitted;
  - window closes mid-assessment → submitted, flagged `incomplete` (D1).
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement; lock the attempt row `for update` in save/submit. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(assessment): attempts with server timers, autosave, reminder and lapse`.

### Task 4: Candidate API and screens for stages 1 and 2

**Files:** Create routes under `src/app/api/v1/applications/[id]/assessment/` (`route.ts`, `stages/[n]/route.ts`, `stages/[n]/start/route.ts`, `stages/[n]/submit/route.ts`), pages under `me/assessment/[applicationId]/`, `src/ui/{QuestionCard.tsx,StageTimer.tsx}`, `tests/e2e/assessment-written.spec.ts`. Modify `me/applications/status-view.ts`.

**Produces:** the REST resources of 03 §E. `countWords(text: string): number` in `assessment/domain/words.ts` using `Intl.Segmenter` (`granularity: 'word'`, count `isWordLike`).

- [ ] **Step 1: Failing tests:** `countWords('আমি রোগীর কথা শুনি।')` → `4`; 301 words is rejected by `save` with `validation_failed`; route integration tests for 401, other-user 404, and `n` outside 1–3 → 400.
- [ ] **Step 2:** FAIL. **Step 3:** Implement routes (rate limit by user id, as in `applications/route.ts`) and screens: full-screen layout, server-driven timer, autosave every 10 s and on blur, paste and visibility-change counters with a visible notice that they are recorded.
- [ ] **Step 4:** Unit + integration PASS. Playwright (mobile, axe): sign in → start stage 1 → answer → reload → answers still there → submit → stage 2 → submit.
- [ ] **Step 5:** Commit `feat(assessment): knowledge test and written task screens`.

### Task 5: Speech-to-text port and audio upload

**Files:** Create `src/shared/ai/{stt.ts,stt.test.ts}`, `assessment/application/audio.ts`, route `stages/3/responses/[qid]/audio/route.ts`. Modify `src/shared/ai/{types.ts,index.ts}`, `ai.config.ts`, `src/container.ts`.

**Produces:**
```ts
interface SttPort {
  transcribe(req: { audio: Uint8Array; mime: string; languageHint: Locale; correlationId: string }):
    Promise<Result<{ text: string; language: string; durationSec: number; aiCallId: string; provider: string; model: string }, AiError>>;
}
assessment.putAudio(user, applicationId, questionId, upload: { bytes: Uint8Array }): Promise<Result<{ status: 'received' }>>;
```
Purpose `'voice.stt'` (budget class `evaluation`), Groq `whisper-large-v3`, logged in `ai_calls` like the LLM calls. Its quota is **not** token-based (ADR-007: ≈ 2,000 requests and 28,800 audio-seconds a day, 20 requests a minute): reserve one request and 120 audio-seconds before the call, then commit the real `durationSec`. Add an audio-seconds limit to the provider config and a counter column to the quota table. Event `AudioUploaded` → handler `evaluation.transcribe`.

- [ ] **Step 1: Failing tests:** webm, ogg and mp4 signatures accepted; a PDF renamed `.webm` → `validation_failed`; 5,242,881 bytes → `validation_failed`; unknown or undrawn `questionId` → `not_found`; same `Idempotency-Key` twice → one file; re-upload before stage submit replaces the audio and deletes the old file; upload 299 s after the deadline accepted and flagged, 300 s refused (D2); transcript under 3 words → response `no_speech`; either the request or the audio-seconds limit exhausted → deferred, never failed; a 30 s clip commits 30 s, not 120; the fake STT is refused outside dev/test.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(assessment): audio upload and transcription`.

### Task 6: Voice recorder screen

**Files:** Create `src/ui/{VoiceRecorder.tsx,voice-recorder-state.ts,voice-recorder-state.test.ts,pending-audio.ts}`, stage 3 page.

**Produces:** a reducer over the states in 02: `needs-permission | permission-denied | idle | recording | recorded | uploading | uploaded | upload-failed`; `pendingAudio.{put,get,delete}(applicationId, questionId)` over IndexedDB.

- [ ] **Step 1: Failing reducer tests:** `upload-failed` + retry → `uploading` with the same blob; `recorded` + re-record → `recording`; 120 s elapsed → `recorded`; `uploaded` ignores further record events.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. `MediaRecorder` with `audioBitsPerSecond: 32000`, first supported of `audio/webm;codecs=opus`, `audio/ogg;codecs=opus`, `audio/mp4`. Read the question with `speechSynthesis` only when a voice for the locale exists; text is always shown. 64 px record button, keyboard operable.
- [ ] **Step 4:** PASS. **Step 5:** Commit `feat(assessment): voice interview recorder`.

### Task 7: Voice flow end to end

**Files:** Create `tests/e2e/assessment-voice.spec.ts`. Modify `src/container.ts`, `playwright.config.ts` (Chromium `--use-fake-device-for-media-stream --use-fake-ui-for-media-stream`).

With `AI_FAKE` on, also turn shadow off for `written.score` and `voice.score` in `src/container.ts` (as Plan 1 does for `screening.fit`), so E2E-02 can reach the viva invitation. Outside dev/test both stay in shadow.

- [ ] **Step 1: Tests (E2E-02):** record and submit 5 answers → application reaches `viva_invited`; block the upload route, record, reload, unblock → the same answer uploads without recording again; deny the microphone → help text and the "ask for a written alternative" button.
- [ ] **Step 2:** Run, fix what fails. **Step 3:** Try once by hand on a real Android phone and note the result in the PR; if not done, report it as not verified.
- [ ] **Step 4:** Commit `test(e2e): voice interview including a failed upload`.

### Task 8: Scoring agents and assessment banding

**Files:** Create `prompts/{written.score.v1.md,voice.score.v1.md}`, `assessment/application/{score.ts,agents/answers.schema.ts}`, `score.int.test.ts`. Modify `src/shared/ai/fake-script.ts`, `src/container.ts`, templates.

**Consumes:** `LlmPort`, `redact`, `verifyEvidence`, `computeFitScore`, `bandFor`.

**Produces:** handler `evaluation.score-assessment` on `AssessmentSubmitted`, `AudioTranscribed`, `AssessmentScoringDeferred`; waits until every voice response is transcribed or `no_speech`. Templates `assessment_advance`, `assessment_review`, `assessment_decline`.

- [ ] **Step 1: Failing tests:** known answers give the expected combined score and band; shadow on → `assessment_review` whatever the score, decision row without `aiBand`; shadow off + 80 → `viva_invited`, 60 → `declined`; incomplete → review even when the score would decline; evidence not found in the answer → one repair, then retry; dead letter → review with `ai_unavailable`; candidate's name in an answer does not reach the model input; integrity flags are absent from the model input; application withdrawn meanwhile → no write, no email.
- [ ] **Step 2:** FAIL. **Step 3:** Implement on the pattern of `screening/application/screen.ts` (slow work first, writes on `tx` last). Prompt for voice: content only; ignore accent, dialect, grammar, fillers and transcription errors.
- [ ] **Step 4:** PASS. **Step 5:** Commit `feat(assessment): written and voice scoring with human review in shadow mode`.

### Task 9: Written accommodation and HR assessment review

**Files:** Create `assessment/application/accommodations.ts`, `src/modules/pipeline/application/assessment-queue.ts`, routes `applications/[id]/accommodations`, `staff/accommodations/[id]`, staff pages, migration for `evaluation.accommodations` (`UNIQUE(application_id)`, `status`, `decided_by`, `reason`). Modify `staff-queue.ts` (route decisions by status), queue UI.

**Produces:** `accommodations.request(user, applicationId, note)`, `accommodations.decide(staff, id, { approve: boolean; reason })`; `decideReview` also handles `assessment_review` with `review_assessment_advance|decline` and stage `'assessment'`.

- [ ] **Step 1: Failing tests:** approved → stage 3 takes typed answers and is scored by the same voice rubric; rejected → voice only; pending blocks the lapse and the decision extends the window by ≥ 48 h (D3); the blind review shows answers, transcripts, scores and integrity flags and **no** name, university, district or gender; reason < 10 chars rejected; recruiter and admin allowed, panel refused.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. Audio playback is not offered to reviewers: a voice identifies a person, so review stays on the transcript.
- [ ] **Step 4:** PASS. **Step 5:** Commit `feat(review): written accommodation and blind assessment review`.

### Task 10: Feedback reports

**Files:** Create `src/modules/evaluation/feedback/{domain/{leak-check.ts,template-report.ts},application/feedback.ts}`, tests, `prompts/feedback.write.v1.md`, migration `evaluation.feedback_reports` (`UNIQUE(application_id, stage)`), route `/api/v1/feedback/[applicationId]`, candidate page, template `feedback_ready`.

**Produces:**
```ts
type FeedbackReport = { summary: string; strengths: string[]; improvements: { area: string; action: string }[]; practiceSuggestions: string[]; language: Locale; source: 'ai' | 'template' };
function leaksBank(report: FeedbackReport, bankTexts: string[]): boolean; // any shared 8-word sequence
```
Handler on `ApplicationTransitioned` with `to: 'declined'`.

- [ ] **Step 1: Failing tests (INT-FBK):** every decline path (rules at Level 1, HR at Level 1, automatic and HR at Level 2) ends with exactly one report; AI failing twice, dead letter or leak → template report with 3 improvements; an 8-word overlap in Bangla or English is detected, 7 is not; language follows the candidate; model input has no question text, answers or numeric scores; another user gets `not_found`; overturned before the job ran → no report, no email.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. The practice link is text only until Plan 4 builds practice mode.
- [ ] **Step 4:** PASS. **Step 5:** Commit `feat(feedback): feedback reports for every declined candidate`.

### Task 11: Review requests

**Files:** Create `src/modules/pipeline/application/review-requests.ts`, tests, migration `pipeline.review_requests` (`UNIQUE(application_id, stage)`), route `applications/[id]/review-requests`, staff list and decision page. Modify candidate portal.

**Produces:** `reviewRequests.create(user, applicationId, message)`, `.decide(staff, requestId, { outcome: 'uphold' | 'overturn'; reason })`.

- [ ] **Step 1: Failing tests:** allowed only when the latest decision has `actor_type = 'system'`; a human decline → `conflict`; day 7 minus 1 ms accepted, day 7 refused; second request → the existing one; overturn → `assessment_invited` (screening) with a fresh window, or `viva_invited` (assessment); uphold keeps `declined`; both send `review_outcome`; reason ≥ 10 chars.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(review): candidate review requests for automated declines`.

### Task 12: Daily audit sample

**Files:** Modify `src/shared/jobs/runtime.ts` (+ int test). Create `src/modules/pipeline/application/audit-sampling.ts`, tests, migration `pipeline.audit_samples` (`UNIQUE(decision_id)`), staff pages.

**Produces:**
```ts
runtime.registerCron(name: string, cron: string, tz: string, fn: (firedAt: Date, tx: Tx) => Promise<void>): void;
function pickSample(decisionIds: string[], seed: string): string[]; // max(1, ceil(5%)), [] for none
auditSampling.draw(day: string /* YYYY-MM-DD, Asia/Dhaka */): Promise<number>;
auditSampling.review(staff, sampleId, { agree: boolean; reason; reinstate?: boolean }): Promise<Result<void>>;
```
Cron `'15 0 * * *'`, `Asia/Dhaka`, draws the previous day.

- [ ] **Step 1: Failing tests:** 100 ids → 5; 1 id → 1; 0 → 0; same seed → same sample; `draw` twice adds nothing; only `actor_type = 'system'` advance and decline decisions are eligible; grouped per job and stage; review screen is blind; disagree on a decline with `reinstate` overturns; disagree on an advance changes no status; the cron fires once per tick with two workers.
- [ ] **Step 2:** FAIL. **Step 3:** Implement with pg-boss `schedule`. Check the app role's grants on `pgboss.schedule`; add a migration if needed.
- [ ] **Step 4:** PASS. **Step 5:** Commit `feat(oversight): daily blind audit sample`.

### Task 13: Automatic-decline pause

**Files:** Create `src/modules/trust/{index.ts,domain/pause.ts,application/pauses.ts,infrastructure/schema.ts}`, tests, migration `trust.decline_pauses` (partial unique on `(job_posting_id, stage) WHERE lifted_at IS NULL`), routes `staff/jobs/[id]/pauses`, `…/[pauseId]/lift`, staff banner. Modify `screen.ts` and `assessment/application/score.ts`.

**Produces:**
```ts
function shouldPause(samples: { agree: boolean }[]): boolean; // length >= 20 && agreement < 0.85
pauses.isActive(tx, jobPostingId, stage: 'screening' | 'assessment'): Promise<boolean>;
pauses.trigger(tx, { jobPostingId, stage, reason: 'audit_agreement' | 'adverse_impact', metric }): Promise<void>;
pauses.lift(admin, pauseId, reason): Promise<Result<void>>;
```

- [ ] **Step 1: Failing tests (UNIT-PAUSE, INT-PAUSE-01):** 19 samples never pause; 17/20 agreeing does not, 16/20 does; while paused a would-be decline (rules or AI) lands in review with `review_reason = 'decline_paused'` and an advance still advances; lift needs `hr_admin` and a reason, a recruiter is refused; after lift, declines are automatic again and old samples do not re-trigger (D6); pause and lift are in the audit chain.
- [ ] **Step 2:** FAIL. **Step 3:** Implement; `audit-sampling.review` calls `trigger` through an injected function (pipeline must not import trust internals). **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(trust): pause automatic declines when audit agreement drops`.

### Task 14: Eval plumbing, security checks, docs

**Files:** Create `eval/{written,voice,feedback,counterfactual,injection}/v1/`, runner cases. Modify `docs/05-security-threat-model.md`, `docs/01-prd.md` §11, `docs/README.md`, this roadmap, `README.md`.

- [ ] **Step 1:** Datasets of the sizes in 04 §7 for EVAL-CF, EVAL-INJECT, EVAL-WRITTEN and EVAL-FEEDBACK, run against the fake provider in CI. They prove plumbing only; no model is approved by them, and shadow mode stays on (D7).
- [ ] **Step 2:** One test that walks every new candidate and staff route unauthenticated and as the wrong user.
- [ ] **Step 3:** Full run: `pnpm format:check && pnpm lint && pnpm depcruise && pnpm typecheck && pnpm test && pnpm test:int && pnpm build && pnpm test:e2e`.
- [ ] **Step 4:** Update the threat-model statuses (only with the test named as evidence) and the requirement traceability table.
- [ ] **Step 5:** Commit `docs: Plan 2 traceability, threat model and eval plumbing`.

---

## Requirement coverage

| Requirement | Task | Requirement | Task |
|---|---|---|---|
| ASM-01 | 3 | ASM-07 | 1, 8 |
| ASM-02 | 1, 2, 3, 4 | ASM-08 | 3, 4 |
| ASM-03 | 3, 4, 8 | DEC-03 | 12 |
| ASM-04 | 5, 6, 7 | DEC-04 | 11 |
| ASM-05 | 2, 8, 14 | DEC-07 | 13 (fairness trigger: Plan 5, D4) |
| ASM-06 | 9 | FBK-01..03 | 10 |

## Not in this plan

Practice mode (Plan 4); viva booking (Plan 3); fairness monitor and dashboard (Plan 5); retention deletion of answers and audio (no plan covers it yet, so it needs a home before real data); the child-process memory limit for CV text extraction (needed before real uploads, independent of this plan).

## Suggested delivery

Three pull requests: **A** Tasks 1–4 (timers and stages 1–2); **B** Tasks 5–9 (voice, scoring, HR review), after which the assessment works end to end; **C** Tasks 10–14 (feedback, oversight, docs). Nobody can finish an assessment until B is merged, and automated declines should stay in shadow until C is.
