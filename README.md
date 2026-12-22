# Niyog AI

AI-assisted hiring with a fair chance for every candidate. Demo product on synthetic data.

- Product and engineering docs: [docs/README.md](docs/README.md)
- Current implementation plan: [docs/superpowers/plans](docs/superpowers/plans)
- Status: Plan 1 is on `main`; Plan 2 (Level 2 assessment) is on the `feat/assessment` branch and not yet merged or deployed. See [docs/README.md](docs/README.md).

## Local development

Requirements: Node ≥ 24, pnpm, Docker Desktop.

```bash
pnpm install
cp .env.example .env.local   # fill BETTER_AUTH_SECRET and DATA_ENCRYPTION_KEY
docker compose up -d
pnpm db:migrate
pnpm seed
pnpm dev
```

Note: `pnpm seed` can be re-run, but each run deletes ALL applications on the three seed job slugs, including those of non-seed users, and ALL knowledge documents, practice questions and practice usage counters.

Scripts (from `package.json`):

- `pnpm dev`: run the Next.js dev server
- `pnpm db:migrate`: apply database migrations (needs `docker compose up -d`)
- `pnpm seed`: load synthetic demo data
- `pnpm admin:create-staff`: create a staff user
- `pnpm test`: unit tests
- `pnpm test:int`: integration tests (needs Docker)
- `pnpm test:e2e`: Playwright end-to-end tests
- `pnpm depcruise`: check module dependency rules
