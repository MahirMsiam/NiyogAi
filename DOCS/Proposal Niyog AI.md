# Niyog AI – SMC Hiring System Design (Phase 2)

Nov 26, 2026 · @leader pavel

Niyog AI (নিয়োগ, "recruitment") is one AI hiring system for SMC. It takes a vacancy from requisition to a confirmed employee, through one workflow and one candidate record. Levels 1 and 2 (application screening and the first-round interview) run fully on AI. People decide at seven checkpoints: approving the requisition, reviewing borderline cases, the panel interview, document flags, signing the offer, and acting on early-exit alerts. This doc is the Phase 2 design; resources and cost follow in Phase 3.

## 1. What Niyog AI is

One system with eight modules that share the same candidate record, rules, audit log and dashboard. Two AI levels are added so that the first two rounds need no recruiter time.

| Module | What it does | AI inside | Who decides |
| --- | --- | --- | --- |
| Requisition agent | Turns a manager's request into the circular, scoring rubric and interview kit, checked against the approved headcount | Language model with SMC's competency list and past circulars | HR head approves |
| **Level 1: AI screening** (new) | Reads every application, applies the circular's stated rules, ranks skills fit, and sends results within 24 hours | CV and chat parsing; rule engine; skills scoring with evidence | Automatic; HR sees the borderline band |
| **Level 2: AI first-round interview** (new) | A role-specific Bangla or English test plus a 15-minute structured voice interview, scored on the rubric | Question bank; Bangla speech-to-text; rubric scoring | Automatic; HR sees the borderline band and appeals |
| Self-scheduling agent | Candidates pick panel slots; the agent books rooms and panelists across sites, sends reminders and rebooks no-shows | Calendar reasoning; WhatsApp, SMS and email | None needed |
| Structured interview copilot | Gives the panel a question kit, transcribes live and summarises answers against the rubric | Speech-to-text; summarisation | Panel scores and selects |
| Automatic document checks | Reads NID and certificates, confirms them with the Election Commission and education boards, flags mismatches | OCR; record matching | HR clears flags only |
| Offer agent | Drafts the Labour Act appointment letter within the approved salary band, sends it for e-signature, answers candidate questions | Document generation; Q&A on policy | HR signs |
| Zero-paper onboarding | Collects e-signatures, issues the ID card request, opens the service book and provident fund, creates the SAP employee record | Workflow automation | None needed |
| 90-day Bangla buddy bot | Welcomes the new hire, answers policy questions, runs check-ins on days 7, 30, 60 and 90, and raises early-exit alerts | Bangla chat; sentiment and risk signals | Supervisor acts on alerts |
| Hiring analytics | Funnel, time-to-fill, cost per hire, source quality and fairness checks, with plain-language questions | Text-to-query over hiring data | HR and leadership |

## 2. End-to-end flow

A candidate moves through ten steps without any paperwork. AI fully runs Levels 1 and 2, the first two rounds, which take most of a recruiter's time today. The panel interview stays human, supported by the copilot.

&#91;embedded content: Niyog AI end-to-end flow · 10 steps, 7 human gates\]

Shaded boxes on the right are where a person must act. The candidate waits at each gate until that approval is recorded.

## 3. How Levels 1 and 2 run without people

Both levels sort every candidate into one of three bands: advance, borderline or decline. Only the borderline band and appeals reach a person. Clear cases move on automatically, and every candidate gets a result and a reason by SMS or WhatsApp. HR sets the cut-off scores for each circular; the numbers below are starting points.

### Level 1: AI screening (within 24 hours of the deadline)

| Step | What happens |
| --- | --- |
| Intake | Applications arrive from the career portal, a bdjobs export, or the WhatsApp chat (for candidates without a CV). Each becomes one structured profile; duplicates are merged |
| Stated rules | Checks only the rules written in the circular: education, experience, location, any stated age limit. A failed rule gives "not eligible" with the exact rule named |
| Skills fit | Scores 0-100 against the rubric. Each score shows the evidence it used (e.g. "2 years pharma field sales, Rajshahi") |
| Bands | Score at or above the cut-off → advance (e.g. 70+). Within 5 points below → borderline, HR reviews. Below that → decline with a reason |
| Output | Advancing candidates get a Level 2 link; others get a polite result and stay in SMC's talent pool with consent |

### Level 2: AI first-round interview (done from a phone, at any time, within 3 days)

