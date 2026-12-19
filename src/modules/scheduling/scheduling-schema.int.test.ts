import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from 'pg';
import { startTestDb, type TestDb } from '../../../tests/helpers/db';

let t: TestDb;
let app: Client;
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const JOB = U(900);

beforeAll(async () => {
  t = await startTestDb();
  app = new Client({ connectionString: t.appUrl });
  await app.connect();
}, 120_000);
afterAll(async () => {
  await app.end();
  await t.stop();
});

const slot = (
  id: string,
  panel: string[],
  chair: string,
  start = '2026-12-20T10:00Z',
  end = '2026-12-20T11:00Z',
) =>
  app.query(
    `INSERT INTO scheduling.viva_slots (id, job_posting_id, starts_at, ends_at, location, room, panel_user_ids, chair_user_id, created_by)
     VALUES ($1,$2,$3,$4,'HQ','R1',$5,$6,$7)`,
    [id, JOB, start, end, panel, chair, U(1)],
  );
const booking = (id: string, slotId: string, appId: string) =>
  app.query(`INSERT INTO scheduling.bookings (id, slot_id, application_id) VALUES ($1,$2,$3)`, [
    id,
    slotId,
    appId,
  ]);

describe('scheduling schema', () => {
  it('rejects a chair outside the panel and an inverted time range', async () => {
    await expect(slot(U(10), [U(2)], U(3))).rejects.toMatchObject({ code: '23514' });
    await expect(slot(U(11), [U(2)], U(2), '2026-12-20T11:00Z', '2026-12-20T10:00Z')).rejects.toMatchObject({
      code: '23514',
    });
  });

  it('allows one active booking per slot and per application', async () => {
    await slot(U(20), [U(2)], U(2));
    await slot(U(21), [U(2)], U(2));
    await booking(U(30), U(20), U(40));
    await expect(booking(U(31), U(20), U(41))).rejects.toMatchObject({ code: '23505' });
    await expect(booking(U(32), U(21), U(40))).rejects.toMatchObject({ code: '23505' });
    await app.query(`UPDATE scheduling.bookings SET status='cancelled', closed_at=now() WHERE id=$1`, [
      U(30),
    ]);
    await booking(U(33), U(20), U(41));
  });

  it('keeps panel scores append-only for the app role', async () => {
    await app.query(
      `INSERT INTO scheduling.panel_scores (id, booking_id, member_id, ratings, recommendation)
       VALUES ($1,$2,$3,'{}','advance')`,
      [U(50), U(33), U(2)],
    );
    await expect(
      app.query(`UPDATE scheduling.panel_scores SET recommendation='hold' WHERE id=$1`, [U(50)]),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(app.query(`DELETE FROM scheduling.panel_scores WHERE id=$1`, [U(50)])).rejects.toMatchObject(
      {
        code: '42501',
      },
    );
    await expect(app.query('TRUNCATE scheduling.panel_scores')).rejects.toMatchObject({ code: '42501' });
    await expect(
      app.query(
        `INSERT INTO scheduling.panel_scores (booking_id, member_id, ratings, recommendation) VALUES ($1,$2,'{}','advance')`,
        [U(33), U(2)],
      ),
    ).rejects.toMatchObject({ code: '23505' });
    await expect(
      app.query(
        `INSERT INTO scheduling.panel_scores (booking_id, member_id, ratings, recommendation) VALUES ($1,$2,'{}','maybe')`,
        [U(33), U(3)],
      ),
    ).rejects.toMatchObject({ code: '23514' });
  });
});
