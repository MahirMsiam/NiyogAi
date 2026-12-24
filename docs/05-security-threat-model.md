# 05 — Security & Threat Model: Niyog AI

| | |
|---|---|
| Status | Draft for review |
| Date | 2026-11-27 |
| Standards | OWASP ASVS 4.0 Level 2 (target), OWASP Top 10 (2021), OWASP Top 10 for LLM Applications |

## 1. Assets

| Asset | Why it matters |
|---|---|
| Candidate PII (name, contact, district, gender, university, CV, voice audio, NID) | Privacy law; harm to candidates if leaked |
| Scores, decisions, overrides | Fairness thesis; tampering = connection-based hiring |
| Question bank and answer keys | Leaks make assessments worthless |
| Above-level knowledge-base documents | The access-level promise |
| Staff accounts (HR admin, panel) | Can decide outcomes |
| AI provider keys and quota | Abuse costs the demo its throughput |
| Audit chain | The proof of integrity |

## 2. Trust boundaries and data flows

1. **Internet → app** (candidates, public, staff browsers): untrusted input everywhere, including file uploads and audio.
2. **App → AI providers**: data leaves our control; only redacted or synthetic content may cross (ADR-006).
3. **App → database**: trusted network path over TLS; least-privilege roles.
4. **Uploaded content → AI prompts**: untrusted text inside a trusted instruction context (prompt-injection boundary).
5. **CI/CD → hosting**: deploy credentials.

## 3. Threats (STRIDE summary)

| STRIDE | Threat | Main controls |
|---|---|---|
| Spoofing | OTP brute force; session theft; staff impersonation | OTP limits, rate limits, HttpOnly/Secure/SameSite cookies, TOTP for staff, session revocation |
| Tampering | Editing scores or decisions; altering the audit log; manipulating the timer | Human-only transitions in code; hash chain + DB trigger + anchoring; server-side timers |
| Repudiation | "I didn't approve that offer" | Every decision logged with actor, reason and time in the chain |
| Information disclosure | IDOR on applications/feedback/files; level leaks in the assistant; answer keys reaching the browser; PII in logs | Ownership policies, retrieval filter, server-only answer keys, log redaction |
| Denial of service | Upload floods; AI quota exhaustion by bots | Size limits, rate limits, per-user and global AI budgets |
| Elevation of privilege | Candidate calls staff endpoints; AI or system actor makes a HUMAN transition; a prompt makes the assistant act | RBAC matrix tests; actor-type guards; no write tools |

## 4. Security requirements matrix

Status values: **Planned** (designed, not built), **Implemented**, **Verified**. Everything is **Planned** at this stage.

