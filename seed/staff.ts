import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { withTx, type Db } from '@/shared/db/client';
import { session, staffMfa, user } from '@/modules/identity/infrastructure/schema';
import { createMfa } from '@/modules/identity/application/mfa';
import { normaliseEmail, type Role } from '@/modules/identity';
import type { AuditWriter } from '@/shared/audit';
import { DomainError, SYSTEM, type Clock } from '@/shared/kernel';

export const SEED_STAFF: { email: string; role: Role; accessLevel: number }[] = [
  { email: 'hr.admin@shapla.test', role: 'hr_admin', accessLevel: 5 },
  { email: 'hr.recruiter@shapla.test', role: 'hr_recruiter', accessLevel: 4 },
  { email: 'panel1@shapla.test', role: 'panel', accessLevel: 3 },
  { email: 'panel2@shapla.test', role: 'panel', accessLevel: 3 },
  { email: 'sysadmin@shapla.test', role: 'sys_admin', accessLevel: 5 },
];

/**
 * Creates or updates a staff user and starts a fresh authenticator enrolment (unconfirmed until first use).
 * One transaction: a conflict (role change without `changeRole`, or a confirmed authenticator) writes nothing.
 * A role change signs the user out everywhere and is audited.
 */
export async function upsertStaff(
  deps: { db: Db; clock: Clock; dataEncryptionKey: string; audit: AuditWriter },
  s: { email: string; role: Role; accessLevel: number },
  opts: { resetMfa: boolean; changeRole?: boolean },
): Promise<{ id: string; secret: string; uri: string }> {
  const email = normaliseEmail(z.email().parse(s.email));
  return withTx(deps.db, async (tx) => {
    const [old] = await tx.select({ id: user.id, role: user.role }).from(user).where(eq(user.email, email));
    const roleChanged = !!old && old.role !== s.role;
    if (roleChanged && !opts.changeRole)
      throw new DomainError('conflict', `User already has role ${old.role}; pass --change-role to change it`);
    if (old && !opts.resetMfa) {
      const [m] = await tx.select().from(staffMfa).where(eq(staffMfa.userId, old.id));
      if (m?.confirmed)
        throw new DomainError('conflict', 'Authenticator already set up; ask an admin to reset it');
    }
    const [row] = await tx
      .insert(user)
      .values({ email, name: email, emailVerified: true, role: s.role, accessLevel: s.accessLevel })
      .onConflictDoUpdate({ target: user.email, set: { role: s.role, accessLevel: s.accessLevel } })
      .returning({ id: user.id });
    const id = row!.id;
    // The transaction handle serves as the database here; reset() opens a savepoint inside it.
    const mfa = createMfa({ ...deps, db: tx as unknown as Db });
    if (opts.resetMfa) await mfa.reset(id);
    const enrolled = await mfa.enrol(id, email);
    // Authenticator, sessions, audit: the lock order of mfa.ts, so the two cannot deadlock.
    if (roleChanged) await tx.delete(session).where(eq(session.userId, id));
    await deps.audit.append(tx, {
      actor: SYSTEM,
      action: 'staff.upserted',
      entityType: 'user',
      entityId: id,
      data: { oldRole: old?.role ?? null, newRole: s.role },
    });
    return { id, ...enrolled };
  });
}