| Part | What happens |
| --- | --- |
| Online test (20 min) | Role-specific questions in Bangla or English: numeracy, product and health knowledge, workplace judgement. Drawn at random from a bank, with basic integrity checks (tab switching, timing) |
| Structured voice interview (15 min) | The AI asks the same 6 rubric questions to every candidate for the role, by browser or ordinary phone call, with one follow-up allowed per question. The answers are transcribed |
| Scoring | Each competency is scored 1-5, with the quoted answer as evidence; the test and interview are combined into one score |
| Bands | The top 3-5 candidates per post (above the cut-off) → panel. Borderline → HR reviews the transcript. Below → decline with short feedback |
| Output | Advancing candidates book their panel slot themselves (self-scheduling agent); the panel receives a one-page evidence pack |

### Controls on both levels

- **Told up front:** every candidate is told AI scores the first two rounds and can ask for a human review within 7 days.
- **Random audit:** HR re-scores 5% of automatic decisions every round. If HR and AI disagree too often, automatic declines pause.
- **Fairness check:** pass rates by gender, district and university are compared every cycle on the analytics dashboard.
- **Accessibility:** a phone-call option for anyone without a smartphone or with low literacy.

## 4. System architecture

Niyog has five layers. The orchestrator in the middle is what makes it one system rather than eight tools. It holds the candidate record, enforces the human gates, and writes every event to the audit log. The agents share the same AI services and integrations, so a feature like Bangla speech is built once and reused for Level 2, the panel copilot and the buddy bot.

&#91;embedded content: Niyog AI architecture · 5 layers\]

The highlighted agents run Levels 1 and 2 without people.

- **Channels:** where candidates and staff interact.
- **Orchestrator:** the candidate status, rules and approvals.
- **Agents:** one per module.
- **AI services:** the shared models.
- **Data and integrations:** SMC's systems and government checks.

## 5. How the agents work together

One orchestrator owns each candidate's status and hands the candidate to the right agent at each step. Agents never skip a human gate: the orchestrator holds a candidate until the required approval is recorded. This also produces one audit trail per candidate.

**Candidate status, in order**

Applied → L1 screened (advance / borderline / declined) → L2 invited → L2 completed → L2 decided → Panel booked → Panel done → Selected → Documents verified → Offer sent → Offer accepted → Onboarded → Day 7 / 30 / 60 / 90 check-ins → Confirmed (or exited, with reason).

**Worked example: one Medical Information Officer post** (target timings, illustrative)

1. **Day -2:** the Rangpur area manager raises a request. The requisition agent drafts the circular, rubric and interview kit; the HR head approves them in one click.
2. **Day 0:** Rahima, a pharmacy graduate in Rangpur, applies on WhatsApp in Bangla without a CV. Niyog builds her profile from the chat.
3. **Day 1:** Level 1 scores her 78 and sends a Level 2 link by WhatsApp.
4. **Day 2:** she takes the test and the voice interview from her phone that evening, and scores in the top 4.
5. **Day 3:** she picks a panel slot. The scheduling agent books the area and regional managers and sends reminders.
6. **Day 7:** at the panel, the copilot shows her evidence pack and transcribes; the panel scores and selects her.
7. **Day 8:** she uploads her NID and certificates. Both are confirmed automatically, with no flags.
8. **Day 9:** the offer agent drafts her appointment letter within the salary band. HR signs, and she e-signs the same day.
9. **Day 15:** she joins with her ID card, service book, provident fund and SAP record already done. The buddy bot welcomes her in Bangla.
10. **Days 30-90:** at the day-30 check-in she mentions long travel. The bot alerts her supervisor, who adjusts her route.

## 6. Data and integrations SMC must open up

Niyog connects to ten systems. Four of them decide whether the pilot can start: the career portal, WhatsApp, calendars and SAP read access. The rest can follow.

| System | What Niyog exchanges | Direction | Needed for | Priority |
| --- | --- | --- | --- | --- |
| SMC career portal (smc-bd.org/job) | Circulars out, applications in (embedded apply form) | Both | Levels 1-2 | Pilot |
| WhatsApp Business account | Apply chat, results, scheduling, buddy bot | Both | Levels 1-2, scheduling, buddy bot | Pilot |
| Email and calendars (Outlook or Google) | Panel availability, invites, room booking | Both | Scheduling | Pilot |
| SAP HR / ERP | Approved positions and salary bands in; new employee record out | Read first, then write | Requisition, offer, onboarding | Read in pilot, write later |
| bdjobs corporate account | CV exports or a feed of applicants | In | Level 1 | Pilot if used |
| SMS gateway | Results and reminders for feature phones | Out | All candidate messages | Pilot |
| Election Commission NID verification | Confirm that name, date of birth and NID match | Query | Document checks | After SMC gets access |
| Education board result services | Confirm exam results on certificates | Query | Document checks | Later |
| E-signature service | Appointment letter signing | Both | Offer, onboarding | Later |
| Learning portal (lms.smc-bd.org) | Assign onboarding courses, read completion | Both | Onboarding, buddy bot | Later |

