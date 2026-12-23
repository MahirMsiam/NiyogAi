# 01 — Product Requirements Document: Niyog AI

| | |
|---|---|
| Status | Draft for review |
| Date | 2026-11-27 |
| Source | `Proposal Niyog AI – AI-Powered Hiring for SMC.md` + product conversation |
| Next documents | 02 Design System → 03 Architecture & ADRs → 04 AI Agent Spec |

## 1. Vision and problem

**Vision.** *A fair chance for every candidate, not just the connected ones.* Niyog AI (নিয়োগ) takes a job vacancy from the career page to a confirmed new employee in one connected system, in Bangla and English. AI runs the high-volume early rounds. People make the final picks, and every decision leaves a record that can't be quietly changed.

**Problems it solves** (from the proposal, generalised beyond one employer):

| # | Problem | How Niyog answers it |
|---|---|---|
| P1 | Bulk hiring screened by hand; slow first rounds that need venues and marking | AI screening plus three online AI-scored stages, taken from any phone |
| P2 | Candidates outside the capital travel far, and many never hear back | Phone-first online rounds; **every** candidate gets a result and feedback |
| P3 | A widespread belief that jobs go to the connected (*tadbir*) and to big-name universities | **Blind merit scoring**, a **tamper-evident decision record**, and a **live fairness monitor** |
| P4 | Rejection teaches the candidate nothing | **Rejection becomes a growth plan**, plus a **free practice interview** for any job seeker |
| P5 | Paperwork after selection; new hires leave in the first months | Automatic offer and onboarding info; a **90-day assistant** with check-ins and early-exit warnings |
| P6 | No hiring measures | One dashboard: funnel, time-to-shortlist, time-to-offer, fairness, AI-vs-HR agreement |

**What makes it different.** Generic AI hiring tools optimise for employer speed. Niyog is built around provable fairness for the candidate. AI only ever sees blind data, every decision is in a hash-chained log, overrides are visible, and nobody leaves without feedback.

**Value proposition.** Employers get hires in days, not weeks, with defensible decisions. Candidates get a fair, free, phone-friendly process and something useful even when they lose.

## 2. Scope of this release

This is a **standalone demo product running on synthetic seed data**. It isn't built for any one employer. A fictional company, *Shapla Pharma Ltd.*, is seeded. A real employer later gets its own deployment with its data imported and its systems connected through the adapters (see 03 Architecture, ADR-012).

**Hard constraint: running cost of $0.** Everything runs on free tiers or locally (see ADR-006 and ADR-011). That limits throughput (§8, R1). Lifting the limit means changing configuration, not code.

## 3. Users and personas

| Persona | Who | Needs | Device / context |
|---|---|---|---|
| **Candidate: Rahim** | 24, pharmacy graduate from a district town, no connections | Apply easily, get a fair test, know where he stands, learn why if rejected | Low-cost Android, patchy mobile data, more comfortable in Bangla |
| **Job seeker (practice): Tania** | Final-year student, not applying yet | Practise an interview in Bangla for free | Phone |
| **HR recruiter: Nusrat** | Runs hiring cycles | Publish jobs, see the funnel, review only borderline cases, schedule vivas | Laptop |
| **HR admin: Kamal** | Owns rules, thresholds, templates, the knowledge base | Configure jobs and rubrics, approve offers, audit fairness | Laptop |
| **Panel member: Dr. Hasan** | Manager on the viva board | A brief on each candidate, a scoring sheet, record a decision | Laptop / tablet |
| **New employee: Rahim (hired)** | Field officer in his first 90 days | Answers about policies at his level, joining info, someone noticing if he struggles | Phone |
| **Supervisor** | New hire's line manager | Early warning if a new hire may leave | Email |
| **System admin** | Runs the deployment | Health, users, audit-chain verification | Laptop |

## 4. User journeys

**J1 — Candidate, application to onboarding (the core journey)**
1. Opens the career page, browses published jobs, opens one.
2. Applies: email OTP sign-in (this creates the candidate account), a short eligibility form, CV upload, consent to AI use and data retention.
3. **Level 1 — AI screening.** Rule-based eligibility check, then AI skills-fit scoring on a *blind* CV. Result: advance, borderline (to a blind HR review) or decline.
4. If advanced: an email invites them to round one, and the candidate portal unlocks the assessment.
5. **Level 2 — three online stages, all AI-scored:**
   - Stage 1: role knowledge test (multiple choice, auto-marked, timed).
   - Stage 2: written situation task (two short scenarios, AI-scored on the rubric).
   - Stage 3: voice interview (five fixed questions, spoken answers in Bangla or English, transcribed and AI-scored on content only).
6. A combined, weighted, blind score sorts the candidate into advance, borderline or decline.
7. If advanced: an email invites them to the onsite viva, and they book their own slot.
8. **Viva:** the human panel interviews, scores on a sheet, and records *selected* or *not selected*.
9. If selected: HR approves an offer within the salary band. The candidate accepts in the portal.
10. Onboarding email with everything they need: joining date, place, reporting manager, documents to bring and upload, day-one checklist.
11. The assistant upgrades to **employee mode** at their access level. Check-ins at days 7, 30, 60 and 90.

