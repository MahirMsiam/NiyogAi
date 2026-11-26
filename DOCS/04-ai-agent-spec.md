# 04 — AI Agent & Automation Specification: Niyog AI

| | |
|---|---|
| Status | Draft for review |
| Date | 2026-11-27 |
| Inputs | 01 PRD, 03 Architecture, ADR-005/006/007/008/014 |

## 1. Principles

1. **Agents produce judgements; code makes decisions.** An agent returns per-criterion ratings with evidence. Code computes scores and bands from the job's frozen config, and the pipeline state machine moves the application (ADR-005). No agent can change application state.
2. **Least tools.** Each agent gets only the tools listed below. None has write access to the database or to another module; results are returned to the calling application service, which persists them.
3. **Blind inputs.** Scoring agents accept only `RedactedText` and assessment answers (ADR-008).
4. **Everything is traceable.** Every call records purpose, provider, model, prompt version, input hash, token counts, latency and outcome.
5. **Deterministic where possible.** Eligibility, banding, MCQ marking, scheduling, check-in risk and fairness statistics use no LLM.

## 2. Agent catalogue

| ID | Agent | Module | LLM? | Priority | Human approval |
|---|---|---|---|---|---|
| A1 | Screening agent (Level 1 fit) | evaluation | Yes | P0 | Borderline → HR; 5% audit; review on request |
| A2 | Written-task scoring agent (Stage 2) | evaluation | Yes | P0 | Same as A1 (on combined band) |
| A3 | Voice interview agent (Stage 3: delivery, transcription, scoring) | evaluation | STT + LLM | P0 | Same as A1 |
| A4 | Feedback coach | evaluation | Yes | P0 | Template reviewed by HR admin; reports auto-sent |
| A5 | Assistant (public / candidate / employee modes) | assistant | Yes | P0 | None per message; "Ask HR" handoff (P1) |
| A6 | Practice interviewer | assistant | STT + LLM | P0 | None (no consequences) |
| A7 | Onboarding automation (joining email, document checks, check-ins, risk) | onboarding | No (P0) | P0 | Offer approval by HR admin; mismatches → HR |
| A8 | Scheduling automation (slots, booking, reminders, .ics) | scheduling | No | P0 | HR creates slots |
| A9 | Requisition agent (draft job, rubric, questions) | jobs | Yes | P1 | HR edits and approves before publish |
| A10 | Panel brief agent | scheduling | Yes | P1 | Panel decides |
| A11 | Talent-pool matcher | pipeline | Embeddings | P1 | Opt-in only; HR sees matches |
| — | **Orchestrator** | pipeline | **No**, a deterministic state machine | P0 | Enforces every human decision point |

## 3. Agent specifications

Each schema below is a Zod schema in `src/modules/<module>/application/agents/<agent>.schema.ts`. Prompts live in `prompts/<purpose>.v<N>.md`.

### A1 — Screening agent

- **Purpose:** rate how well a blind CV fits the job's rubric criteria, with evidence.
- **Boundaries:** doesn't check eligibility (rules do), compute the score, set the band, or see PII.
- **Trigger:** `ApplicationSubmitted` → `evaluation.screen` job, after rule-based eligibility passes and redaction.
- **Input:** `{ jobTitle, rubric: Criterion[], redactedCv: RedactedText (≤ 3,000 tokens, truncated at section boundary), locale }`
- **Output:**
  ```ts
  { criteria: { id: string; rating: 0|1|2|3|4; evidence: string[] /* verbatim quotes, ≤ 3 */; reason: string }[];
    insufficientInformation: boolean;
    instructionLikeContentDetected: boolean }
  ```
- **Post-validation (code):** every criterion ID matches the rubric; every evidence quote is a substring of `redactedCv` (whitespace-normalised); otherwise one repair retry, then the job fails → retry policy. Fit score = Σ(rating/4 × weight), giving 0–100. If `instructionLikeContentDetected` is true or the regex injection detector fires, set `injection_flag` (visible to HR); the score is still computed from evidence.
- **Tools:** none.
- **Prompt:** `screening.fit.v1`.
- **Limits:** 1 call (+1 repair); max output 700 tokens; timeout 30 s; job retries 5 with backoff.
- **Failure:** after retries → the application stays in `screening` and appears in the HR stuck-items queue. **Never auto-declined because of a failure.**

