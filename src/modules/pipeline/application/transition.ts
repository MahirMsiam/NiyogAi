import { eq } from 'drizzle-orm';
import type { AuditWriter } from '@/shared/audit';
import { withTx, type Db, type Tx } from '@/shared/db/client';
import { makeEvent, type EventPublisher } from '@/shared/jobs';
import { DomainError, err, ok, type Actor, type Band, type Clock, type Result } from '@/shared/kernel';
import type { ApplicationStatus } from '../domain/status';
import { isGuardedEvent } from '../domain/guards';
import { decideTransition, findTransition, type TransitionEvent } from '../domain/transitions';
import { applications, decisions } from '../infrastructure/schema';
import type { GuardRegistry } from './guards';

export type TransitionCommand = {
  applicationId: string;
  event: TransitionEvent;
  actor: Actor;
  expectedVersion?: number;
  reason?: string;
  decision?: {
    stage: 'screening' | 'assessment' | 'viva';
    outcome: Band | 'selected' | 'not_selected';
    aiBand?: Band;
  };
};

export type TransitionResult = Result<{ status: ApplicationStatus; version: number }>;
type Deps = { db: Db; audit: AuditWriter; publisher: EventPublisher; clock: Clock; guards: GuardRegistry };

/**
 * The only way an application changes status. Runs on the caller's transaction and appends the
 * audit entry last, so do any other writes before calling it. Callers check ownership.
 */
export async function transitionInTx(deps: Deps, tx: Tx, cmd: TransitionCommand): Promise<TransitionResult> {
  // The row lock makes concurrent callers take turns, with or without expectedVersion.
  const [app] = await tx
    .select({ status: applications.status, version: applications.version })
    .from(applications)
    .where(eq(applications.id, cmd.applicationId))
    .for('update');
  if (!app) return err(new DomainError('not_found', 'Application not found'));
  if (cmd.expectedVersion !== undefined && cmd.expectedVersion !== app.version)
    return err(new DomainError('conflict_version', 'The application changed; reload and try again'));
  const next = decideTransition(app.status, cmd.event, cmd.actor);
  if (!next.ok) return next;
  const reason = cmd.reason?.trim();
  if (findTransition(app.status, cmd.event)!.requiresReason && (reason?.length ?? 0) < 10)
    return err(new DomainError('validation_failed', 'Give a reason of at least 10 characters'));

  if (isGuardedEvent(cmd.event)) {
    const guard = deps.guards.get(cmd.event);
    if (!guard)
      return err(
        new DomainError('forbidden', 'No guard is registered for this decision', { reason: 'guard_missing' }),
      );
    const allowed = await guard(tx, { applicationId: cmd.applicationId, event: cmd.event, actor: cmd.actor });
    if (!allowed.ok) return allowed;
  }

  const version = app.version + 1;
  const now = deps.clock.now();
  await tx
    .update(applications)
    .set({
      status: next.value,
      version,
      statusChangedAt: now,
      ...(next.value === 'assessment_invited' && { assessmentInvitedAt: now }),
    })
    .where(eq(applications.id, cmd.applicationId));
  if (cmd.decision) {
    const { stage, outcome, aiBand } = cmd.decision;
    await tx.insert(decisions).values({
      applicationId: cmd.applicationId,
      stage,
      outcome,
      aiBand,
      // A borderline band takes no side, so deciding it overrules nothing (DEC-06).
      isOverride: aiBand !== undefined && aiBand !== 'borderline' && outcome !== aiBand,
      actorType: cmd.actor.type,
      actorId: cmd.actor.id,
      reason,
      decidedAt: deps.clock.now(),
    });
  }
  const change = { from: app.status, to: next.value, event: cmd.event };
  const payload = { applicationId: cmd.applicationId, ...change };
  await deps.publisher.publish(tx, makeEvent('ApplicationTransitioned', cmd.actor, payload, deps.clock));
  await deps.audit.append(tx, {
    actor: cmd.actor,
    action: 'application.transitioned',
    entityType: 'application',
    entityId: cmd.applicationId,
    data: change,
  });
  return ok({ status: next.value, version });
}

export const transition = (deps: Deps) => (cmd: TransitionCommand) =>
  withTx(deps.db, (tx) => transitionInTx(deps, tx, cmd));
