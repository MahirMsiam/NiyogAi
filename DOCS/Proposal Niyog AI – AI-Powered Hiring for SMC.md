# Proposal: Niyog AI – AI-Powered Hiring for SMC

Prepared by DizzyCode for SMC Enterprise Ltd

## Summary

Niyog AI (নিয়োগ) is an AI hiring system for SMC. It takes a vacancy from requisition to a confirmed employee in one connected workflow, in Bangla and English. The first two selection rounds run fully on AI: application screening, and a first-round test and interview. SMC's people keep every final decision: they approve requisitions, select at the panel interview and sign offers. The system runs on open-source AI hosted in Bangladesh, so candidate data stays in the country.

## The challenges it solves

- **Bulk field hiring done by hand.** Field roles such as Medical Information Officers and counsellors are hired dozens at a time, and every CV is sorted manually.
- **Slow first rounds.** Written tests need venues and marking. Candidates travel from the districts, and many never hear back.
- **Hard-to-schedule boards.** Interview panels involve managers across Dhaka, Bhaluka, Gazipur and Cumilla.
- **Paperwork after selection.** Document checks, appointment letters, ID cards, service books and provident fund enrolment are prepared by hand.
- **Early exits.** New field staff who struggle with their posting or supervisor often leave in the first months, and nobody sees it coming.
- **No hiring measures.** Time-to-fill, cost per hire and which sources produce good hires are not tracked in one place.

## The solution: what Niyog AI does

Niyog AI is one platform with ten modules that share a single candidate record, one set of rules and one audit trail.

| Module | What it does for SMC |
| --- | --- |
| Requisition agent | Turns a manager's request into the job circular, scoring rubric and interview questions, ready for HR approval |
| **Level 1: AI screening** | Reads every application from the career portal, bdjobs or WhatsApp. Checks the circular's stated requirements and ranks skills fit with clear reasons. Results within 24 hours |
| **Level 2: AI first-round interview** | A short role-specific online test plus a 15-minute structured voice interview in Bangla or English, taken from any phone. Scored on SMC's rubric |
| Self-scheduling agent | Shortlisted candidates pick their own panel slot. Panels, rooms and reminders are booked automatically across sites |
| Interview copilot | Gives the panel structured questions, a live transcript and a rubric summary. The panel scores and decides |
| Automatic document checks | Reads NID and certificates and confirms them with the Election Commission and education boards. Only mismatches go to HR |
| Offer agent | Drafts the Labour Act appointment letter within the approved salary band and sends it for e-signature after HR signs |
| Zero-paper onboarding | Completes the ID card request, service book, provident fund enrolment and SAP employee record before day one |
| 90-day Bangla buddy bot | Welcomes new hires, answers policy questions, checks in at days 7, 30, 60 and 90, and alerts supervisors early if someone may leave |
| Hiring analytics | One dashboard for time-to-fill, cost per hire, drop-offs, source quality and fairness, with questions in Bangla or English |

**How the automated rounds stay fair and controlled**

- Each round sorts candidates into *advance*, *borderline* or *decline*. Only borderline cases go to HR.
- Every score shows its reason. Candidates are told AI is used and can ask for a human review.
- HR re-checks a random 5% of automatic decisions each round. Pass rates are compared by gender, district and university.
- AI never selects a candidate, signs an offer or rejects anyone after the panel interview.

## How it works end to end

A candidate moves from application to confirmed employee without paperwork. The AI runs each step on the left. A person decides at each shaded point on the right, and the candidate does not move on until that decision is recorded.

&#91;embedded content: Niyog AI hiring flow · 10 steps, 7 decision points\]

## Architecture

A central orchestrator makes Niyog one system rather than ten separate tools. It holds every candidate's record, enforces the human decision points and logs every action. All the agents share the same AI services and connect to SMC's existing systems. SAP stays the system of record for employees.

&#91;embedded content: Niyog AI architecture · 5 layers\]