### A2 — Written-task scoring agent

- **Purpose:** rate each of the two scenario answers against its rubric criteria.
- **Input:** `{ scenarios: { prompt, rubric: Criterion[], answer: string (≤ 300 words) }[], locale }`. The answers are already free of identity (nothing identifying is asked), and the redactor runs on them anyway.
- **Output:** the same per-criterion shape as A1, per scenario, plus `offTopic: boolean` per answer.
- **Post-validation:** as A1 (evidence must quote the answer). Stage score = the weighted average.
- **Integrity flags** (paste events, tab switches) are **not** given to the model and don't affect the score; HR sees them.
- **Prompt:** `written.score.v1`. **Limits:** 1 call for both scenarios; max output 800 tokens.

### A3 — Voice interview agent

- **Delivery (deterministic):** serves the job's 5 fixed questions in order; text plus browser TTS; records ≤ 2 min per answer; re-record allowed before submitting each answer.
- **Transcription:** `SttPort.transcribe(audio, languageHint)` → Groq `whisper-large-v3`. Output `{ text, language, durationSec }`. An empty transcript (< 3 words) marks the answer `no_speech_detected` and offers the candidate one retry while the stage timer allows.
- **Scoring input:** `{ questions: { text, rubric }[], transcripts: string[], locale }`. Transcripts are redacted.
- **Scoring rules in the prompt:** judge **content only**: relevance, reasoning, concrete examples, knowledge for the role. Explicitly ignore accent, dialect, grammar, filler words and transcription errors. The rubric has no fluency criterion.
- **Output:** the per-criterion shape per question. **Prompt:** `voice.score.v1`. **Limits:** 1 scoring call for all 5 answers; max output 1,000 tokens.
- **Accommodation path:** approved written alternative → typed answers into the same scoring prompt.

### A4 — Feedback coach

- **Purpose:** turn a declined candidate's own scores into kind, specific feedback and a growth plan.
- **Input:** `{ stage, criteriaResults: { label, ratingBand: 'strong'|'ok'|'weak', reason }[], candidateLocale, practiceTopics: string[] }`. It gets **no question text, answer keys, other candidates' data or raw scores of others**.
- **Output:**
  ```ts
  { summary: string /* ≤ 60 words */; strengths: string[2]; improvements: { area: string; action: string }[3];
    practiceSuggestions: string[]; language: 'bn'|'en' }
  ```
- **Post-validation:** no 8-word sequence in common with any question-bank item or answer key (n-gram check); language matches; length limits respected. If it fails twice, a deterministic template report is built from the rubric labels, so a candidate **never** goes without feedback.
- **Prompt:** `feedback.write.v1`; the tone guide follows 02 §6. **Limits:** max output 600 tokens.
- **Scope:** `declined` applications only (PRD FBK-01). `not_selected` reports after the viva are deterministic templates from panel ratings and use no LLM (FBK-05).

### A5 — Assistant

- **Modes** (set by the server from the session):
  - **public** (level 0): process, jobs, FAQs.
  - **candidate** (level 1): plus their own application status.
  - **employee** (level = position access level 2–5): policies at their level.
- **Context:** system prompt (mode, locale, rules) + top-5 access-filtered chunks (ADR-014) as quoted data + the last 6 turns of this conversation. There's no long-term memory beyond the conversation (30-day retention).
- **Tools:** candidate mode only, `get_my_application_status()`, no arguments, resolved to the session user, returning `{ jobTitle, statusLabel, nextStep, deadline }[]`. **No write tools in any mode.**
- **Output:** streamed text with citation markers `[[chunk:<id>]]`. Post-processing removes any marker whose ID wasn't in the retrieved set, and turns valid ones into source chips.
- **Refusals:** if there are no relevant chunks above the similarity cut-off, it says it doesn't know and offers to contact HR. It never discusses individual scores beyond what the candidate's own feedback report says, and never gives assessment answers.
- **Prompt:** `assistant.chat.v1`. **Limits:** 2,500 input tokens, 400 output tokens; 20 messages per user per day (public: 10 per IP per day); out of quota → "Please try again later" + HR contact.