**Data SMC provides once, to set up the system:**

- the competency list,
- 2-3 years of past circulars and interview questions,
- the salary bands,
- Labour Act letter templates,
- HR policy documents (for the buddy bot's answers).

## 7. Guardrails and compliance

Automating the first two rounds is acceptable only if every automatic decision can be explained, checked and reversed. Each guardrail below is built in from the first release.

| Area | Guardrail |
| --- | --- |
| Explainability | Every score shows the rule or the quoted answer behind it. No hidden single score |
| Human review | Borderline bands, appeals within 7 days, and a 5% random re-score each round |
| Fairness | Scoring never uses name, gender, religion, family or home district. Pass rates by group are checked every cycle, and automatic declines pause if a gap appears |
| Scope of AI decisions | AI can advance or decline only in Levels 1 and 2. It never selects, signs an offer or rejects after the panel |
| Privacy (PDPO 2025) | Consent at application; data hosted in Bangladesh; NID checks only confirm a match; candidate data deleted after a set period (e.g. 12 months) unless they opt in to the talent pool |
| Security | No default or shared admin accounts, multi-factor login, encryption, role-based access, yearly penetration test. This is the McHire lesson |
| Labour Act | Letters, ID cards and service books follow Act templates; HR remains the signatory |
| Records | Every status change, score, override and approver is logged, and the log cannot be edited |

## 8. Technology choices

The default is open-source components on servers in Bangladesh, so candidate data never leaves the country. A managed cloud API is the fallback where Bangla quality requires it, only with SMC's approval and with no personal data sent. Final choices come after a two-week Bangla test using real SMC samples.

| Component | Default (open, in Bangladesh) | Fallback (managed) |
| --- | --- | --- |
| Language model | An open multilingual model (e.g. the Qwen or Llama families), served on a GPU server | A commercial LLM API, with names and IDs stripped out |
| Bangla speech-to-text | Whisper-family models, fine-tuned on SMC call samples | A cloud speech API with Bangla support |
| Bangla text-to-speech (voice interview, phone calls) | Open Bangla voice models | A cloud text-to-speech service |
| OCR for NID and certificates | Tesseract with Bengali, plus layout models | A cloud document-AI service |
| Workflow and orchestrator | Python (FastAPI) services, with a workflow engine such as Temporal | — |
| Database and audit log | PostgreSQL, with an append-only audit table | — |
| HR and candidate apps | React web app, plus WhatsApp and SMS through local providers | — |
| Analytics | Metabase or Superset dashboards, plus plain-language questions through the language model | Power BI if SMC already licenses it |
| Hosting | SMC's own server room or a Bangladesh data centre | — |

## 9. Rollout and decisions needed from SMC

Start where volume and value are highest: one bulk field role in one division. Durations and cost will be estimated in Phase 3.

1. **Release 1, pilot:**
   - Levels 1 and 2, the self-scheduling agent and hiring analytics.
   - One bulk role (for example, the 30 MIO posts).
   - Run alongside the current process, to compare speed, quality and fairness.
2. **Release 2:** requisition agent, interview copilot, document checks and offer agent; all field roles.
3. **Release 3:** zero-paper onboarding with SAP write-back, the 90-day buddy bot, and all roles except senior management.

**Decisions needed from SMC**

- [ ] Which roles may use automatic Level 1-2 decisions? (We suggest field, plant and project roles; senior roles get AI support only.)
- [ ] May clear declines be sent automatically, or should HR approve every decline in the pilot?
- [ ] Hosting: SMC's own servers or a Bangladesh data centre?
- [ ] Approval to use WhatsApp Business as a hiring channel.
- [ ] Read access to SAP positions and salary bands, and IT contacts for the career portal and calendars.
- [ ] Who owns the cut-off scores and fairness reviews (HR, with ICT support)?
- [ ] Consultation with worker representatives at the plants before plant roles are included.