| # | Threat / control | Applicable | Mitigation | Verification | Status |
|---|---|---|---|---|---|
| S01 | SQL injection | Yes | Drizzle parameterised queries only; raw SQL only via tagged `sql` templates; lint rule bans string-built SQL | Semgrep rule; SEC-INJ tests | Planned |
| S02 | NoSQL injection | N/A | No NoSQL store | — | — |
| S03 | XSS | Yes | React escaping; no `dangerouslySetInnerHTML` except sanitised Markdown (KB docs, letters) via `rehype-sanitize`; strict nonce CSP | Semgrep; CSP check in E2E; SEC-XSS tests with payloads in CVs, KB docs and chat | Planned |
| S04 | CSRF | Yes | SameSite=Lax cookies + `Origin` check on all mutating requests | SEC-CSRF test | Planned |
| S05 | Clickjacking | Yes | `frame-ancestors 'none'` | Header test | Planned |
| S06 | SSRF | Low | No user-supplied URLs are fetched; provider URLs come from config only | Code review; Semgrep | Planned |
| S07 | Open redirect | Yes | Post-login redirect allow-list (relative paths only) | SEC-REDIR test | Planned |
| S08 | Path traversal | Yes | Files addressed by UUID from the DB, never by path | Review; test | Planned |
| S09 | Command injection | Yes | No shell calls; the text extractor runs as a library in a child process with no shell | Semgrep | Planned |
| S10 | IDOR / BOLA | Yes | Policy function per use case; IDs of the actor from the session; staff queries scoped by role (hr_recruiter and hr_admin see every application; per-job reviewer assignment is not built). Candidate free text (review-request message, accommodation note) is shown to staff unredacted, so blind review can be broken by what a candidate writes | SEC-IDOR suite: every candidate-owned resource accessed by another candidate → 404 | Planned |
| S11 | Broken function-level authorization | Yes | RBAC per route; human-only transitions | SEC-AUTHZ-MATRIX (endpoint × role) | Planned |
| S12 | Authentication | Yes | Better Auth email OTP; staff TOTP mandatory; no default/shared accounts | SEC-AUTH tests | Planned |
| S13 | Brute force / enumeration | Yes | 5 attempts per code; 5 sends/hour/email; per-IP limits; identical responses | SEC-AUTH-BRUTE test | Planned |
| S14 | Session management | Yes | DB sessions; rotation on sign-in and privilege change; idle and absolute timeouts; sign-out revokes | SEC-SESSION tests | Planned |
| S15 | Password storage / reset | N/A | Passwordless | — | — |
| S16 | Cookie flags | Yes | HttpOnly, Secure, SameSite=Lax, `__Host-` prefix | Header test | Planned |
| S17 | Input validation | Yes | Zod on every API input and env var; length limits on all text | Contract tests | Planned |
| S18 | Safe errors | Yes | problem+json with no stack traces or SQL; correlation ID only | SEC-ERR test | Planned |
| S19 | CORS | Yes | No cross-origin API access (no CORS headers) | Header test | Planned |
| S20 | Security headers / TLS | Yes | HSTS, CSP, nosniff, Referrer-Policy, Permissions-Policy (`microphone=(self)`); TLS from the host edge | ZAP baseline on staging; header test | Planned |
| S21 | File upload | Yes | Extension + magic-byte MIME check (PDF, DOCX, WebM/Opus, JPEG/PNG for documents); size caps; random IDs; stored in DB; served as attachment from authorised endpoints only; parsing in a resource-limited child process | SEC-UPLOAD tests (polyglot, oversize, zip bomb DOCX) | Planned |
| S22 | Malware scanning | Deferred | Files are never executed or rendered server-side in the demo; ClamAV before real use (ADR-018) | Risk acceptance RA-01 | Planned |
| S23 | Encryption in transit / at rest | Yes | TLS everywhere; provider at-rest encryption; AES-256-GCM for NID numbers; TOTP secrets encrypted by Better Auth | Config review | Planned |
| S24 | Secret management | Yes | Env vars from the host's secret store; `.env` git-ignored; `.env.example` with no values; Zod-validated at boot; no secrets in `NEXT_PUBLIC_*` | gitleaks in CI; bundle scan for key patterns | Planned |
| S25 | Secret rotation | Yes | Documented rotation for each secret (07 §8); AI keys rotated on any suspected leak | Runbook | Planned |
| S26 | PII minimisation and retention | Yes | Gender optional; PII only in pipeline; retention purge job; audit has no PII | INT-RET-01; TRU-02 test | Planned |
| S27 | Data to AI providers | Yes | Redaction; `AI_DATA_CLASS` guard; synthetic data only on free tiers | Unit test of the guard; EVAL-REDACT | Planned |
| S28 | Prompt injection (LLM01) | Yes | 04 §5 | EVAL-INJECT | Planned |
| S29 | Sensitive info disclosure via the LLM (LLM02/06) | Yes | Retrieval filter; no bank text in prompts; citation post-check | EVAL-LEAK | Planned |
| S30 | Excessive agency (LLM06/08) | Yes | No write tools; deterministic orchestrator | SEC-AUTHZ + code review | Planned |
| S31 | Audit tampering | Yes | ADR-009 | INT-AUDIT-TAMPER-01 | Planned |
| S32 | Assessment cheating | Partial | Server timer; random MCQ draw; answer keys server-only; integrity flags (no auto-penalty) | UNIT-ASM tests | Planned |
| S33 | Backups | Yes | Encrypted nightly dump (`age`); restore drill | Monthly drill record | Planned |
| S34 | Least-privilege DB | Yes | `niyog_app` without DDL or audit UPDATE/DELETE | Migration test | Planned |
| S35 | Container security | Yes | Multi-stage build, non-root user, minimal base, no secrets in layers, read-only filesystem where possible | Trivy image + Dockerfile config scan | Planned |
| S36 | Dependency vulnerabilities | Yes | Lockfile; Renovate/Dependabot (free); scans | osv-scanner, Trivy | Planned |
| S37 | Licence compliance | Yes | Allow-list: MIT, Apache-2.0, BSD, ISC, MPL-2.0 (file-level), OFL (fonts); others need approval | Trivy licence scan | Planned |
| S38 | SBOM | Yes | CycloneDX SBOM per release | Trivy SBOM artifact | Planned |
| S39 | CI/CD credentials | Yes | Deploy via the host's deploy hook or a scoped token in GitHub encrypted secrets; OIDC where the host supports it | Review | Planned |
| S40 | Network segmentation | Partial | Local and VM: Postgres not exposed publicly (compose network only); managed DB: IP allow-list where the plan permits, TLS required | Review | Planned |
| S41 | Audit logging and incident response | Yes | ADR-009, ADR-016; §6 below | Tabletop exercise before the first public demo | Planned |

