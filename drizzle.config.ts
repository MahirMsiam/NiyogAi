import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'postgresql',
  schema: ['./src/shared/db/schemas.ts', './src/**/schema.ts'],
  out: './drizzle',
  schemaFilter: [
    'identity',
    'jobs',
    'pipeline',
    'evaluation',
    'scheduling',
    'onboarding',
    'assistant',
    'notify',
    'trust',
    'storage',
    'ai',
    'platform',
  ],
  migrations: { schema: 'platform' },
  dbCredentials: { url: process.env.DATABASE_MIGRATOR_URL ?? '' },
});