At every step: the **AI assistant** answers questions. Every candidate who is declined at any stage gets **feedback and a growth plan**, and may **request a human review** of an automated decline.

**J2 — HR cycle.** Create or publish a job (from a template) → watch the funnel → clear the borderline queue and the 5% audit sample (blind) → open viva slots → see panel results → approve offers → see the dashboard and fairness monitor.

**J3 — Panel.** See the day's vivas → open a candidate brief (assessment summary) → interview → score → record a decision with a reason.

**J4 — Practice.** Any signed-in user starts a mock voice interview for a role family → answers three questions → gets feedback. Nothing is stored against any job application.

**J5 — New hire, 90 days.** Asks the assistant about leave, allowances and conduct, getting answers only from documents at their level → answers short check-ins → a supervisor is alerted when the risk signal is high, and the employee is told that this happens.

## 5. Functional requirements

Priorities: **P0** = this release, **P1** = next release, **P2** = later. Every requirement is traced in §11.

### 5.1 Career portal and application (CAR, APP)

| ID | Requirement | P | Acceptance criteria |
|---|---|---|---|
| CAR-01 | Public career page lists published jobs with title, location, vacancies and deadline, in Bangla and English | P0 | Only `published` jobs with `closes_at` in the future appear; language toggle switches all UI text; page works without sign-in |
| CAR-02 | Job detail page shows the description, eligibility, the selection process (all stages, and that AI is used) and the deadline | P0 | The process section names every stage and states that AI scores levels 1–2 and people decide at the viva |
| APP-01 | Passwordless sign-in by email one-time code | P0 | Code is 6 digits and valid 10 min; max 5 attempts per code; max 5 codes per email per hour; same response whether or not the email exists |
| APP-02 | Application form: eligibility fields (education level, subject, passing year, years of experience), district, gender (optional, used only for fairness statistics), university (district and university are also used for fairness statistics), phone, CV upload | P0 | Server-side validation on every field; CV is PDF or DOCX, ≤ 5 MB, content-type verified by file signature |
| APP-03 | Explicit consent to AI-assisted assessment and to retention for N days, with the consent version stored | P0 | Can't submit without consent; consent text version and timestamp stored |
| APP-04 | One application per candidate per job | P0 | A second submit returns the existing application (idempotent), not a duplicate |
| APP-05 | Candidate portal shows each application's current stage, next action, deadlines and messages | P0 | Status matches the pipeline state; no internal scores of other candidates are ever shown |
| APP-06 | Candidate can withdraw | P1 | Withdrawal is final, logged, and stops all further emails |

### 5.2 Level 1 — AI screening (SCR)

| ID | Requirement | P | Acceptance criteria |
|---|---|---|---|
| SCR-01 | Deterministic eligibility check of form answers against the job's rules (minimum education, allowed subjects, minimum experience) | P0 | Same input → same result; each failed rule is named in the result |
| SCR-02 | CV text extracted from PDF or DOCX | P0 | If no text is extracted (e.g. a scanned image), the application is flagged `needs_text_cv`, the candidate is emailed to re-upload, and it never auto-declines |
| SCR-03 | **Blind redaction** before any AI sees the CV: name, email, phone, NID-like numbers, address, district, university, gender markers and honorifics (English and Bangla) | P0 | Redaction test set: ≥ 98% of seeded PII tokens removed; the redacted text is stored separately and used for every AI call |
| SCR-04 | AI skills-fit score (0–100) against the job rubric with reasons, each quoting evidence from the redacted CV | P0 | Output validated against a schema; every reason has an evidence quote found in the redacted CV text |
| SCR-05 | Banding: ineligible → decline; otherwise fit score ≥ advance threshold → advance; between thresholds → borderline; below → decline. Thresholds are set per job | P0 | Thresholds are read from the job config; the band is computed by code, not by the AI |
| SCR-06 | Prompt-injection guard: CV text is treated as data; instruction-like content is flagged | P0 | On the injection test set, the score moves ≤ 5 points vs the clean CV, and the flag is set on ≥ 90% |
| SCR-07 | Result within 24 h of submission (target 15 min when AI quota is available) | P0 | Measured from `submitted_at` to `screening_completed_at` |

### 5.3 Level 2 — online assessment (ASM)

| ID | Requirement | P | Acceptance criteria |
|---|---|---|---|
| ASM-01 | Invitation email plus a portal unlock; the assessment window closes N days after invitation (per job, default 5) | P0 | Expired attempts can't start; one reminder 24 h before close |
| ASM-02 | **Stage 1 knowledge test:** 15 questions drawn at random from a role bank (≥ 45 questions), 20-min timer, auto-marked | P0 | Each candidate gets a random draw balanced by topic; the timer is enforced server-side; the answer key never reaches the browser |
| ASM-03 | **Stage 2 situation task:** 2 scenarios, ≤ 300 words each, 25-min timer, AI-scored per rubric criterion with evidence | P0 | Paste events and tab switches are recorded as integrity flags (shown to HR, never used to auto-decline) |
| ASM-04 | **Stage 3 voice interview:** 5 fixed questions per role, the same for every candidate; each is read aloud (browser voice) and shown as text; the candidate records a spoken answer ≤ 2 min and may re-record before submitting that answer | P0 | Audio is recorded on the device and uploaded per answer (works on weak connections: retry upload without re-recording) |
| ASM-05 | Answers transcribed (Bangla/English) and AI-scored on **content only**; accent, dialect, voice and grammar are not scoring criteria | P0 | Scoring prompt and rubric contain no accent or fluency criterion; counterfactual test passes (§ADR-008) |
| ASM-06 | Accommodation: a candidate can ask for a written alternative to the voice stage; HR approves or rejects | P0 | Approved candidates get typed-answer input for stage 3, scored by the same rubric |
| ASM-07 | Combined score = weighted stage scores (weights per job, default 30/30/40); banding as in SCR-05 with the job's assessment thresholds | P0 | Computed by code; breakdown stored |
| ASM-08 | Resume after disconnect within the stage timer | P0 | Reloading the page continues the same attempt with saved answers |

