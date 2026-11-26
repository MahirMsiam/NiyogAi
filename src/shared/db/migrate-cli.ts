import { config } from '@/shared/config/config';
import { runMigrations } from './migrate';

runMigrations(config().DATABASE_MIGRATOR_URL)
  .then(() => console.log('migrations applied'))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