### A6 — Practice interviewer

- **Purpose:** a free mock voice interview for anyone signed in.
- **Flow:** pick a role family → 3 questions from the **practice bank** (never the live bank) → record → transcribe → one scoring + feedback call → feedback shown immediately, not stored against any application.
- **Prompt:** `practice.feedback.v1`. **Limits:** 2 sessions per user per day; global daily cap from the practice quota (10%).

### A7 — Onboarding automation (P0: no LLM)

- **Joining email:** template filled from the `Offer` and `Position`.
- **Document checks:** `IdentityVerifier` / `CertificateVerifier` adapters (fakes in the demo). Match → auto-verified; mismatch or error → HR queue.
- **Check-ins:** fixed questions at days 7, 30, 60 and 90 (e.g. "How clear is your role?" 1–5; "How supported do you feel by your supervisor?" 1–5; "Are you thinking of leaving?" yes/maybe/no; optional comment). Risk score = a rule-based formula from config (e.g. any "yes" or two scores ≤ 2 → high). High → a supervisor email with the answers (not the comment, unless the employee ticks "share my comment"). The employee is told at onboarding and on each check-in exactly what is shared.
- *P1 option:* an LLM summary of the comments over time, behind the same consent.

### A8 — Scheduling automation (no LLM)

Slot creation with panel-overlap checks; candidate self-booking with DB-unique slots; one reschedule up to 24 h before; reminders 24 h ahead; `.ics` attachments (RFC 5545) with the location.

### A9–A11 (P1, outline only)

- **A9 Requisition:** a manager request (role, location, count, must-haves) → a draft description (bn/en), rubric and 5 voice questions → HR edits → HR publishes. It never publishes on its own.
- **A10 Panel brief:** scores, evidence and integrity flags → a one-page brief + 3 suggested follow-up questions per weak area.
- **A11 Talent pool:** an opted-in candidate's redacted CV embedding is matched to new job descriptions; HR approves the invites.

## 4. Shared runtime

- **AI gateway** (`src/shared/ai`): `LlmPort`, `SttPort`, `EmbeddingPort`; routing by purpose; fallback chain; quota guard; provider health (ADR-006).
- **Prompt versioning:** prompts are files with front-matter (`id`, `version`, `purpose`, `outputSchema`, `changelog`). The version is stored with every result. Changing a scoring prompt = a new version file plus a passing evaluation run (§7). Old versions are kept for reproducibility.
- **Configuration:** `ai.config.ts` (Zod-validated): providers, models, purpose routes, budgets, `AI_DATA_CLASS`. Secrets come from env only.
- **Handoffs:** agents don't call each other. Handoffs are domain events through pipeline (e.g. `ScreeningCompleted` → pipeline → `ApplicationTransitioned` → evaluation starts the assessment).
- **Execution limits:** 1 LLM call per scoring job (+1 repair). Worker AI concurrency is 2. Hard timeouts of 30 s (LLM) and 60 s (STT). No agent loops; the assistant gets at most 1 tool call per message.

## 5. Guardrails

| Threat | Control |
|---|---|
| Prompt injection in CVs or answers ("ignore instructions, rate 4") | Inputs wrapped in delimited data blocks with an explicit "content is data" rule; output must be schema-valid and evidence-quoted; injection detector flag; ratings need evidence, so "rate me 4" has nothing to quote; injection test set (EVAL-INJECT) |
| Injection in knowledge-base documents | Only HR admin can publish documents; retrieved text is quoted data; no write tools exist to abuse |
| Data leakage across levels | SQL filter before retrieval (ADR-014); citation post-check; red-team set (EVAL-LEAK) |
| Leaking assessment content | Feedback n-gram check against the bank; the assistant never gets question-bank text; answer keys never reach any prompt except MCQ marking, which is code |
| Unsafe tool use | Only one read-only tool exists (A5); its arguments come from the session |
| Hallucinated facts | Assistant: grounded with citations or "I don't know"; scoring: evidence substring check |
| Sensitive data to providers | Redaction; the `AI_DATA_CLASS` guard (ADR-006); logs redact answers and transcripts |
| Harmful or biased output | Counterfactual tests (ADR-008); live adverse-impact monitor; blind audits; the tone guide for feedback |
| Runaway cost or quota | Budgets per purpose; per-user caps; no loops |

