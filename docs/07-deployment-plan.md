# 07 — Deployment, CI/CD & Operations Plan: Niyog AI

| | |
|---|---|
| Status | Draft for review; hosting choice pending ADR-015 spike |
| Date | 2026-11-27 |

## 1. Environments

| Env | Purpose | Where | Data | AI | Email |
|---|---|---|---|---|---|
| `dev` | Local development | Docker Compose on the developer machine: app, `pgvector/pgvector:pg17`, Mailpit | Seed | Fake provider by default; real free tier optional | Mailpit (captured, never delivered) |
| `test` | CI | GitHub Actions service containers | Factories + seed | Fake provider | Mailpit |
| `staging` | Pre-release check, ZAP, smoke tests | Same host type as demo (ADR-015); Neon branch or a separate compose project | Seed | Free tier | Mailpit, or SMTP restricted to an allow-list of test addresses |
| `demo` | The public demo ("production" for this release) | ADR-015 choice | Seed + live demo applicants (synthetic personas) | Free tiers (`AI_DATA_CLASS=synthetic`) | Free SMTP provider |

The `demo` environment shows a persistent banner: "Demo with fictional data. Do not enter real personal information." The application form repeats this.

## 2. Build and runtime

- One multi-stage `Dockerfile`: `deps` → `build` (`next build`) → `runtime` (Node 24 slim, non-root `node` user, started from the app root with the source tree, `.next` and `node_modules`). Not Next's standalone output: the CV worker (`src/modules/evaluation/screening/application/extract-worker.ts`) is loaded by path as TypeScript, which Node 24 runs directly, and Next's file trace leaves out its packages (`mammoth`, `unpdf`), so every CV screening would fail; `pnpm db:migrate` also needs `drizzle/` and `tsx`, a dev dependency. No `Dockerfile` exists yet (it waits for ADR-015); its smoke test must screen a CV (§5, 4). Healthcheck: `GET /health`.
- One image serves `ROLE=all|web|worker`.
- `docker-compose.yml` for dev (and for the VM option): `app`, `db` (not exposed outside the compose network except `localhost:5432` in dev), `mailpit` (dev only), `caddy` (VM option: automatic TLS).
- Migrations run as a one-off command before the new version starts: `docker compose run --rm app pnpm db:migrate`.

## 3. CI/CD pipeline (GitHub Actions)

**On every pull request** (`ci.yml`):
1. Install with a frozen lockfile (pnpm, cached).
2. Format check (Prettier) → lint (ESLint) → `dependency-cruiser` boundary check → typecheck (`tsc --noEmit`).
3. Unit tests + coverage gate.
4. Integration + contract tests (Postgres service container).
5. Build the app; build the Docker image.
6. E2E (Compose: app + db + Mailpit, fake AI) with axe; Lighthouse CI on key pages.
7. Security: Semgrep, gitleaks, osv-scanner, `pnpm audit --prod`, Trivy (image, config, licences).
8. i18n completeness check (every key in `bn.json` and `en.json`).
9. Eval suites against the fake provider (plumbing).
10. Upload artifacts (reports, OpenAPI spec, coverage).

**On merge to `main`** (`deploy.yml`): all of the above → push the image to GitHub Container Registry (free) → migrate staging → deploy staging → smoke tests (§5) → ZAP baseline → **manual `workflow_dispatch` approval** to deploy `demo` with the same image digest → migrate demo → deploy → smoke tests → tag the release.

**Nightly** (`nightly.yml`): dependency scans, full browser E2E, real-model eval subset (small quota), encrypted `pg_dump` backup (§6), and anchoring the audit hash.

**Repository: private (decided 2026-11-27).** On GitHub Free, a private repo has no branch protection, no environment required-reviewers and no free CodeQL. The controls instead:
- **Work on branches, merge through pull requests** after CI is green. This is a team rule, not enforced by GitHub. Recorded as risk acceptance RA-02 in 05.
- **Demo deploys only through the manual `workflow_dispatch` gate**, using the staging-tested image digest.
- **Semgrep CE replaces CodeQL** for SAST. gitleaks runs on every push, not only on PRs, because no branch protection blocks a direct push.
- **GitHub Actions budget:** private repos on Free get 2,000 CI minutes a month. Target ≤ 12 min per PR run (cached installs, E2E on Chromium only), nightly jobs ≤ 15 min, and a Docker image build only on merge to `main`. That's ≈ 100 PR runs plus nightlies a month. If the budget runs short, nightly real-model evals move to a manual trigger first. Usage is checked monthly in the billing page.
- If the repo moves to a paid plan or becomes public later, turn on branch protection with required checks and environment reviewers, and add CodeQL.

**Credentials:** deploys use the host's deploy hook URL or a scoped API token stored as an encrypted GitHub secret in a `demo` environment; OIDC is used where the host supports it. Secrets are never echoed and are masked in logs.

## 4. Release management

- Semantic versioning (`v0.x.y` until the first external pilot); a `CHANGELOG.md` following Keep a Changelog; Conventional Commits.
- API versioning per 03 §E (`/api/v1`).
- A release is "done" only when demo smoke tests pass and the RTM rows for its requirements are Verified.

## 5. Smoke tests (post-deploy, automated)

1. `/health` and `/ready` return 200; the reported migration version matches.
2. The career page lists the seeded jobs in both languages.
3. Sign in with a seeded test candidate via OTP (staging: OTP read from Mailpit; demo: a test-only inbox).
4. Apply to a seeded job with a fixture CV → screening completes (fake or real provider) within 5 min.
5. The staff sign-in page enforces TOTP.
6. Audit verify returns `intact`.

