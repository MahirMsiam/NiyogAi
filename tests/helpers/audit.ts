import { sql } from 'drizzle-orm';
import type { Db } from '@/shared/db/client';

/** Who did `action` to `entityId`, and what was recorded, oldest first. */
export const audited = async (db: Db, action: string, entityId: string) =>
  (
    await db.execute<{ actor: string; by: string | null; data: Record<string, unknown> }>(
      sql`SELECT actor_type AS actor, actor_id AS by, data FROM trust.audit_log
          WHERE action = ${action} AND entity_id = ${entityId} ORDER BY seq`,
    )
  ).rows;