### 4.1 Plan 2 additions (assessment, feedback, oversight)

Status is exactly **PASS** (a test I ran passed in this environment), **FAIL**, **NOT VERIFIED** (a test or control exists but was not run here, or no test exists) or **NOT APPLICABLE**. Evidence checked again on 2026-12-24: the named integration tests pass on a developer machine and in CI.

| # | Threat / control | Applicability | Risk | Mitigation | Verification | Status | Owner |
|---|---|---|---|---|---|---|---|
| P2-01 | Audio upload abuse (polyglot, oversize, wrong type, flood) | Yes | High | `readUpload` size cap (`MAX_AUDIO_BYTES`, 5 MB), magic-byte sniff for webm/ogg/mp4, per-user rate limit (20/min), idempotency key replays the first answer | `src/shared/ai/stt.test.ts` and `src/modules/evaluation/assessment.int.test.ts` (sniff, size, replace); unauthenticated 401 and non-owner 404 in `src/app/api/v1/plan2-routes-authz.test.ts` | Route auth, signature, size, wrong type and replacement: PASS. Replay on this route: PASS that the store is used only under the session's user; the replay itself is tested in `idempotency.int.test.ts`. The rate limit, per user: PASS | Repo owner |
| P2-02 | STT provider receives personal voice data | Yes | Medium | Audio goes only to the configured STT provider under the `AI_DATA_CLASS` guard (S27); transcript stored server-side; no accent or fluency criterion (ASM-05) | `src/shared/ai/stt.test.ts` (unit, passed); EVAL-VOICE needs real speakers, not produced | Guard and adapter unit: PASS. Real-speaker fairness: NOT VERIFIED | Repo owner |
| P2-03 | Assessment answer tampering, timer bypass, cheating | Yes | High | Server timers; answer keys server-only; candidate-only routes (401, 403 for staff, 404 for others); autosave body validated; integrity flags never auto-penalise | `assessment-routes.test.ts` (unit, passed); `domain/rules.test.ts`, `domain/outcome.test.ts` (passed); `assessment.int.test.ts`, `score.int.test.ts` | PASS | Repo owner |
| P2-04 | Feedback leaks answer keys, bank items or another candidate's data; IDOR on a report | Yes | High | Leak check on every generated report with a template fallback; `getForUser` returns not_found for another user's application | `domain/leak-check.test.ts`, `domain/template-report.test.ts`, `agents/feedback.schema.test.ts` (passed); 401 and 404 in `plan2-routes-authz.test.ts` (passed); `feedback.int.test.ts`, `score.int.test.ts` | Leak check and route IDOR: PASS. One report and one email after a screening decline, with the template when the AI fails: PASS. One report and one email after an assessment decline: PASS | Repo owner |
| P2-05 | Review request abuse or IDOR (DEC-04); staff decision without role | Yes | Medium | Owner-only create inside a transaction, 7-day window, one open request, message 1-2000 chars, rate limit; decision needs staff + MFA + recruiter/admin; blind queue | `domain/review-request.test.ts` (passed); staff 401/403 in `plan2-routes-authz.test.ts` (passed); `review-requests.int.test.ts`, `staff-queue.int.test.ts` | PASS, including the rate limit per user | Repo owner |
| P2-06 | Audit sample reveals identity (breaks blind review) or is gamed | Yes | Medium | Seeded reproducible draw; queue shows a code and redacted evidence only; review needs staff + MFA + recruiter/admin | `domain/audit-sample.test.ts` (passed); staff 401/403 in `plan2-routes-authz.test.ts` (passed); `audit-sampling.int.test.ts` | Draw rule, role gate and the exact fields of the blind view: PASS. That redaction finds every identifier in real CVs: NOT VERIFIED | Repo owner |
| P2-07 | Decline pause bypassed or lifted by the wrong person (DEC-07) | Yes | High | Pause is checked before an automatic decline; lift is `hr_admin` only with a reason of 10+ characters; both are audited; agreement counts only samples after the last lift (D6) | `domain/pause.test.ts` (passed); recruiter 403 and staff 401/403 on lift and list in `plan2-routes-authz.test.ts` (passed); `audit-sampling.int.test.ts` | Pause rule and lift role gate: PASS. A held decline: PASS at screening (`screening.int.test.ts`) and at assessment (`score.int.test.ts`). Adverse-impact trigger: PASS (`fairness.int.test.ts`, INT-PAUSE-01) | Repo owner |
| P2-08 | Accommodation request abuse or disclosure of the note | Yes | Medium | Candidate-only request (404 for other users), note max 1000, rate limit; HR decision needs staff + MFA + recruiter/admin and always leaves at least 48 h (D3); blind queue | `plan2-routes-authz.test.ts` (passed); `assessment.int.test.ts` | Route auth, role gate, the 48 h extension, the window and the rate limit per user: PASS | Repo owner |
| P2-09 | Idempotency-key replay bypassing authorisation on mutating routes | Yes | Medium | Each route authenticates before `c.idempotent`; the key is scoped to the user id, and for staff to the role and second factor (`scopedKey`) | `groups.int.test.ts` with the real store: the same key gives no session 401 and another user with another role 403, never the stored answer. `plan2-routes-authz.test.ts`: the store is reached only under the session's user id. `idempotency.int.test.ts`: keys are per user. `staff-routes.int.test.ts`, `assistant-routes.int.test.ts` and `applications.spec.ts`: another user with the same key does not get the stored answer on the staff decision, assistant and application routes | No session, or another user: PASS. The same staff user after losing the role or the second factor: PASS (`staff-routes.int.test.ts`, `idempotency.test.ts`). A panel member taken off a booking who repeats their own no-show request within 24 h still gets 200 with an empty `{}`: no data is shown and nothing runs again: PASS (`outcome.int.test.ts`). A member who has submitted a score sheet cannot be taken off (`slots.int.test.ts`). A candidate or employee who repeats their own assistant request within 24 h still gets the answer they already saw, even after its source is unpublished or their level drops: FAIL, from reading the code, accepted by the owner as a residual risk on 2026-12-24 (a known limit in the Plan 6 design); the page sends a fresh key each time | Repo owner |

