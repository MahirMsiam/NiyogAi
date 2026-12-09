import { config } from '@/shared/config/config';
import { createDb, createPool } from '@/shared/db/client';
import { STAFF_ROLES, type Role } from '@/modules/identity';
import { systemClock } from '@/shared/kernel';
import { upsertStaff } from '../../seed/staff';

const ACCESS: Record<string, number> = { panel: 3, hr_recruiter: 4, hr_admin: 5, sys_admin: 5 };

function flag(name: string): string {
  const i = process.argv.indexOf(`--${name}`);
  const v = i >= 0 ? process.argv[i + 1] : undefined;
  if (!v) throw new Error(`Missing --${name}`);
  return v;
}

/** `pnpm admin:create-staff --email a@b.test --role hr_admin` prints a one-time authenticator URI. */
async function main() {
  const email = flag('email');
  const role = flag('role') as Role;
  if (!STAFF_ROLES.includes(role)) throw new Error(`--role must be one of ${STAFF_ROLES.join(', ')}`);
  const cfg = config();
  const pool = createPool(cfg.DATABASE_URL, 2);
  try {
    // An already confirmed authenticator is refused: only an explicit reset may replace it.
    const r = await upsertStaff(
      { db: createDb(pool), clock: systemClock, dataEncryptionKey: cfg.DATA_ENCRYPTION_KEY },
      { email, role, accessLevel: ACCESS[role]! },
      { resetMfa: false },
    );
    console.log(
      `Scan once in an authenticator app. It is not stored in plain text and will not be shown again:\n${r.uri}`,
    );
  } finally {
    await pool.end();
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : 'Failed');
  process.exit(1);
});
