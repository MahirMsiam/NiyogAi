import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { Db, Tx } from '@/shared/db/client';
import { files } from './schema';

export interface FileStore {
  put(
    tx: Tx,
    f: { ownerModule: string; bytes: Uint8Array; mime: string },
  ): Promise<{ fileId: string; sha256: string }>;
  get(fileId: string): Promise<{ bytes: Uint8Array; mime: string } | null>;
  delete(tx: Tx, fileId: string): Promise<void>;
}

/** Files in Postgres (ADR-018), so they commit or roll back with the record that owns them. */
export function createFileStore(db: Db): FileStore {
  return {
    async put(tx, f) {
      const bytes = Buffer.from(f.bytes);
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      const [row] = await tx
        .insert(files)
        .values({ ownerModule: f.ownerModule, mime: f.mime, size: bytes.length, sha256, bytes })
        .returning({ id: files.id });
      return { fileId: row!.id, sha256 };
    },
    async get(fileId) {
      const [row] = await db
        .select({ bytes: files.bytes, mime: files.mime })
        .from(files)
        .where(eq(files.id, fileId));
      return row ?? null;
    },
    async delete(tx, fileId) {
      await tx.delete(files).where(eq(files.id, fileId));
    },
  };
}
