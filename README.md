# Niyog AI

AI-assisted hiring with a fair chance for every candidate. Demo product on synthetic data.

- Product and engineering docs: [docs/README.md](docs/README.md)
- Current implementation plan: [docs/superpowers/plans](docs/superpowers/plans)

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

Note: `pnpm seed` can be re-run, but each run deletes ALL applications on the three seed job slugs, including those of non-seed users.

Tests: `pnpm test` (unit), `pnpm test:int` (needs Docker), `pnpm test:e2e`.
