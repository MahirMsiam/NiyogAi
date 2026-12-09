// Fixtures for niyog-process-env-outside-config (CI scans only src/, excluding src/shared/config).
// ruleid: niyog-process-env-outside-config
export const url = process.env.DATABASE_URL;

// ok: niyog-process-env-outside-config
export const fine = 1;