Route walk (Task 14 Step 2): `src/app/api/v1/plan2-routes-authz.test.ts` calls every new Plan 2 route except the four stage routes (covered by `assessment-routes.test.ts`). No session gives 401 on all 11. A non-owner gives 404 on the accommodation request and status, audio and feedback routes. A candidate or staff without a second factor gives 403 on all 6 staff routes, and a recruiter gets 403 on pause lift. The test replaces the database with an object that throws, so a denied call is proven to stop before storage. It cannot cover the review-request create (ownership is read inside a transaction) or real Idempotency-Key replay; those are integration-only.

### 4.2 Plan 7 additions (analytics and fairness)

PASS means the named test passed on a developer machine on 2026-12-23 (P7-11: 2026-12-24). Nothing is deployed. Residual risks are in the Plan 7 design doc.

| # | Threat / control | Applicability | Risk | Mitigation | Verification | Status | Owner |
|---|---|---|---|---|---|---|---|
| P7-01 | Wrong role reads fairness, overrides or mappings | Yes | High | `requireStaff` + `requireRole` in each service, before any query | `analytics-authz.test.ts`: every function × every role and no MFA, with a database that throws if touched; no session: `fairness-groups-route.test.ts` | PASS | Repo owner |
| P7-02 | A group's exact count is worked out | Yes | High | No size or rate for small groups; ranges and 5% steps for the rest; HR admin only. Reduced, not removed: totals from the funnel can still reveal it in small jobs | UNIT-FAIR: no row's size and rate together fit fewer than 5 counts (the ratio is not included); small and empty groups look the same | PASS for a row's size and rate. With the ratio, other rows or totals: FAIL, accepted as a residual risk (HR admin only) | Repo owner |
| P7-03 | A reviewer decides one case and reads the group from the change | Yes | High | Whole-tens cohort; first decision only | INT-FAIR: after a full ten, 9 more decisions or one reversal leave the output unchanged | PASS | Repo owner |
| P7-04 | Subtracting two filtered views | Yes | Medium | The only input is one job id | INT-FAIR: an extra parameter has no effect | PASS | Repo owner |
| P7-05 | Protected data in the audit log or pause metric | Yes | High | Metric is dimension, rounded ratio and limit; mapping entries hold a district or row id with from and to | INT-PAUSE-01 (pause metric and entry) and INT-MAP (mapping entry) check the exact keys | PASS | Repo owner |
| P7-06 | Candidates' group data is compared without telling them | Yes | High | `consent.v2` (D12); the view leaves out `consent.v1` | INT-FAIR: a `consent.v1` application is not counted. Legal fit is for the R8 review | PASS for the technical part. Legal fit: NOT VERIFIED | Repo owner |
| P7-07 | Protected data in an AI prompt | Yes | High | `trust` does not import the AI gateway; no other module reads the two views with group data | `guarantees.test.ts` scans the source | PASS | Repo owner |
| P7-08 | Protected data in logs | Yes | Medium | New code logs only a failing scheduled check, with query values stripped (`safeError`) | `logger.test.ts` (query values stripped), `groups.int.test.ts` (no typed name in the log line), `jobs.int.test.ts` (a failing cron is logged) | PASS | Repo owner |
| P7-09 | SQL injection by job id or university name | Yes | High | Bound parameters only; UUID and Zod checks first | Semgrep `niyog-string-built-sql`; a name containing quotes is stored as text | PASS | Repo owner |
| P7-10 | Stored XSS from a typed university or a reason | Yes | Medium | React escaping; no raw HTML | Component test with an `<img onerror>` name | PASS | Repo owner |
| P7-11 | CSRF or replay on the mapping POST | Yes | Medium | `src/proxy.ts` refuses a foreign `Origin`; `Idempotency-Key` and rate limit from `vivaRoute` | `fairness-groups-route.test.ts` (roles, rate limit), `groups.int.test.ts` (replay), `proxy.test.ts` (foreign or missing `Origin` on this path) | PASS | Repo owner |
| P7-12 | An admin edits a mapping to hide a warning or probe one university | Yes | Medium | Every edit is in the audit chain with the actor; 5% steps blur the effect | INT-MAP: one audit entry per change | PASS for the audit entry. Probing by editing a mapping: FAIL, accepted as a residual risk (HR admin only) | Repo owner |
| P7-13 | App role deletes mappings | Yes | Low | `REVOKE DELETE` in the migration | INT-MAP: a delete as `niyog_app` fails | PASS | Repo owner |
| P7-14 | Slow query exhausts the database | Yes | Medium | Pages read one job. The hourly check reads the decisions of **all** jobs to find recent ones. The existing 5 s statement timeout (`client.ts`) limits both, but a check that times out starts no pause | INT-ANL-PERF at 5,000 applications, including the check: a manual measurement, not a test in the repo | PASS for the median of 5 calls (one call took 1.7 s, cause not found). p95 under load: NOT VERIFIED | Repo owner |
| P7-15 | File upload, SSRF, external calls | No | – | The feature has none | – | NOT APPLICABLE | – |