A failure rolls back automatically (§7).

## 6. Backup and restore

- Provider point-in-time restore where the plan offers it.
- Nightly `pg_dump --format=custom` → encrypted with `age` (public key in the repo; private key held offline by the owner) → GitHub Actions artifact, kept 7 days.
- Monthly restore drill into a scratch database: restore, run migrations status, verify the audit chain, compare row counts; the result is logged in `docs/ops/restore-drills.md`.
- Targets (demo): RPO 24 h, RTO 4 h.

## 7. Deployment and rollback

- Deploy = the same image digest promoted from staging.
- **Rollback:** redeploy the previous image digest. Because migrations are forward-only and expand/contract, the previous version runs against the new schema. If a migration itself is faulty, restore from the latest backup (runbook R6).

## 8. Environment variable inventory

| Variable | Required | Secret | Example / notes |
|---|---|---|---|
| `APP_ENV` | Yes | No | `dev` / `test` / `staging` / `demo` |
| `APP_URL` / `NEXT_PUBLIC_APP_URL` | Yes | No | `https://niyog-demo.example` |
| `ROLE` | No | No | `all` (default) / `web` / `worker` |
| `DATABASE_URL` | Yes | Yes | Pooled connection string, `sslmode=require` |
| `DATABASE_MIGRATOR_URL` | Yes (migrate step) | Yes | Migrator role |
| `BETTER_AUTH_SECRET` | Yes | Yes | 32+ random bytes; rotation invalidates sessions |
| `DATA_ENCRYPTION_KEY` | Yes | Yes | 32 bytes base64 (AES-256-GCM); rotation needs re-encryption (script) |
| `AI_DATA_CLASS` | Yes | No | `synthetic` (this release) |
| `AI_CONFIG` | No | No | Path to the routing config; defaults to `ai.config.ts` |
| `GROQ_API_KEY` | Demo/staging | Yes | Free-tier key |
| `GEMINI_API_KEY` | Optional | Yes | Fallback |
| `OPENROUTER_API_KEY` | Optional | Yes | Fallback |
| `OLLAMA_BASE_URL` | Optional | No | Local models, opt-in in dev only |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | Yes | `SMTP_PASS` yes | Mailpit in dev |
| `EMAIL_ALLOWLIST` | Staging | No | Comma-separated addresses that may receive real mail |
| `SENTRY_DSN` | Optional | Yes | — |
| `TRUSTED_PROXY_HOPS` | Staging, demo | No | Reverse proxies in front of the app (1 to 5); the sign-in rate limit uses that entry of `x-forwarded-for` |
| `MAINTENANCE` | No | No | `1` shows the maintenance page |
| `MAINTENANCE_NOTICE` | No | No | Banner text shown on all pages (e.g. "AI results delayed") |
| `AUDIT_ANCHOR_EMAIL` | Yes | No | Where the daily audit anchor is sent |
| `FAIRNESS_RATIO_LIMIT_PCT` | No | No | Fairness warning limit in percent: `80` (default) to `95`, a multiple of 5 |

**Rotation:** AI keys and the SMTP password on suspicion or every 90 days (update the host secret, redeploy); `BETTER_AUTH_SECRET` signs everyone out; `DATA_ENCRYPTION_KEY` via the `pnpm admin:rotate-data-key` script (decrypt with the old key, re-encrypt with the new one, in one transaction).

## 9. Monitoring and alerts

A free uptime monitor on `/health` every 5 min. The admin metrics page (ADR-016). Email alerts to the sys admin for: dead-letter > 0, stuck applications > 0, audit verify failure, AI quota ≥ 90% used by 18:00 local time, and SMTP failures > 5 in an hour.

## 10. Runbooks

| ID | Situation | Steps |
|---|---|---|
| R1 | AI quota exhausted | Confirm on the admin page → nothing to do if before reset (jobs are deferred) → for a live demo, switch the purpose route to a fallback provider in config and redeploy, or use the fake transport for a synthetic-data demo |
| R2 | AI provider down | The gateway falls back automatically; if all providers are down, jobs defer; post a banner via `MAINTENANCE_NOTICE` if > 2 h |
| R3 | Stuck application alert | Open the stuck-items queue → retry the job or let HR decide manually → find the cause in the logs by correlation ID |
| R4 | Audit verify broken | Stop writes (`MAINTENANCE=1`) → identify the first bad `seq` → compare with the last anchor → restore from backup if needed → incident note |
| R5 | Email failing | Check SMTP credentials and daily cap → emails stay in the outbox and retry automatically → switch provider if the cap is hit |
| R6 | Restore from backup | Download the artifact → decrypt with `age` → `pg_restore` into a new database → run audit verify → point `DATABASE_URL` at it → redeploy → smoke tests |
| R7 | Suspected secret leak | Rotate per §8 → revoke sessions → review the logs → incident note |

## 11. What's needed from you before the first hosted deploy

None of these cost money. All are free-tier accounts that only the account owner can create:

1. A private GitHub repository (§3).
2. A Groq API key (free). Optionally a Gemini API key.
3. A free Postgres project (Neon) if the VM option isn't used.
4. A host account per the ADR-015 spike outcome (Oracle Cloud Always Free, or Render).
5. A free SMTP account for the demo (e.g. Brevo or Gmail SMTP with an app password), and a sender address.
6. A free uptime monitor account.
7. People to record the Bangla and English voice evaluation set (EVAL-VOICE).

Until these exist, everything runs locally in `dev`, and the product isn't described as deployed.
