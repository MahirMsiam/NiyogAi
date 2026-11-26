import type { PoolClient } from 'pg';
import type { PgBoss } from 'pg-boss';
import type { Tx } from '@/shared/db/client';

/** pg-boss's executor type (not exported by the package), taken from send()'s options. */
type BossDb = NonNullable<NonNullable<Parameters<PgBoss['send']>[2]>['db']>;

/**
 * Lets pg-boss write its job row on the caller's open transaction, so the job exists only if the
 * transaction commits (ADR-011). Drizzle doesn't expose the client publicly; `session.client` is
 * its node-postgres PoolClient, covered by the rolled-back-tx test in jobs.int.test.ts.
 */
export function txExecutor(tx: Tx): BossDb {
  const client = (tx as unknown as { session: { client: PoolClient } }).session.client;
  return { executeSql: (text: string, values?: unknown[]) => client.query(text, values) };
}
