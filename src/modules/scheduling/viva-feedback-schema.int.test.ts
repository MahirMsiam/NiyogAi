import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from 'pg';
import { startTestDb, type TestDb } from '../../../tests/helpers/db';

let t: TestDb;
let app: Client;
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

beforeAll(async () => {
  t = await startTestDb();
  app = new Client({ connectionString: t.appUrl });
  await app.connect();
}, 120_000);
afterAll(async () => {
  await app.end();
  await t.stop();
});

const insert = (appId: string, kind: string, status: string, step: string, releasedAt: string | null) =>
  app.query(
    `INSERT INTO scheduling.viva_feedback (application_id, kind, status, report, released_at)
     VALUES ($1, $2, $3, jsonb_build_object('kind', $2::text, 'step', $4::text), $5)`,
    [appId, kind, status, step, releasedAt],
  );

describe('viva_feedback schema', () => {
  it('is unique on application and kind, not on application alone', async () => {
    await insert(U(1), 'not_selected', 'draft', 'x', null);
    await expect(insert(U(1), 'not_selected', 'draft', 'x', null)).rejects.toMatchObject({ code: '23505' });
    await insert(U(1), 'lapsed', 'released', 'assessment', '2026-12-20T10:00Z');
  });

  it('rejects an unknown kind, an unknown status and a release without a time', async () => {
    await expect(insert(U(2), 'other', 'draft', 'x', null)).rejects.toMatchObject({ code: '23514' });
    await expect(insert(U(2), 'not_selected', 'sent', 'x', null)).rejects.toMatchObject({ code: '23514' });
    await expect(insert(U(2), 'not_selected', 'released', 'x', null)).rejects.toMatchObject({
      code: '23514',
    });
  });

  it('keeps a lapsed notice as a draft only for a no-show', async () => {
    await expect(insert(U(3), 'lapsed', 'draft', 'assessment', null)).rejects.toMatchObject({
      code: '23514',
    });
    await insert(U(3), 'lapsed', 'draft', 'viva_attendance', null);
  });

  it('rejects a lapsed draft that carries no step', async () => {
    await expect(
      app.query(
        `INSERT INTO scheduling.viva_feedback (application_id, kind, status, report)
         VALUES ($1, 'lapsed', 'draft', jsonb_build_object('kind', 'lapsed'::text))`,
        [U(4)],
      ),
    ).rejects.toMatchObject({ code: '23514' });
  });

  it('lets the app role release a draft', async () => {
    const r = await app.query(
      `UPDATE scheduling.viva_feedback SET status = 'released', released_at = now(), released_by = $2
       WHERE application_id = $1 AND kind = 'not_selected'`,
      [U(1), U(9)],
    );
    expect(r.rowCount).toBe(1);
  });
});
