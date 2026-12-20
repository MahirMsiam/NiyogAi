import { and, eq, ne } from 'drizzle-orm';
import { fileTypeFromBuffer } from 'file-type';
import { z } from 'zod';
import { requireRole, type SessionUser } from '@/modules/identity';
import { decryptBytes, encrypt, encryptBytes } from '@/shared/crypto/aead';
import type { Tx } from '@/shared/db/client';
import { makeEvent } from '@/shared/jobs';
import { DomainError, err, ok, type Result } from '@/shared/kernel';
import {
  isValidNid,
  MAX_DOCUMENT_BYTES,
  nidLast4,
  normaliseDigits,
  SLOTS,
  type DocumentStatus,
  type DocumentType,
} from '../domain/document';
import { documents, employees } from '../infrastructure/schema';
import { notFound, run, type OnboardingDeps } from './drafting';

const MIMES = ['application/pdf', 'image/jpeg', 'image/png'];

export type DocumentView = {
  id: string;
  type: DocumentType;
  slot: number;
  status: DocumentStatus;
  /** Never the number or its ciphertext. */
  nidLast4: string | null;
  claim: Record<string, unknown>;
  /** False once the file is gone (NID retention), so there is nothing to download. */
  hasFile: boolean;
  createdAt: Date;
};

type Row = typeof documents.$inferSelect;
export const toDocumentView = (r: Row): DocumentView => ({
  id: r.id,
  type: r.type as DocumentType,
  slot: r.slot,
  status: r.status as DocumentStatus,
  nidLast4: r.nidLast4,
  claim: r.claim as Record<string, unknown>,
  hasFile: r.fileId !== null,
  createdAt: r.createdAt,
});

const invalid = (message: string, reason: string) =>
  err(new DomainError('validation_failed', message, { reason }));

const certificateClaim = z.object({
  title: z.string().trim().min(1).max(200),
  year: z.number().int().min(1950).max(2100),
});

export type UploadInput = {
  type: string;
  slot: number;
  /** Certificate title and year. */
  claim?: unknown;
  nidNumber?: unknown;
  file: { bytes: Uint8Array; fileName: string };
};

/** Reads a stored scan back to plain bytes: an NID scan is encrypted, a certificate is not. */
export async function readStored(deps: Pick<OnboardingDeps, 'files' | 'dataEncryptionKey'>, row: Row) {
  if (!row.fileId) return null;
  const f = await deps.files.get(row.fileId);
  if (!f) return null;
  return {
    bytes: row.type === 'nid' ? decryptBytes(f.bytes, deps.dataEncryptionKey) : Buffer.from(f.bytes),
    mime: row.mime,
  };
}

/** Removes the NID number and scan from a row (replace, retention). The row stays for audit. */
export async function purgeNid(tx: Tx, deps: Pick<OnboardingDeps, 'files' | 'clock'>, row: Row) {
  if (row.type !== 'nid') return;
  await tx
    .update(documents)
    .set({ nidNumberEnc: null, fileId: null, nidPurgedAt: deps.clock.now() })
    .where(eq(documents.id, row.id));
  if (row.fileId) await deps.files.delete(tx, row.fileId);
}