### 5.4 Human decisions, review and audit (DEC)

| ID | Requirement | P | Acceptance criteria |
|---|---|---|---|
| DEC-01 | Borderline queue for HR, shown **blind** (redacted CV, answers, scores, reasons) | P0 | No name, university, district or gender visible in the queue or review screen |
| DEC-02 | HR decision on a borderline case: advance or decline, with a mandatory reason | P0 | Can't submit without a reason (≥ 10 chars); logged |
| DEC-03 | Random 5% audit sample of automatic advance and decline decisions, drawn daily from the previous day's automatic decisions per job and stage, reviewed blind; reviewer marks agree/disagree. Sampling never delays the candidate's result email. A *disagree* on an automatic **decline** lets HR reinstate the candidate (same path as DEC-04); a *disagree* on an **advance** is recorded for metrics only, and the candidate keeps their place | P0 | Sampling is reproducible (seeded by job + stage + date); at least 1 sample per job-stage-day when there were any automatic decisions; agreement rate is shown on the dashboard |
| DEC-04 | Candidate can request a human review of any **automated** decline within 7 days | P0 | Request goes to the HR queue; HR outcome is final and emailed; logged |
| DEC-05 | Only a human can set *selected* or *not selected* after the viva, and approve or send an offer | P0 | API rejects these transitions from a system actor; covered by an authorization test |
| DEC-06 | Override visibility: any human decision that differs from an AI *advance* or *decline* band is marked an *override* with its reason, visible to HR admin. Deciding a *borderline* case is not an override | P0 | Override list filterable on the dashboard |
| DEC-07 | **Automatic-decline pause:** for a job and stage, automatic declines stop (every would-be decline goes to the HR review queue instead) when audit agreement falls below 85% over ≥ 20 samples, or the fairness monitor finds two groups, each with n ≥ 10, with an adverse-impact ratio below 0.8 and a gap of at least 3 standard errors (TRU-05; owner decision 2026-12-23). HR admin can lift the pause with a reason | P0 | Pause and lift are both logged; the dashboard shows the pause and why |

### 5.5 Feedback and growth (FBK)

| ID | Requirement | P | Acceptance criteria |
|---|---|---|---|
| FBK-01 | Every candidate declined at Level 1 or Level 2 (`declined` state) gets AI-written feedback within 24 h: their stage score band, the strongest and weakest rubric areas, and 3 concrete improvement actions | P0 | 100% of `declined` applications have a feedback report; report never reveals answer keys, question-bank items or other candidates' data |
| FBK-02 | Growth plan: suggested practice (link to practice mode) and topic areas to study | P0 | Included in the feedback report |
| FBK-03 | Feedback in the candidate's chosen language | P0 | Language matches the candidate's profile preference |
| FBK-05 | Candidates `not_selected` after the viva get a respectful template report built from the panel's averaged rubric ratings (strong / ok / to improve per criterion), with no panel free-text comments. `lapsed` candidates get a notice of what was missed; `offer_declined` and `withdrawn` get no report | P0 | Report content comes only from rubric ratings; no names of panel members |
| FBK-04 | Talent pool: declined-but-strong and borderline candidates may opt in and be matched to future openings | P1 | Matching runs when a job is published; invite email only to opted-in candidates |

### 5.6 Viva scheduling and panel (VIV)

| ID | Requirement | P | Acceptance criteria |
|---|---|---|---|
| VIV-01 | HR creates viva slots (time, location, room, panel members) | P0 | Overlapping slots for the same panel member are rejected |
| VIV-02 | Advanced candidate books one slot themselves; can reschedule once up to 24 h before | P0 | A slot can't be double-booked under concurrent requests (DB uniqueness); confirmation email with a calendar (.ics) attachment |
| VIV-03 | Reminder emails 24 h before to the candidate and panel | P0 | Sent once (idempotent job) |
| VIV-04 | Panel scoring sheet with rubric criteria, comment and recommendation per panel member | P0 | Each panel member scores independently; scores are hidden from other panel members until they submit their own |
| VIV-05 | The slot's panel chair (one panel member chosen by HR when creating the slot) or an HR user records *selected* / *not selected* with a reason, after every panel member has submitted scores | P0 | See DEC-05; only the chair or HR can record the outcome |
| VIV-06 | AI panel brief: a one-page summary of assessment strengths and gaps with suggested follow-up questions | P1 | Brief uses scores and evidence only |

### 5.7 Offer and onboarding (ONB)

