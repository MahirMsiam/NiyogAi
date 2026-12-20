import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { decrypt } from '@/shared/crypto/aead';
import { withTx, type Tx } from '@/shared/db/client';
import type { DomainEvent, JobsRuntime } from '@/shared/jobs';
import { SYSTEM } from '@/shared/kernel';
import { OUTCOMES } from '../domain/document';
import { documents } from '../infrastructure/schema';
import { readStored } from './documents';
import type { OnboardingDeps } from './drafting';

const payload = z.object({ documentId: z.uuid() });
// A fixed code, never free text: it is stored and shown to HR.
const result = z.object({ outcome: z.enum(OUTCOMES), reason: z.string().regex(/^[a-z_]{1,60}$/) });
const HR_ROLES = ['hr_recruiter', 'hr_admin'] as const;

/** The verify job: ask the verifier, record its answer, and send only mismatches and unreadable files to HR. */
export function createVerification(deps: OnboardingDeps) {
  async function verify(tx: Tx, documentId: string): Promise<void> {
    const [row] = await tx.select().from(documents).where(eq(documents.id, documentId)).for('update');
    // Replaced, purged, or already answered (a redelivery): nothing to do.
    if (!row || row.status !== 'pending' || row.nidPurgedAt) return;
    const file = await readStored(deps, row);
    if (!file) throw new Error('The document file is missing');
    let answer: unknown;
    try {
      answer = await deps.verifier.verify({
        type: row.type as 'nid' | 'certificate',
        claim: row.claim as Record<string, unknown>,
        fileBytes: file.bytes,
        mime: file.mime,
        nidNumber: row.nidNumberEnc ? decrypt(row.nidNumberEnc, deps.dataEncryptionKey) : undefined,
      });
    } catch {
      // The original error may carry the number or file text, so it never leaves this scope. The job retries.
      throw new Error('The document verifier failed');
    }
    const parsed = result.safeParse(answer);
    if (!parsed.success) throw new Error('The document verifier gave an unusable answer');
    const { outcome, reason } = parsed.data;
    const status = outcome === 'match' ? 'verified' : 'needs_review';
    await tx
      .update(documents)
      .set({ status, outcome, outcomeReason: reason, verifier: deps.verifier.name })
      .where(eq(documents.id, row.id));
    await deps.audit.append(tx, {
      actor: SYSTEM,
      action: `document.${status}`,
      entityType: 'document',
      entityId: row.id,
      data: { documentId: row.id, employeeId: row.employeeId, outcome },
    });
    if (status === 'verified') return;
    for (const r of await deps.identity.emailsWithRole([...HR_ROLES]))
      await deps.notify.enqueueEmail(tx, {
        to: r.email,
        template: 'document_review',
        locale: r.locale,
        data: { portalUrl: `${deps.appUrl}/${r.locale}/staff/documents` },
        idempotencyKey: `document_review:${row.id}:${r.email}`,
      });
  }

  return {
    verify,
    /** Runs the job's work now (the seed has no worker). */
    verifyNow: (documentId: string) => withTx(deps.db, (tx) => verify(tx, documentId)),
    register(runtime: JobsRuntime): void {
      runtime.registerHandler(
        'onboarding.verify_document',
        'DocumentUploaded',
        async (e: DomainEvent, tx: Tx) => {
          // A malformed payload can never succeed, so it is dropped instead of retried.
          const p = payload.safeParse(e.payload);
          if (p.success) await verify(tx, p.data.documentId);
        },
      );
    },
  };
}