- **Channels:** where candidates, HR and panels interact.
- **Orchestrator:** candidate status, rules, approvals and the audit log.
- **AI agents:** one per module. The highlighted ones run Levels 1 and 2.
- **AI services:** shared language, Bangla speech, document-reading, scoring and fairness models, all open-source and hosted in Bangladesh.
- **Data and integrations:** SMC systems and the government verification services.

## Data and access we will need from SMC

To set up the system, SMC shares some reference material once and gives access to a few systems. All of it stays inside SMC's environment or a Bangladesh data centre.

**Reference material (one-time)**

| Item | Used for |
| --- | --- |
| Competency list and job descriptions for the pilot roles | Rubrics, screening and interview questions |
| 2-3 years of past circulars, written tests and interview questions | Requisition agent, Level 2 question bank |
| Approved salary bands and position list | Requisition checks, offers |
| Appointment letter, ID card and service book templates | Offer agent, onboarding |
| HR policies (leave, benefits, provident fund, conduct) | Buddy bot answers |
| Anonymised records of past applicants and hires, if available | Calibrating scores and measuring results |

**System access**

| System | Access needed | When |
| --- | --- | --- |
| SMC career portal | Embed the Niyog application form; receive applications | Pilot |
| WhatsApp Business and SMS gateway | Candidate messages, results, scheduling, buddy bot | Pilot |
| Email and calendars | Panel availability and invites | Pilot |
| bdjobs corporate account | Export of applicants | Pilot, if used |
| SAP HR / ERP | Read positions and salary bands; later create employee records | Read in pilot, write at full rollout |
| Election Commission NID verification | Confirm NID details (SMC applies for access) | Full rollout |
| Education board result services | Confirm certificates | Full rollout |
| E-signature service and learning portal | Offer signing; onboarding courses | Full rollout |
| A server in SMC's server room or a Bangladesh data centre | Host the system and AI models | Before the pilot |

**People**

- An HR owner for rules and cut-off scores.
- An ICT contact for integrations and hosting.
- The hiring managers for the pilot role.

## How we will implement it

We start with one high-volume role, prove the results against SMC's current process, then extend. Timelines are confirmed after the setup stage.

1. **Setup and configuration**
   - Agree on the pilot role and success measures with HR.
   - Install Niyog on SMC's chosen hosting.
   - Connect the career portal, WhatsApp, SMS and calendars.
   - Build the rubric and question bank from SMC's material.
   - Test the Bangla voice and text with SMC staff.
2. **Pilot: one bulk role in one division** (for example, Medical Information Officers)
   - Run the full hiring cycle with Levels 1 and 2 automated, plus self-scheduling and hiring analytics.
   - Run it alongside the current process so results can be compared.
   - HR reviews every automated decline during the pilot.
3. **Extend to all field and plant roles**
   - Add the requisition agent, interview copilot, document checks and offer agent.
   - Connect read access to SAP.
4. **Full rollout**
   - Add zero-paper onboarding with SAP employee records and the 90-day buddy bot.
   - Cover all roles except senior management, where AI supports the panel but does not screen.

**What we will measure in the pilot**

- Time from deadline to shortlist, and from vacancy to offer.
- HR hours spent per hire.
- Candidate reach outside Dhaka, and candidate satisfaction.
- Agreement between AI and HR on the 5% audit sample.
- Pass rates by gender and district.
- 90-day retention of pilot hires compared with the previous intake.

## Safeguards

- **Data in Bangladesh:** consent at application and deletion after an agreed period, in line with the Personal Data Protection Ordinance 2025.
- **Security:** no default or shared accounts, multi-factor login, encryption, role-based access and a yearly security test.
- **Human control:** AI decides only in Levels 1 and 2. Every score and override is logged, and every decision can be reviewed.
- **Labour Act compliance:** letters, ID cards and service books follow SMC's templates, and HR remains the signatory.

## Next steps upon agreement

1. A joint workshop with SMC HR and ICT to confirm the pilot role, success measures and hosting.
2. SMC shares the reference material and the system contacts listed above.
3. DizzyCode confirms the implementation timeline and commercial proposal.
4. Pilot kick-off.