| ID | Requirement | P | Acceptance criteria |
|---|---|---|---|
| ONB-01 | HR drafts an offer: salary (validated against the position's band), joining date, location, reporting manager; HR admin approves | P0 | Salary outside the band is rejected; approval by a different user than the drafter |
| ONB-02 | Offer letter rendered from the company template in the portal (printable / save as PDF); candidate accepts by typing their full name | P0 | Acceptance stores name, timestamp, IP and letter version; offer expires after N days (default 7) |
| ONB-03 | On acceptance: onboarding email with joining info, required documents and a day-one checklist; an employee record is created at the position's access level | P0 | Email sent once; the employee record's access level comes from the position |
| ONB-04 | Document upload checklist (NID, certificates) with a verification adapter; demo uses a fake verifier, and only mismatches go to HR | P0 | Adapter interface allows a real verifier later without code changes elsewhere |
| ONB-05 | Check-ins at days 7, 30, 60, 90: 3–4 short questions; a rule-based risk score; supervisor alerted at high risk; employee told in advance that this happens | P0 | Alert only above the configured threshold; each check-in sent once |
| ONB-06 | Export the employee record to an HRIS/ERP adapter (no-op in demo) | P2 | Adapter interface exists |

### 5.8 AI assistant (AST)

| ID | Requirement | P | Acceptance criteria |
|---|---|---|---|
| AST-01 | Chat assistant available on the career page (public mode), in the candidate portal (candidate mode) and after hire (employee mode), in Bangla and English | P0 | Mode is set by the server from the session, never by the client |
| AST-02 | Answers are grounded in the knowledge base, with sources shown; says "I don't know" and offers to contact HR when no source is found | P0 | Every factual answer cites ≥ 1 source the user is allowed to see |
| AST-03 | **Level-based access:** every knowledge document has a minimum access level; retrieval filters by the user's level on the server **before** the AI sees any text | P0 | Automated test: a level-2 user can never receive a chunk from a level-4 document, even with adversarial prompts |
| AST-04 | Candidate mode can answer "what's my status?" using a read-only tool scoped to the signed-in candidate's own applications | P0 | Tool takes no candidate ID from the model; it uses the session's identity |
| AST-05 | The assistant can't change any state (no apply, decide, schedule or score) | P0 | Assistant has no write tools |
| AST-06 | Employee mode unlocks on offer acceptance at the position's level for the first 90 days, then continues as a normal employee assistant | P0 | Level changes take effect on the next message |
| AST-07 | "Ask HR" handoff: the user sends a question to the HR inbox from the chat | P1 | HR sees it in a queue; reply is emailed |

### 5.9 Practice mode (PRC)

| ID | Requirement | P | Acceptance criteria |
|---|---|---|---|
| PRC-01 | Any signed-in user can run a mock voice interview (3 questions from a practice bank, not the live bank) and get feedback | P0 | Practice questions are a separate bank; nothing is linked to any application or visible to HR as an individual record |
| PRC-02 | Fair use: 2 practice sessions per user per day; a global daily cap protects the AI quota | P0 | Over the cap → friendly message to try tomorrow |

### 5.10 Trust: audit log and fairness (TRU)

| ID | Requirement | P | Acceptance criteria |
|---|---|---|---|
| TRU-01 | **Tamper-evident audit log**: every state change, score, decision, override, configuration change and data export is appended with the hash of the previous entry | P0 | The application's DB role has no UPDATE or DELETE on the log; a "verify chain" check detects any modified row in a test |
| TRU-02 | Audit entries hold IDs and non-sensitive data, not raw PII | P0 | Reviewed in a test on entry payloads |
| TRU-03 | **Fairness monitor:** pass rates per stage by gender (female / male / other / not stated), home division (the 8 divisions of Bangladesh, from the district) and university type (public, private, National University–affiliated college, foreign/other); adverse-impact ratio (group rate ÷ highest group rate) with a warning below 0.8. The district→division and university→type mappings are seeded tables that HR admin can edit | P0 | Groups with fewer than 10 candidates are shown as "too few to compare" |
| TRU-05 | Every ratio below 0.8 warns. Automatic declines on a job and stage pause (DEC-07) only when a pair of groups of 10 or more is below 0.8 and the gap is at least 3 standard errors (owner decision 2026-12-23) | P0 | Covered by INT-PAUSE-01 |
| TRU-04 | Every AI score stores model, provider, prompt version and inputs hash | P0 | Present on every score row |

### 5.11 Jobs and configuration (JOB)

| ID | Requirement | P | Acceptance criteria |
|---|---|---|---|
| JOB-01 | An HR recruiter creates and edits a job from a template: position, description (bn/en), location, vacancies, deadlines, question set. **Only HR admin** sets or changes eligibility rules, rubric, stage weights and thresholds (defaults from the template: advance at ≥ 70, borderline 65–69, decline below 65). Eligibility rule types: minimum education level, allowed subjects, minimum experience years, and a maximum age **only if the circular states one** | P0 | Can't publish without all required config; HR admin approval needed to publish; published jobs' rules are versioned and locked once the first application arrives |
| JOB-02 | Positions with grade, salary band and access level | P0 | Seeded; editable by HR admin |
| JOB-03 | Knowledge base management: upload or edit documents, set the access level, publish | P0 | Republishing re-indexes; unpublished documents are never retrieved |
| JOB-04 | Question bank management (create, edit, retire questions) | P1 | P0 ships with a seeded bank only |
| JOB-05 | Requisition agent: AI drafts a job description, rubric and voice questions from a short manager request, for HR to edit and approve | P1 | Draft never publishes without HR approval |

### 5.12 Analytics (ANL)

| ID | Requirement | P | Acceptance criteria |
|---|---|---|---|
| ANL-01 | Per job: funnel counts by stage, drop-off, time-to-shortlist, time-to-offer | P0 | Numbers match a reference query on seed data |
| ANL-02 | AI-vs-HR agreement on audit samples; override count; review-request outcomes | P0 | — |
| ANL-03 | Fairness monitor (TRU-03) on the same dashboard | P0 | — |
| ANL-04 | Application source quality (which source produces hires) | P1 | — |
| ANL-05 | Natural-language questions about hiring data in Bangla or English | P2 | — |

### 5.13 Notifications and identity (NTF, IAM)

| ID | Requirement | P | Acceptance criteria |
|---|---|---|---|
| NTF-01 | Transactional emails for every candidate-facing state change, in the candidate's language | P0 | Exactly one email per transition (idempotent); in dev/demo, all email goes to a test inbox unless explicitly configured |
| IAM-01 | Roles: candidate, employee, panel, HR recruiter, HR admin, system admin; least privilege per 03 and ADR-010. HR admin owns rules, thresholds, rubrics, the knowledge base, offer approval and pause lifting. HR recruiter runs jobs, queues, slots and offer drafts. Panel chair is a per-slot assignment, not a role. System admin manages users and operations and can't make hiring decisions | P0 | Authorization matrix tested per endpoint |
| IAM-02 | Staff accounts require TOTP multi-factor sign-in; no default or shared accounts | P0 | Staff can't reach any staff page before MFA enrolment |
| IAM-03 | Data retention: personal data of a non-hired candidate is deleted N days (default 180) after the last job they applied to closes, unless they opted into the talent pool; aggregated statistics are kept | P0 | Scheduled job deletes; audit log keeps IDs only |
| IAM-04 | A candidate can download their data and ask for deletion | P1 | — |

## 6. Out of scope (this release)

- SMS, WhatsApp, bdjobs import, SAP or other ERP writes, real NID and education-board verification, legally qualified e-signature. These are adapters for later, with stand-ins now.
- Self-hosted AI models and in-country hosting. These are required before any **real** candidate data is used (ADR-006).
- Multi-company (multi-tenant) in one deployment.
- OCR for scanned CVs (P2).
- Live video interviews; emotion, face or voice analysis (**never**: anti-goal).
- Native mobile apps (the web app is phone-first instead).
- Payroll, attendance, performance management.

**Anti-goals** (failures even if it "works"): AI makes a final hiring decision; anyone is scored on accent, looks, voice, name, university or district; a candidate leaves without a result; the chatbot leaks information above the user's level; real personal data is sent to a free AI tier.

## 7. Business rules and edge cases

1. A job's rules, rubric, weights and thresholds are frozen once the first application arrives. Later changes create a new version, and existing applications keep the version they started with.
2. Bands are computed by code from scores and thresholds; the AI only produces scores and reasons.
3. Borderline always goes to a human. Decline at levels 1–2 can be automatic. *Not selected* after the viva is always human.
4. If AI quota runs out, jobs wait for the reset; the candidate sees "result within 24 h". Nothing is auto-declined because of an AI failure. After 5 failed attempts, the item goes to the HR queue.
5. Late applications after `closes_at` are rejected by the server.
6. An assessment stage that times out is scored on what was submitted.
7. A candidate whose CV has no extractable text is asked to re-upload; after the deadline, HR decides.
8. A viva no-show is recorded by the panel; HR may offer one reschedule.
9. An offer outside the salary band can't be saved. Offer acceptance after expiry is blocked.
10. A candidate can hold applications to several jobs; each runs independently.
11. Gender, district and university are used **only** for fairness statistics and logistics after the viva stage, never as AI input.
12. Practice mode data is kept 30 days, then deleted.

## 8. Non-functional requirements

Workload assumption for the demo: up to 3 jobs, 500 seeded applications, 50 concurrent users. Live AI throughput is limited by free tiers (R1).

| Attribute | Target | How verified |
|---|---|---|
| Performance | Career and portal pages: LCP ≤ 2.5 s on Lighthouse mobile (simulated slow 4G); non-AI API p95 ≤ 500 ms at 50 concurrent users; voice answer transcription p95 ≤ 30 s | Lighthouse CI; k6 load test |
| Throughput | ≥ 20 live candidates/day end-to-end on free tiers (per candidate ≈ 3–4 LLM calls + 5 transcriptions, ≈ 15k LLM tokens; 04 §8); unlimited by code; raised by switching provider config | Quota-accounting test; load test with fake provider |
| Availability | Demo: best effort, no SLA; free hosting may cold-start (≤ 60 s). Health and readiness endpoints; uptime monitor | Uptime monitor history |
| Reliability | All background jobs idempotent with bounded retries (5, exponential backoff + jitter) and a dead-letter queue → HR; no application stuck in a non-terminal state > 24 h without an alert | Integration tests; stuck-application monitor job |
| Security | OWASP ASVS 4.0 Level 2 for auth, session, access control and input validation; MFA for staff; zero unresolved critical or high findings at release | CI security gates (05 Security) |
| Privacy | Demo data only on free AI tiers; redaction before AI; retention job; consent stored | Tests; ADR-006 |
| Maintainability | TypeScript strict; module boundaries enforced in CI; ≥ 80% line coverage on domain and application layers | CI |
| Accessibility | WCAG 2.2 AA; full keyboard use; a written alternative for the voice stage | axe in Playwright; manual check |
| Cost | $0/month at demo load | Deployment checklist |
| Localisation | Every UI string in Bangla and English; Bangla rendering checked on a low-end Android | i18n completeness test; manual device check |

## 9. Success metrics (product KPIs)

Measurable in the demo on seed data, and the targets for a real pilot:

| KPI | Demo target | Pilot target (later) |
|---|---|---|
| Application → L1 result | ≤ 15 min median with quota | ≤ 24 h for 100% |
| Declined candidates receiving feedback | 100% | 100% |
| AI-vs-human band agreement on the labelled evaluation set / audit sample | ≥ 85% | ≥ 85% |
| Counterfactual fairness: same CV, name/gender/university swapped | score change ≤ 3 points (of 100) on 100% of pairs | same |
| Adverse-impact ratio per group per stage | warning shown if < 0.8 | ≥ 0.8 or investigated |
| Audit chain verification | 100% intact | 100% |
| Level-based assistant leakage on red-team set | 0 leaks | 0 |
| HR time per hire | — | −50% vs the manual baseline |
| Candidate satisfaction (post-process survey) | — | ≥ 4 / 5 |
| 90-day retention of hires | — | better than the previous intake |

## 10. Risks, assumptions, constraints, dependencies

**Risks**

| ID | Risk | Impact | Mitigation |
|---|---|---|---|
| R1 | Free AI tiers are small and change without notice (late-2026 readings: Groq ≈ 1,000 req and 200k tokens/day per model; Gemini Flash ≈ 20 req/day, Flash-Lite ≈ 500) | Throughput, demo failure | Provider-agnostic gateway with a fallback chain and quota accounting; seed data comes pre-scored; local model option (ADR-006) |
| R2 | Open models' Bangla quality is unproven for scoring | Unfair or wrong scores | Labelled Bangla evaluation set before go-live; a model must pass the gates in 04 to be used for scoring |
| R3 | Bangla speech-to-text accuracy (Whisper) | Unfair voice scores | Content-only scoring; transcript shown to HR; written accommodation; a recorded Bangla test set |
| R4 | Free AI tiers may use prompts for training | Privacy | Synthetic data only; a hard rule that real PII needs a paid or self-hosted model |
| R5 | Prompt injection via CVs and answers | Gamed scores | Data/instruction separation, schema output, evidence quotes, injection flag, test set |
| R6 | Redaction misses PII | Bias leaks into AI | Multi-pass redaction, test set, blind audit samples report leaks |
| R7 | Free hosting limits (sleep, RAM, no worker) | Slow demo | Single-process design (worker inside the web process); options in 07 Deployment |
| R8 | Legal fit (Bangladesh Labour Act, Personal Data Protection Ordinance 2025) | Can't be used for real | Legal review before any real deployment; this release uses no real data |
| R9 | Panel members and HR ignore fairness signals | Bias persists | Overrides need reasons and are visible; fairness warnings on the dashboard |

**Confirmed (2026-11-27):** this release is a standalone demo on synthetic data, not an SMC pilot; the running cost must be $0; the three Level 2 stages are a knowledge test, a written situation task and a voice interview; the product focus is "a fair chance".

**Relation to the earlier Phase 2 design** (`docs/Proposal Niyog AI.md`). Adopted from it: the automatic-decline pause (DEC-07), a borderline band 5 points below the cut-off, stated-age eligibility rules, the 7-day human review, and the 5% audit. Deliberately different, and recorded in the ADRs: TypeScript + a deterministic state machine instead of Python + Temporal (ADR-002, ADR-005); five fixed voice questions with no AI follow-ups (ADR-007, for fairness and quota); email only, no WhatsApp/SMS/bdjobs (cost); free hosted models on synthetic data instead of in-country GPU hosting (ADR-006). P1 idea taken from it: apply without a CV by building a profile with the assistant.

**Assumptions** (still to be confirmed by you): email is the only outbound channel; one company per deployment; candidates have an email address; the demo audience is prospective employer clients; development is a solo developer plus AI coding agents.

**Constraints:** $0 running cost; synthetic data only; Windows development machine; no fixed timeline given.

**Dependencies:** free-tier accounts (an AI provider, Postgres host, app host, SMTP), a GitHub repository.

**Decided:** private GitHub repository (2026-11-27; consequences in 07 §3 and RA-02).

**Open questions** (not blocking the documents): the demo timeline and what may slip; who records the Bangla audio evaluation set and labels the evaluation CVs.

## 11. Requirements traceability matrix

Test IDs are defined in 06 Test Strategy. Context names are defined in 03 Architecture.

| Req | Bounded context | Tests | Status |
|---|---|---|---|
| CAR-01..02 | Jobs | E2E-01, UNIT-JOB-* | Planned |
| APP-01 | Identity | INT-IAM-01..03, SEC-AUTH-* | Planned |
| APP-02..04 | Pipeline | UNIT-APP-*, INT-APP-01..04 | Verified (server and API; apply screen is Plan 1 Task 12) |
| DEC-07, TRU-05 | Pipeline / Trust | UNIT-PAUSE-*, UNIT-FAIR, INT-FAIR, INT-PAUSE-01 | Implemented (both triggers: audit agreement and the hourly fairness check; one pause per cause; lift; audit). Tests pass on a developer machine: `trust/domain/pause.test.ts`, `trust/domain/fairness.test.ts`, `trust/fairness.int.test.ts`, `pipeline/audit-sampling.int.test.ts`, `evaluation/screening.int.test.ts` and `evaluation/score.int.test.ts` (a held decline at screening and at assessment). The dashboard and the pause page show the pause and why (`_pause-why.test.ts`, `dashboard/page.test.ts`, `pauses/page.test.ts`, and in CI, in a mobile browser with an active pause, `dashboard.spec.ts`). Not deployed |
| DEC-03 | Pipeline | UNIT-AUDIT-*, INT-AUDIT-SAMPLE-* | Implemented (daily seeded draw, blind review, reinstate); `domain/audit-sample.test.ts`, route authz and `pipeline/audit-sampling.int.test.ts` pass. Not deployed |
| DEC-04 | Pipeline | UNIT-REVIEW-*, INT-REVIEW-* | Implemented (7-day request, HR decision, email); `domain/review-request.test.ts`, route authz and `pipeline/review-requests.int.test.ts` pass. Not deployed |
| FBK-05 | Scheduling | INT-FBK-05 (B1-B4: `viva-feedback*.int.test.ts`, `viva-feedback-routes.int.test.ts`, `seed/viva.int.test.ts`), E2E-FBK-05 | Built in `scheduling` (`viva_feedback`), Plan 4 PR B. Integration tests: see the Plan 4 status line. E2E-FBK-05 passes in CI. Bangla wording synthetic, not HR-reviewed |
| APP-05 | Pipeline | E2E-01, SEC-IDOR-01 | Planned |
| SCR-01, SCR-05 | Evaluation | UNIT-SCR-ELIG-*, UNIT-BAND-* | Verified (server; shadow mode sends AI results to HR review) |
| SCR-02 | Evaluation | INT-SCR-PARSE-* | Verified (server, generated files; PDF memory limit is a process watch, not a hard cap; re-upload screen is Plan 1 Task 12) |
| SCR-03 | Evaluation | EVAL-REDACT | Planned |
| SCR-04, SCR-06 | Evaluation | EVAL-SCREEN, EVAL-INJECT | Planned |
| SCR-07 | Evaluation | INT-JOB-RETRY-*, PERF-02 | Planned |
| ASM-01..08 | Evaluation | UNIT-ASM-*, INT-ASM-*, E2E-02, EVAL-WRITTEN, EVAL-VOICE, EVAL-CF | Implemented on `feat/assessment` (server, routes, stages 1-2 screens, audio upload, scoring in shadow mode, accommodation). Unit, route-authz and eval-plumbing tests pass; INT-ASM-* (`assessment.int.test.ts`, `score.int.test.ts`) and the browser specs `assessment-written.spec.ts` and `assessment-voice.spec.ts` pass in CI; EVAL-VOICE needs real speakers and EVAL-WRITTEN/EVAL-CF only prove plumbing on the fake provider (D7): NOT VERIFIED with real speakers |
| DEC-01, DEC-02, DEC-05 | Pipeline / Onboarding | UNIT-PIPE-SM-*, SEC-AUTHZ-*, E2E-03 | Implemented. Tests pass on a developer machine: `pipeline/domain/transitions.test.ts`, `pipeline/staff-queue.int.test.ts`, `pipeline/pipeline.int.test.ts`, `staff-review.spec.ts`, and for offer approval `onboarding/drafting.int.test.ts` and `onboarding/guards.int.test.ts`. Not deployed |
| DEC-06 | Pipeline | INT-ANL-02, E2E-ANL | Implemented (override list with job, stage and decision filters, HR admin only). Tests pass on a developer machine: `pipeline/oversight.int.test.ts`, `dashboard.spec.ts`. Not deployed |
| FBK-01..03 | Evaluation | INT-FBK-*, EVAL-FEEDBACK | Implemented (leak-checked bilingual report, template fallback, owner-only read). Leak-check, template and schema unit tests and the route authz test pass; INT-FBK-* (`feedback.int.test.ts`) passes: one report and one email after a screening decline, and the template report when the AI fails. `score.int.test.ts`: the same report and email after an assessment decline. EVAL-FEEDBACK proves plumbing only |
| VIV-01, 02, 04, 05 | Scheduling | UNIT-VIV-*, scheduling and guarantee integration tests, E2E-04 | Verified on 2026-12-19 (server, API, browser; local Postgres, fake email). INT-VIV-CONC-01 was run with 2 concurrent bookings, not 20. Viva rubric is synthetic and not HR-reviewed |
| VIV-03 | Scheduling | timers and bookings integration tests | Verified for the queue and the once-only send with a fake email port; a real SMTP send with the `.ics` attachment was NOT VERIFIED. Panel reminders are English only |
| VIV-06 | Scheduling | none | Not built (P1) |
| ONB-01..03 | Onboarding | `domain/{offer,letter,name}.test.ts`, `drafting.int.test.ts`, `guards.int.test.ts`, `acceptance.int.test.ts`, `expiry.int.test.ts`, `onboarding-schema.int.test.ts`, `guarantees.test.ts` (under `src/modules/onboarding`), `seed/offers.int.test.ts`; E2E-05 | Implemented on `feat/plan-4-offers` (service, guards, routes, pages, seed). Unit and integration tests pass; E2E-05 (`offers.spec.ts`) and `offers-ui.spec.ts` pass in CI; HR has not reviewed the letter or the Bangla; salary unit "BDT per month" is an assumption; `accept_ip` is right only with the correct `TRUSTED_PROXY_HOPS`; concurrency tested with 2 callers; real SMTP not tried |
| ONB-04 | Onboarding | `domain/document.test.ts`, `documents.int.test.ts`, `verifier.int.test.ts`, `document-review.int.test.ts`, `retention.int.test.ts`, `onboarding-schema.int.test.ts`, `infrastructure/fake-verifier.test.ts`, `documents-routes.test.ts`, `seed/offers.int.test.ts`; E2E-ONB-04 (`tests/e2e/documents.spec.ts`) | Implemented on `feat/plan-5-documents`. Unit and integration tests pass; E2E-ONB-04 passes in CI; no real NID or certificate verifier (fake only); HR has not reviewed the wording or the Bangla; the 90-day retention is a proposed default for the owner and HR to confirm; key rotation is not built |
| ONB-05 | Onboarding | `domain/checkin.test.ts`, `checkins.int.test.ts`, `onboarding-schema.int.test.ts`, `jobs/domain/config.test.ts`, `jobs.int.test.ts`, `check-ins-routes.test.ts`, `ui/checkins-messages.test.ts`, `seed/offers.int.test.ts`; E2E-ONB-05 (`tests/e2e/checkins.spec.ts`) | Implemented on `feat/plan-5-checkins`. Unit and integration tests pass; E2E-ONB-05 passes in CI; the thresholds (2.5, 3.5, stay answer at most 2) and the four questions are proposed defaults, not validated with real data; the real clock timing of the delayed events was not observed; HR has not reviewed the wording or the Bangla; the manager gets the alert in the employee's language (no language on file); real SMTP not tried |
| AST-01..06 | Assistant | UNIT-AST-FILTER-*, INT-AST-*, EVAL-LEAK, EVAL-GROUND | Planned |
| PRC-01..02 | Assistant | INT-PRC-*, E2E-06 | Planned |
| TRU-04 | Evaluation | INT-SCR-*, INT-ASM-* | Implemented: screening rows hold all four values, assessment attempts hold them in `score_meta`. `evaluation/screening.int.test.ts` and `evaluation/score.int.test.ts` check all four, and that the hash is the hash of the text sent to the model. Not deployed |
| TRU-01, TRU-02 | Trust | UNIT-AUDIT-*, INT-AUDIT-TAMPER-01, INT-PAUSE-01, INT-MAP | Implemented. Tests pass on a developer machine: `shared/audit/audit.int.test.ts`; the fairness pause entry holds no group (`trust/fairness.int.test.ts`); a mapping entry holds the district or row id with the old and new group, but no typed name and no candidate (`trust/groups.int.test.ts`). The audit entries of a new application hold no name, email or phone (`pipeline/pipeline.int.test.ts`). `shared/audit/coverage.test.ts` lists every file under `src/modules` that writes without an audit entry (by file, not by statement) and requires every audited action to be named in an integration test. Setting up and confirming an authenticator on the website is logged without the secret (`identity/identity.int.test.ts`), and so is a check-in recorded as missed because its event arrived late (`onboarding/checkins.int.test.ts`). That no write is missed inside a file that already audits: NOT VERIFIED. The product has no data export. Not deployed |
| TRU-03 | Trust | UNIT-FAIR, INT-FAIR, INT-MAP, E2E-ANL | Implemented (calculation, HR admin screen, mapping editor). Tests pass on a developer machine: `trust/domain/fairness.test.ts`, `trust/fairness.int.test.ts`, `trust/groups.int.test.ts`, `dashboard.spec.ts`. The seeded university types are NOT VERIFIED by HR. Not deployed |
| JOB-01..03 | Jobs / Assistant | UNIT-JOB-*, INT-KB-* | Planned |
| ANL-01..03 | Trust / Pipeline | INT-ANL-01, INT-ANL-02, UNIT-FAIR, E2E-ANL | Implemented (`/staff/dashboard`). Tests pass on a developer machine: `trust/analytics.int.test.ts` (against a reference query on seed data), `pipeline/oversight.int.test.ts`, `dashboard.spec.ts`. Not deployed |
| NTF-01 | Notifications | INT-NTF-* | Planned |
| IAM-01..03 | Identity / Trust | SEC-AUTHZ-MATRIX, INT-RET-01 | Planned |