export function createDocuments(deps: OnboardingDeps) {
  const employeeOf = async (user: SessionUser) => {
    const [e] = await deps.db.select().from(employees).where(eq(employees.userId, user.id));
    return e ?? null;
  };

  async function upload(user: SessionUser, i: UploadInput): Promise<Result<DocumentView>> {
    const role = requireRole(user, ['employee']);
    if (!role.ok) return role;
    const emp = await employeeOf(user);
    if (!emp) return notFound('Employee');
    if (i.type !== 'nid' && i.type !== 'certificate') return invalid('Unknown document type', 'bad_type');
    const type: DocumentType = i.type;
    if (!Number.isInteger(i.slot) || i.slot < 1 || i.slot > SLOTS[type])
      return invalid('Unknown document slot', 'bad_slot');

    let claim: Record<string, unknown> = {};
    let nid: string | null = null;
    if (type === 'nid') {
      if (typeof i.nidNumber !== 'string' || !isValidNid(i.nidNumber))
        return invalid('The NID number must be 10, 13 or 17 digits', 'bad_nid');
      nid = normaliseDigits(i.nidNumber);
    } else {
      const c = certificateClaim.safeParse(i.claim);
      if (!c.success) return invalid('Give the certificate title and the year', 'bad_claim');
      claim = c.data;
    }

    const { bytes } = i.file;
    if (bytes.length === 0 || bytes.length > MAX_DOCUMENT_BYTES)
      return invalid('The file must be between 1 byte and 5 MB', 'file_size');
    // The signature decides the type; the file name is never stored or trusted.
    const found = await fileTypeFromBuffer(bytes).catch(() => undefined);
    if (!found || !MIMES.includes(found.mime)) return invalid('Upload a PDF, JPEG or PNG file', 'file_type');

    return run(deps.db, async (tx) => {
      // One writer per employee: the replace and the insert cannot interleave.
      await tx.select({ id: employees.id }).from(employees).where(eq(employees.id, emp.id)).for('update');
      const [old] = await tx
        .select()
        .from(documents)
        .where(
          and(
            eq(documents.employeeId, emp.id),
            eq(documents.type, type),
            eq(documents.slot, i.slot),
            ne(documents.status, 'replaced'),
          ),
        );
      if (old) {
        await tx.update(documents).set({ status: 'replaced' }).where(eq(documents.id, old.id));
        await purgeNid(tx, deps, old);
        if (old.type === 'certificate' && old.fileId) {
          // The row and file_sha256 stay for audit; the file itself is not kept.
          await tx.update(documents).set({ fileId: null }).where(eq(documents.id, old.id));
          await deps.files.delete(tx, old.fileId);
        }
      }
      const stored = await deps.files.put(tx, {
        ownerModule: 'onboarding',
        bytes: type === 'nid' ? encryptBytes(bytes, deps.dataEncryptionKey) : bytes,
        mime: type === 'nid' ? 'application/octet-stream' : found.mime,
      });
      const [row] = await tx
        .insert(documents)
        .values({
          employeeId: emp.id,
          type,
          slot: i.slot,
          fileId: stored.fileId,
          // The hash of what is stored (the ciphertext for an NID), so it reveals nothing about the scan.
          fileSha256: stored.sha256,
          mime: found.mime,
          nidNumberEnc: nid ? encrypt(nid, deps.dataEncryptionKey) : null,
          nidLast4: nid ? nidLast4(nid) : null,
          claim,
        })
        .returning();
      const actor = { type: 'human' as const, id: user.id };
      await deps.audit.append(tx, {
        actor,
        action: 'document.uploaded',
        entityType: 'document',
        entityId: row!.id,
        data: { documentId: row!.id, employeeId: emp.id, type, slot: i.slot },
      });
      await deps.publisher.publish(
        tx,
        makeEvent('DocumentUploaded', actor, { documentId: row!.id, employeeId: emp.id }, deps.clock),
      );
      return ok(toDocumentView(row!));
    });
  }

  async function listMine(user: SessionUser): Promise<Result<DocumentView[]>> {
    const role = requireRole(user, ['employee']);
    if (!role.ok) return role;
    const emp = await employeeOf(user);
    if (!emp) return notFound('Employee');
    const rows = await deps.db
      .select()
      .from(documents)
      .where(and(eq(documents.employeeId, emp.id), ne(documents.status, 'replaced')))
      .orderBy(documents.type, documents.slot);
    return ok(rows.map(toDocumentView));
  }

  /** The owner's own download. Another employee's document, or one already purged, does not exist. */
  async function fileForOwner(
    user: SessionUser,
    id: string,
  ): Promise<Result<{ bytes: Uint8Array; mime: string }>> {
    const role = requireRole(user, ['employee']);
    if (!role.ok) return role;
    const emp = await employeeOf(user);
    if (!emp || !z.uuid().safeParse(id).success) return notFound('Document');
    const [row] = await deps.db
      .select()
      .from(documents)
      .where(and(eq(documents.id, id), eq(documents.employeeId, emp.id), ne(documents.status, 'replaced')));
    const file = row && (await readStored(deps, row));
    return file ? ok(file) : notFound('Document');
  }

  return { upload, listMine, fileForOwner };
}
