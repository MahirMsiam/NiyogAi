import path from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';
import { PgBoss } from 'pg-boss';

export const MIGRATIONS_FOLDER = path.resolve('drizzle');

const PGBOSS_GRANTS = `
  GRANT USAGE ON SCHEMA pgboss TO niyog_app;
  GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA pgboss TO niyog_app;
  GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA pgboss TO niyog_app;
  GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pgboss TO niyog_app;
  ALTER DEFAULT PRIVILEGES FOR ROLE niyog_migrator IN SCHEMA pgboss GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO niyog_app;
  ALTER DEFAULT PRIVILEGES FOR ROLE niyog_migrator IN SCHEMA pgboss GRANT USAGE, SELECT ON SEQUENCES TO niyog_app;
`;

/** Applies app migrations, then creates/upgrades the pg-boss schema, all as the migrator role. */
export async function runMigrations(migratorUrl: string): Promise<void> {
  const pool = new Pool({ connectionString: migratorUrl, max: 1 });
  try {
    await migrate(drizzle({ client: pool }), {
      migrationsFolder: MIGRATIONS_FOLDER,
      migrationsSchema: 'platform',
    });
    // The app runs pg-boss with migrate:false, so its schema is owned and upgraded here (ADR-011).
    const boss = new PgBoss({ connectionString: migratorUrl, max: 1, supervise: false, schedule: false });
    await boss.start();
    await boss.stop({ graceful: false });
    await pool.query(PGBOSS_GRANTS);
  } finally {
    await pool.end();
  }
}
