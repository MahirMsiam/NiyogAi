import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { requireRole, requireStaff, type SessionUser } from '@/modules/identity';
import type { AuditWriter } from '@/shared/audit';
import { withTx, type Db, type Tx } from '@/shared/db/client';
import { DomainError, err, ok, type Clock, type Result } from '@/shared/kernel';
import { chunkBody } from '../domain/chunk';
import { LANGS, MAX_BODY_CHARS, MAX_TITLE_CHARS, type KnowledgeLang } from '../domain/knowledge';
import { chunks, knowledgeDocuments } from '../infrastructure/schema';

export type KnowledgeDeps = { db: Db; clock: Clock; audit: AuditWriter };

export type KnowledgeView = {
  id: string;
  title: string;
  lang: KnowledgeLang;
  body: string;
  level: number;
  status: 'draft' | 'published';
  version: number;
  updatedAt: Date;
  publishedAt: Date | null;
};

const uuid = z.uuid();
const title = z.string().trim().min(1).max(MAX_TITLE_CHARS);
const body = z.string().trim().min(1).max(MAX_BODY_CHARS);
const level = z.number().int().min(0).max(5);
const lang = z.enum(LANGS);
export const createInput = z.strictObject({ title, lang, body, level });
export const editInput = z
  .strictObject({ title, lang, body, level })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to change');

const notFound = () => err(new DomainError('not_found', 'Document not found'));
const invalid = () => err(new DomainError('validation_failed', 'Check the request'));

const view = (r: typeof knowledgeDocuments.$inferSelect): KnowledgeView => ({
  id: r.id,
  title: r.title,
  lang: r.lang as KnowledgeLang,
  body: r.body,
  level: r.minAccessLevel,
  status: r.status as 'draft' | 'published',
  version: r.version,
  updatedAt: r.updatedAt,
  publishedAt: r.publishedAt,
});

/**
 * HR writes, levels and publishes the knowledge base (JOB-03). Only an MFA-verified hr_admin may. A document is
 * retrievable only while published: any edit sends it back to draft and removes its chunks in the same transaction,
 * and every change takes the row lock, so two writers cannot leave stale chunks. Audit rows carry ids and levels, never text.
 */
export function createKnowledge(deps: KnowledgeDeps) {
  const admin = (user: SessionUser): Result<SessionUser> => {
    const staff = requireStaff(user);
    return staff.ok ? requireRole(staff.value, ['hr_admin']) : staff;
  };
  const actor = (user: SessionUser) => ({ type: 'human' as const, id: user.id });
  const audit = (tx: Tx, user: SessionUser, action: string, id: string, data: Record<string, unknown>) =>
    deps.audit.append(tx, {
      actor: actor(user),
      action,
      entityType: 'knowledge_document',
      entityId: id,
      data,
    });
  const locked = async (tx: Tx, id: string) =>
    (await tx.select().from(knowledgeDocuments).where(eq(knowledgeDocuments.id, id)).for('update'))[0];

  async function list(user: SessionUser): Promise<Result<KnowledgeView[]>> {
    const auth = admin(user);
    if (!auth.ok) return auth;
    const rows = await deps.db.select().from(knowledgeDocuments).orderBy(desc(knowledgeDocuments.updatedAt));
    return ok(rows.map(view));
  }

  async function create(user: SessionUser, input: unknown): Promise<Result<KnowledgeView>> {
    const auth = admin(user);
    if (!auth.ok) return auth;
    const p = createInput.safeParse(input);
    if (!p.success) return invalid();
    return withTx(deps.db, async (tx) => {
      const [row] = await tx
        .insert(knowledgeDocuments)
        .values({
          title: p.data.title,
          lang: p.data.lang,
          body: p.data.body,
          minAccessLevel: p.data.level,
          updatedBy: user.id,
          updatedAt: deps.clock.now(),
        })
        .returning();
      await audit(tx, user, 'knowledge.created', row!.id, { documentId: row!.id, level: p.data.level });
      return ok(view(row!));
    });
  }

  async function edit(user: SessionUser, id: string, input: unknown): Promise<Result<KnowledgeView>> {
    const auth = admin(user);
    if (!auth.ok) return auth;
    if (!uuid.safeParse(id).success) return notFound();
    const p = editInput.safeParse(input);
    if (!p.success) return invalid();
    return withTx(deps.db, async (tx) => {
      const old = await locked(tx, id);
      if (!old) return notFound();
      const wasPublished = old.status === 'published';
      // A published document is no longer what was reviewed: it leaves retrieval until published again.
      if (wasPublished) await tx.delete(chunks).where(eq(chunks.documentId, id));
      const [row] = await tx
        .update(knowledgeDocuments)
        .set({
          title: p.data.title,
          lang: p.data.lang,
          body: p.data.body,
          minAccessLevel: p.data.level,
          status: 'draft',
          version: old.version + 1,
          updatedBy: user.id,
          updatedAt: deps.clock.now(),
        })
        .where(eq(knowledgeDocuments.id, id))
        .returning();
      await audit(tx, user, 'knowledge.edited', id, {
        documentId: id,
        fromLevel: old.minAccessLevel,
        level: row!.minAccessLevel,
        unpublished: wasPublished,
      });
      return ok(view(row!));
    });
  }

  async function publish(user: SessionUser, id: string): Promise<Result<KnowledgeView>> {
    const auth = admin(user);
    if (!auth.ok) return auth;
    if (!uuid.safeParse(id).success) return notFound();
    return withTx(deps.db, async (tx) => {
      const old = await locked(tx, id);
      if (!old) return notFound();
      const parts = chunkBody(old.body);
      if (!parts?.length) return invalid();
      // Rewriting is safe when already published: the lock makes the second publish see the first and replace it.
      await tx.delete(chunks).where(eq(chunks.documentId, id));
      await tx.insert(chunks).values(
        parts.map((content) => ({
          documentId: id,
          documentVersion: old.version,
          minAccessLevel: old.minAccessLevel,
          lang: old.lang,
          content,
        })),
      );
      const now = deps.clock.now();
      const [row] = await tx
        .update(knowledgeDocuments)
        .set({ status: 'published', publishedBy: user.id, publishedAt: now, updatedAt: now })
        .where(eq(knowledgeDocuments.id, id))
        .returning();
      await audit(tx, user, 'knowledge.published', id, {
        documentId: id,
        level: old.minAccessLevel,
        version: old.version,
        chunks: parts.length,
      });
      return ok(view(row!));
    });
  }

  async function unpublish(user: SessionUser, id: string): Promise<Result<KnowledgeView>> {
    const auth = admin(user);
    if (!auth.ok) return auth;
    if (!uuid.safeParse(id).success) return notFound();
    return withTx(deps.db, async (tx) => {
      const old = await locked(tx, id);
      if (!old) return notFound();
      await tx.delete(chunks).where(eq(chunks.documentId, id));
      const [row] = await tx
        .update(knowledgeDocuments)
        .set({ status: 'draft', updatedBy: user.id, updatedAt: deps.clock.now() })
        .where(eq(knowledgeDocuments.id, id))
        .returning();
      await audit(tx, user, 'knowledge.unpublished', id, { documentId: id, level: old.minAccessLevel });
      return ok(view(row!));
    });
  }

  return { list, create, edit, publish, unpublish };
}
