import { readFileSync } from 'node:fs';
import path from 'node:path';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { Client, type Pool } from 'pg';
import { createDb, createPool, type Db } from '@/shared/db/client';
import { runMigrations } from '@/shared/db/migrate';

export type TestDb = {
  db: Db;
  pool: Pool;
  appUrl: string;
  migratorUrl: string;
  superUrl: string;
  stop(): Promise<void>;
};

/** Starts pgvector/pg17 in Docker, applies db/init/01-roles.sql and all migrations. One per test file. */
export async function startTestDb(): Promise<TestDb> {
  const container: StartedPostgreSqlContainer = await new PostgreSqlContainer('pgvector/pgvector:pg17')
    .withDatabase('niyog')
    .withUsername('postgres')
    .withPassword('postgres')
    .start();
  const host = container.getHost();
  const port = container.getPort();
  const url = (user: string, pw: string) => `postgres://${user}:${pw}@${host}:${port}/niyog`;
  const superUrl = url('postgres', 'postgres');

  const su = new Client({ connectionString: superUrl });
  await su.connect();
  await su.query(readFileSync(path.resolve('db/init/01-roles.sql'), 'utf8'));
  await su.end();

  const migratorUrl = url('niyog_migrator', 'niyog_migrator_dev');
  const appUrl = url('niyog_app', 'niyog_app_dev');
  await runMigrations(migratorUrl);

  const pool = createPool(appUrl, 10);
  return {
    db: createDb(pool),
    pool,
    appUrl,
    migratorUrl,
    superUrl,
    async stop() {
      await pool.end();
      await container.stop();
    },
  };
}