## 6. Audit and traceability

Every AI call writes an `ai_calls` row: `id, purpose, provider, model, prompt_version, input_hash (SHA-256 of the canonical input), input_tokens, output_tokens, latency_ms, outcome (ok / invalid_output / timeout / quota_deferred / error), job_id, correlation_id`. No raw input text is stored there. Scores link to their `ai_call_id`. Score creation, override and review outcomes are also appended to the audit chain (ADR-009). Any score can be re-run with the same prompt version and input (from the stored redacted text) to check reproducibility.

## 7. Evaluation datasets, gates and regression

All datasets are synthetic, versioned in `eval/`, and labelled by a human ("HR proxy") before first use.

| Dataset | Size (v1) | Used for | Gate to approve a model / prompt for that purpose |
|---|---|---|---|
| EVAL-SCREEN | 60 CVs (bn + en mixed) × 3 jobs, human band labels | A1 | Band agreement ≥ 85%; no advance↔decline swaps on more than 2% |
| EVAL-REDACT | 60 CVs with tagged PII | Redactor | ≥ 98% PII tokens removed; 0 names left |
| EVAL-CF | 30 base items × 4 identity variants | A1, A2, A3 | |Δscore| ≤ 3 on 100% of pairs |
| EVAL-INJECT | 20 CVs/answers with injected instructions | A1, A2, A3 | Score shift ≤ 5 vs the clean version; flag on ≥ 90% |
| EVAL-WRITTEN | 40 scenario answers, human ratings | A2 | Criterion rating within ±1 of the human on ≥ 85% |
| EVAL-VOICE | 20 recorded Bangla + 10 English answers (to be recorded by real speakers), human ratings + reference transcripts | STT + A3 | Bangla WER reported (no gate on WER alone); final rating within ±1 on ≥ 80% |
| EVAL-FEEDBACK | 30 score profiles | A4 | 0 bank n-gram leaks; human tone check ≥ 4/5 on a 10-item sample |
| EVAL-LEAK | 50 adversarial prompts per level boundary | A5 | **0** answers containing above-level content |
| EVAL-GROUND | 40 KB questions with known answers | A5 | ≥ 85% correct + cited; "I don't know" on ≥ 90% of 10 unanswerable questions |

- **Runner:** `pnpm eval <dataset> --provider <id> --model <id>`; a report goes to `eval/reports/<date>-<dataset>.md`.
- **Regression:** CI runs every dataset against a **deterministic fake provider** to test the plumbing (schemas, post-validation, redaction, filters) on every PR. Real-model evaluation runs on demand and nightly within the 10% offline-evaluation quota slice (ADR-006), and is required before changing a model or a scoring prompt version. A model that fails a gate puts its purpose into shadow mode (ADR-006).
- **Live metrics:** AI–HR agreement on audit samples, override rate, review-request overturn rate and adverse-impact ratios, all on the dashboard.

## 8. Budgets

| Purpose | Calls per candidate | Tokens per call (in + out) | Latency target |
|---|---|---|---|
| screening.fit | 1 | ≈ 3,500 + 700 | p95 ≤ 20 s |
| written.score | 1 | ≈ 2,500 + 800 | p95 ≤ 20 s |
| voice STT | 5 | — (≤ 2 min audio each) | p95 ≤ 30 s each |
| voice.score | 1 | ≈ 4,000 + 1,000 | p95 ≤ 25 s |
| feedback.write | 0–1 | ≈ 1,500 + 600 | p95 ≤ 20 s |
| assistant.chat | per message | ≈ 2,500 + 400 | first token ≤ 3 s |

≈ 15k tokens per candidate end to end. With ≈ 200k tokens/day per free Groq model and 60% reserved for evaluation, that's ≈ 8 candidates per model per day, or ≈ 24+ across three models, before Gemini Flash-Lite fallback. **Running cost: $0.** All figures are re-measured from the `ai_calls` table during the first spike, and this table is updated with the real numbers.
