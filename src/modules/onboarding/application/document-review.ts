import { and, eq, ne } from 'drizzle-orm';
import { z } from 'zod';
import { requireRole, requireStaff, type SessionUser } from '@/modules/identity';
import { DomainError, err, ok, type Result } from '@/shared/kernel';
import { DOCUMENT_STATUSES, type DocumentStatus, type DocumentType } from '../domain/document';
import { documents, employees } from '../infrastructure/schema';
import { readStored } from './documents';
import { conflict, HR, notFound, run, Undo, type OnboardingDeps } from './drafting';

export type StaffDocumentRow = {
  id: string;
  type: DocumentType;
  slot: number;
  status: DocumentStatus;
  nidLast4: string | null;
  claim: Record<string, unknown>;
  outcome: string | null;
  outcomeReason: string | null;
  employeeName: string;
  createdAt: Date;
};

const LISTABLE = DOCUMENT_STATUSES.filter((s) => s !== 'replaced');
const uuid = z.uuid();
const resolveInput = z.object({
  action: z.enum(['accept', 'request_new']),
  reason: z.string().trim().max(1000).optional(),
});

/** HR works the documents the verifier could not confirm. Only a person accepts one or asks for a new upload. */
export function createDocumentReview(deps: OnboardingDeps) {
  const hr = (user: SessionUser): Result<SessionUser> => {
    const staff = requireStaff(user);
    return staff.ok ? requireRole(staff.value, HR) : staff;
  };
  const actorOf = (user: SessionUser) => ({ type: 'human' as const, id: user.id });

  async function list(user: SessionUser, i: { status?: string } = {}): Promise<Result<StaffDocumentRow[]>> {
    const auth = hr(user);
    if (!auth.ok) return auth;
    const status = i.status ?? 'needs_review';
    if (!(LISTABLE as readonly string[]).includes(status))
      return err(new DomainError('validation_failed', 'Unknown status'));
    const rows = await deps.db
      .select({ d: documents, applicationId: employees.applicationId })
      .from(documents)
      .innerJoin(employees, eq(employees.id, documents.employeeId))
      .where(eq(documents.status, status))
      .orderBy(documents.createdAt);
    const out: StaffDocumentRow[] = [];
    for (const { d, applicationId } of rows) {
      const subject = await deps.pipeline.getForAssessment(applicationId);
      out.push({
        id: d.id,
        type: d.type as DocumentType,
        slot: d.slot,
        status: d.status as DocumentStatus,
        nidLast4: d.nidLast4,
        claim: d.claim as Record<string, unknown>,
        outcome: d.outcome,
        outcomeReason: d.outcomeReason,
        employeeName: subject?.known.fullName ?? '',
        createdAt: d.createdAt,
      });
    }
    return ok(out);
  }

  /** The scan, decrypted for this one request. Every open is audited, in the same transaction as the read. */
  async function openFile(
    user: SessionUser,
    id: string,
  ): Promise<Result<{ bytes: Uint8Array; mime: string }>> {
    const auth = hr(user);
    if (!auth.ok) return auth;
    if (!uuid.safeParse(id).success) return notFound('Document');
    return run(deps.db, async (tx) => {
      const [row] = await tx
        .select()
        .from(documents)
        .where(and(eq(documents.id, id), ne(documents.status, 'replaced')));
      const file = row && (await readStored(deps, row));
      if (!row || !file) return notFound('Document');
      await deps.audit.append(tx, {
        actor: actorOf(user),
        action: 'document.viewed',
        entityType: 'document',
        entityId: row.id,
        data: { documentId: row.id, employeeId: row.employeeId },
      });
      return ok(file);
    });
  }

  async function resolve(user: SessionUser, id: string, input: unknown): Promise<Result<void>> {
    const auth = hr(user);
    if (!auth.ok) return auth;
    if (!uuid.safeParse(id).success) return notFound('Document');
    const parsed = resolveInput.safeParse(input);
    if (!parsed.success) return err(new DomainError('validation_failed', 'Check the request'));
    const { action, reason } = parsed.data;
    if (action === 'accept' && (reason?.length ?? 0) < 10)
      return err(new DomainError('validation_failed', 'A reason is required', { reason: 'no_reason' }));
    return run(deps.db, async (tx) => {
      // The row lock is the arbiter: of two HR users acting at once, the second sees the first's result.
      const [row] = await tx.select().from(documents).where(eq(documents.id, id)).for('update');
      if (!row || row.status === 'replaced') return notFound('Document');
      if (row.status !== 'needs_review')
        return conflict('This document is not waiting for review', 'not_in_review');
      const now = deps.clock.now();
      if (action === 'accept') {
        await tx
          .update(documents)
          .set({ status: 'accepted', reviewedBy: user.id, reviewedAt: now, reviewReason: reason })
          .where(eq(documents.id, id));
        await deps.audit.append(tx, {
          actor: actorOf(user),
          action: 'document.accepted',
          entityType: 'document',
          entityId: id,
          data: { documentId: id, employeeId: row.employeeId },
        });
        return ok(undefined);
      }
      // request_new: the row stays in review until a replacement arrives; asking twice would only send a second mail.
      if (row.reviewedAt) return conflict('A new upload was already requested', 'already_requested');
      const [emp] = await tx.select().from(employees).where(eq(employees.id, row.employeeId));
      const subject = emp && (await deps.pipeline.getForAssessment(emp.applicationId));
      const to = emp && (await deps.identity.getEmail(emp.userId));
      if (!subject || !to) throw new Undo(new DomainError('not_found', 'Employee not found'));
      await tx.update(documents).set({ reviewedBy: user.id, reviewedAt: now }).where(eq(documents.id, id));
      await deps.notify.enqueueEmail(tx, {
        to,
        template: 'document_reupload',
        locale: subject.locale,
        data: { portalUrl: `${deps.appUrl}/${subject.locale}/me/onboarding` },
        idempotencyKey: `document_reupload:${id}`,
      });
      await deps.audit.append(tx, {
        actor: actorOf(user),
        action: 'document.reupload_requested',
        entityType: 'document',
        entityId: id,
        data: { documentId: id, employeeId: row.employeeId },
      });
      return ok(undefined);
    });
  }

  return { list, openFile, resolve };
}
