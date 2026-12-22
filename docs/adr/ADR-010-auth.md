# ADR-010: Authentication and authorization

**Status:** Accepted · **Date:** 2026-11-27

## Context
Candidates and employees need a low-friction sign-in on phones. Staff handle sensitive decisions and must use MFA (proposal: "no default or shared accounts, multi-factor login, role-based access").

## Decision drivers
Free and self-hosted; no passwords for candidates; MFA for staff; testable authorization.

## Options considered
1. **Better Auth** (TypeScript, self-hosted, MIT): email OTP plugin, two-factor (TOTP) plugin, DB sessions.
2. Auth.js (NextAuth).
3. Hosted identity providers (free tiers have MAU caps and keep user data outside our DB).
4. Hand-rolled auth.

## Decision
Option 1.
- **Candidates/employees:** email one-time code (6 digits, 10 min, 5 attempts; 5 sends/hour/email; identical response whether the email exists or not).
- **Staff:** email OTP + mandatory TOTP (with backup codes); staff accounts are created by an admin, never self-registered; no default accounts (seed creates staff with random credentials, written to the git-ignored `.seed-secrets.json` and never printed).
- **Sessions:** DB-backed, HttpOnly/Secure/SameSite=Lax cookie; staff 8 h absolute / 30 min idle; others 7 days. Staff role changes and any downgrade revoke all of that user's sessions; the candidate → employee upgrade on offer acceptance doesn't, because role and access level are read from the DB on each request.
- **Authorization** (application layer, one policy function per use case):
  - RBAC roles: `candidate`, `employee`, `panel`, `hr_recruiter`, `hr_admin`, `sys_admin`.
  - Ownership: candidates/employees access only their own records (checked by ID from the session, never from the request body).
  - Assignment: panel members access only bookings assigned to them.
  - Separation of duties: the offer approver ≠ the drafter; sys_admin can't make hiring decisions; only `hr_admin` changes rules, rubrics, weights and thresholds, publishes jobs and lifts decline pauses.
  - Panel chair: a per-slot assignment (`chair_user_id`), not a role; only the chair or an HR user records the viva outcome.
  - Access level (0–5) gates assistant retrieval (ADR-014).
  - Blind mode: identity fields are removed by the query layer for staff before viva stage, not just hidden in UI.
- An authorization matrix test enumerates every endpoint × role.

## Reasons and trade-offs
- Option 3 isn't $0 at scale and moves PII out; option 4 is risky.
- Trade-off: email OTP depends on email delivery; the free SMTP daily cap is a demo limit (07).

## Implications
- **Security:** OWASP ASVS L2 targets for authentication and sessions; brute-force throttling; CSRF via SameSite + Origin check.

## Consequences and migration
An employer SSO (e.g. Microsoft Entra ID for staff) can be added as a Better Auth provider later.
