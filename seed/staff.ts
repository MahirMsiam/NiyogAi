import type { Db } from '@/shared/db/client';
import { user } from '@/modules/identity/infrastructure/schema';
import { createMfa } from '@/modules/identity/application/mfa';
import { normaliseEmail, type Role } from '@/modules/identity';
import type { Clock } from '@/shared/kernel';

export const SEED_STAFF: { email: string; role: Role; accessLevel: number }[] = [
  { email: 'hr.admin@shapla.test', role: 'hr_admin', accessLevel: 5 },
  { email: 'hr.recruiter@shapla.test', role: 'hr_recruiter', accessLevel: 4 },
  { email: 'panel1@shapla.test', role: 'panel', accessLevel: 3 },
  { email: 'panel2@shapla.test', role: 'panel', accessLevel: 3 },
  { email: 'sysadmin@shapla.test', role: 'sys_admin', accessLevel: 5 },
];

/** Creates or updates a staff user and starts a fresh authenticator enrolment (unconfirmed until first use). */
export async function upsertStaff(
  deps: { db: Db; clock: Clock; dataEncryptionKey: string },
  s: { email: string; role: Role; accessLevel: number },
  opts: { resetMfa: boolean },
): Promise<{ id: string; secret: string; uri: string }> {
  const email = normaliseEmail(s.email);
  const [row] = await deps.db
    .insert(user)
    .values({ email, name: email, emailVerified: true, role: s.role, accessLevel: s.accessLevel })
    .onConflictDoUpdate({ target: user.email, set: { role: s.role, accessLevel: s.accessLevel } })
    .returning({ id: user.id });
  const mfa = createMfa(deps);
  if (opts.resetMfa) await mfa.reset(row!.id);
  return { id: row!.id, ...(await mfa.enrol(row!.id, email)) };
}
