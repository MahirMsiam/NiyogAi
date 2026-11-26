import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';

export type Db = NodePgDatabase;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/** App pools get a 5 s statement timeout (03 §F). Sizes: web 10, worker 5. */
export const createPool = (url: string, max: number): Pool =>
  new Pool({ connectionString: url, max, options: '-c statement_timeout=5000' });

export const createDb = (pool: Pool): Db => drizzle({ client: pool });

export const withTx = <T>(db: Db, fn: (tx: Tx) => Promise<T>): Promise<T> => db.transaction(fn);
