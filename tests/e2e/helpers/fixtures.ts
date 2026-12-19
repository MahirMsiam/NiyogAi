import { readFileSync } from 'node:fs';
import { Client } from 'pg';

/** Reads .env.local so tests can reach the same local database as `pnpm dev`. */
export function env(key: string): string {
  if (process.env[key]) return process.env[key]!;
  const line = readFileSync('.env.local', 'utf8')
    .split('\n')
    .find((l) => l.startsWith(`${key}=`));
  return line?.slice(key.length + 1).trim() ?? '';
}

/** Inserts a published job directly (seed-style) for page tests; returns its slug. */
export async function insertPublishedJob(
  slug: string,
  titleEn: string,
  titleBn: string,
  config: object = {},
): Promise<string> {
  const c = new Client({ connectionString: env('DATABASE_MIGRATOR_URL') });
  await c.connect();
  try {
    await c.query(
      `DELETE FROM jobs.job_config_versions WHERE job_posting_id IN (SELECT id FROM jobs.job_postings WHERE slug = $1)`,
      [slug],
    );
    await c.query(`DELETE FROM jobs.job_postings WHERE slug = $1`, [slug]);
    const pos = await c.query(
      `INSERT INTO jobs.positions(title_bn,title_en,grade,access_level,salary_min,salary_max) VALUES ($1,$2,'9',2,28000,35000) RETURNING id`,
      [titleBn, titleEn],
    );
    const job = await c.query(
      `INSERT INTO jobs.job_postings(slug,position_id,title_bn,title_en,description_bn,description_en,location,vacancies,opens_at,closes_at,status,created_by)
       VALUES ($1,$2,$3,$4,'বিবরণ','A field role visiting doctors.','Dhaka',10,now() - interval '1 day', now() + interval '30 days','published', gen_random_uuid()) RETURNING id`,
      [slug, pos.rows[0].id, titleBn, titleEn],
    );
    const v = await c.query(
      `INSERT INTO jobs.job_config_versions(job_posting_id,version_no,config,created_by) VALUES ($1,1,$2::jsonb,gen_random_uuid()) RETURNING id`,
      [job.rows[0].id, JSON.stringify(config)],
    );
    await c.query(`UPDATE jobs.job_postings SET current_config_version_id = $1 WHERE id = $2`, [
      v.rows[0].id,
      job.rows[0].id,
    ]);
    return slug;
  } finally {
    await c.end();
  }
}