## 5. Automated security guardrails (CI)

| Check | Tool (free) | When | Blocks? |
|---|---|---|---|
| SAST | Semgrep CE (`p/typescript`, `p/react`, `p/nextjs`, `p/owasp-top-ten` + custom rules: raw SQL, `dangerouslySetInnerHTML`, `NEXT_PUBLIC_` secrets) | Every PR | Yes, on ERROR severity |
| SAST (CodeQL) | N/A: the repo is private on GitHub Free, so CodeQL isn't available; Semgrep covers SAST | — | — |
| Secret scanning | gitleaks (full history on main, diff on PRs) | Every PR + push | Yes |
| Dependency / SCA | osv-scanner + `pnpm audit --prod` | Every PR + nightly | Yes, on critical/high with a fix available |
| Container image | Trivy image scan | On image build | Yes, on critical/high with a fix available |
| Dockerfile / compose config | Trivy config | Every PR | Yes, on high |
| Licences | Trivy licence scan against the allow-list | Every PR | Yes, on a disallowed licence |
| SBOM | Trivy → CycloneDX | Release | Artifact only |
| Security tests | Vitest SEC-* suites, Playwright authz paths | Every PR | Yes |
| DAST baseline | OWASP ZAP baseline against staging | Before each demo release | Yes, on high |
| LLM safety evals | EVAL-INJECT, EVAL-LEAK (fake provider each PR; real model before release) | PR / release | Yes |

