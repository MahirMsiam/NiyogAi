import { and, eq, lt } from 'drizzle-orm';
import { z } from 'zod';
import type { AuditWriter } from '@/shared/audit';
import type { Tx } from '@/shared/db/client';
import type { DomainEvent, JobsRuntime } from '@/shared/jobs';
import { SYSTEM } from '@/shared/kernel';
import { user } from '../infrastructure/schema';

const payload = z.object({
  employeeId: z.uuid(),
  userId: z.uuid(),
  accessLevel: z.number().int().min(2).max(5),
});

/**
 * `EmployeeCreated`: a candidate becomes an employee at the position's access level. Only a user whose
 * role is `candidate` (or an employee with a lower level) is touched; a staff user never is. A bad
 * payload throws so the job retries and then dead-letters, and nothing changes.
 */
export function registerEmployeeHandler(runtime: JobsRuntime, deps: { audit: AuditWriter }): void {
  async function onEmployeeCreated(event: DomainEvent, tx: Tx): Promise<void> {
    const p = payload.parse(event.payload);
    const set = { role: 'employee', accessLevel: p.accessLevel };
    const [promoted] = await tx
      .update(user)
      .set(set)
      .where(and(eq(user.id, p.userId), eq(user.role, 'candidate')))
      .returning({ id: user.id });
    // A second employee record for the same person keeps the higher of the two levels.
    const [raised] = promoted
      ? []
      : await tx
          .update(user)
          .set(set)
          .where(and(eq(user.id, p.userId), eq(user.role, 'employee'), lt(user.accessLevel, p.accessLevel)))
          .returning({ id: user.id });
    if (!promoted && !raised) return;
    await deps.audit.append(tx, {
      actor: SYSTEM,
      action: 'identity.employee_access_granted',
      entityType: 'user',
      entityId: p.userId,
      data: { userId: p.userId, employeeId: p.employeeId, accessLevel: p.accessLevel },
    });
  }

  runtime.registerHandler('identity.employee_created', 'EmployeeCreated', onEmployeeCreated);
}