**Severity policy.** Critical or high findings in our code, or in a reachable dependency with a fix available: merge and deploy are blocked. Medium: fix within 14 days. Low: backlog. A finding is suppressed only with an entry in `docs/security/risk-acceptances.md` (ID, finding, reason, compensating control, owner, expiry ≤ 90 days). **RA-01:** no malware scanning in the demo (S22). **RA-02:** private repo on GitHub Free, so there's no enforced branch protection or deploy reviewers. Compensating controls: gitleaks on every push, PR-only merge as a team rule, a manual deploy gate, and promoting only staging-tested image digests. Owner: repo owner. Review when the plan changes or a second developer joins.

## 6. Incident response (demo scale)

1. **Detect:** uptime alert, dead-letter/stuck alerts, audit-verify failure, a gitleaks hit, or a report.
2. **Contain:** rotate the affected secrets (07 §8); revoke all sessions (`pnpm admin:revoke-sessions`); set the app to maintenance mode (`MAINTENANCE=1`) if data exposure is suspected.
3. **Investigate:** logs by correlation ID; the audit chain; `ai_calls`.
4. **Recover:** restore from backup if needed (07 runbook R6); verify the audit chain.
5. **Learn:** a short post-incident note in `docs/incidents/`, with an ADR or test added for the root cause.

Because the demo holds only synthetic data, there is no personal-data breach notification duty. A real deployment must add the employer's notification procedure under the applicable law before go-live.
