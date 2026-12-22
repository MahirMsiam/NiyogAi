import { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DISTRICTS } from '@/modules/pipeline';
import { newId } from '@/shared/kernel';
import { NU_COLLEGES } from '../../../seed/candidates';
import UNIVERSITIES from '../../../seed/data/bd-universities.json';
import { startTestDb, type TestDb } from '../../../tests/helpers/db';
import {
  applicationGroups,
  applicationProgress,
  districtDivisions,
  stageOutcomes,
  universityTypes,
  unmappedUniversities,
} from './infrastructure/schema';

let t: TestDb;
let app: Client; // connected as niyog_app
const JOB = newId();
const at = (hour: number) => new Date(Date.UTC(2026, 11, 1, hour));

beforeAll(async () => {
  t = await startTestDb();
  app = new Client({ connectionString: t.appUrl });
  await app.connect();
});
afterAll(async () => {
  await app?.end();
  await t?.stop();
});
beforeEach(async () => {
  const c = new Client({ connectionString: t.migratorUrl });
  await c.connect();
  await c.query(
    'TRUNCATE onboarding.offers, pipeline.decisions, pipeline.applications, pipeline.candidates, trust.decline_pauses CASCADE',
  );
  await c.end();
});

type Person = {
  gender?: string | null;
  district?: string;
  university?: string;
  consent?: string;
  purged?: boolean;
};
async function apply(p: Person = {}): Promise<string> {
  const id = newId();
  const candidate = p.purged ? null : newId();
  if (candidate)
    await app.query(
      `INSERT INTO pipeline.candidates (id, user_id, full_name, phone, district, gender, university, preferred_locale)
       VALUES ($1, $2, 'X', '01700000000', $3, $4, $5, 'en')`,
      [
        candidate,
        newId(),
        p.district ?? 'Dhaka',
        p.gender === undefined ? 'female' : p.gender,
        p.university ?? 'BUET',
      ],
    );
  await app.query(
    `INSERT INTO pipeline.applications (id, candidate_id, job_posting_id, job_config_version_id, education_level,
       subject, passing_year, experience_years, consent_version, consented_at, submitted_at, status_changed_at)
     VALUES ($1, $2, $3, $3, 'bachelor', 'x', 2020, 1, $4, $5, $5, $5)`,
    [id, candidate, JOB, p.consent ?? 'consent.v2', at(0)],
  );
  return id;
}
const decide = (applicationId: string, stage: string, outcome: string, hour: number, actor = 'human') =>
  app.query(
    `INSERT INTO pipeline.decisions (application_id, stage, outcome, actor_type, is_override, decided_at)
     VALUES ($1, $2, $3, $4, false, $5)`,
    [applicationId, stage, outcome, actor, at(hour)],
  );
const rows = async (q: string, params: unknown[] = []) => (await app.query(q, params)).rows;
const key = async (name: string): Promise<string> =>
  (await rows('SELECT trust.university_key($1) AS k', [name]))[0].k;

describe('district_divisions', () => {
  it('maps exactly the 64 districts of the form to the 8 divisions', async () => {
    const all = await rows('SELECT district, division FROM trust.district_divisions');
    expect(all.map((r) => r.district).sort()).toEqual([...DISTRICTS].sort());
    const perDivision: Record<string, number> = {};
    for (const r of all) perDivision[r.division] = (perDivision[r.division] ?? 0) + 1;
    expect(perDivision).toEqual({
      Barishal: 6,
      Chattogram: 11,
      Dhaka: 13,
      Khulna: 10,
      Mymensingh: 4,
      Rajshahi: 8,
      Rangpur: 8,
      Sylhet: 4,
    });
  });
});

describe('university_types and university_key', () => {
  it('gives every known spelling a type and adds no others', async () => {
    const names = [...UNIVERSITIES, ...NU_COLLEGES];
    const all = await rows('SELECT name, type FROM trust.university_types');
    expect(all.map((r) => r.name).sort()).toEqual([...names].sort());
    const type = Object.fromEntries(all.map((r) => [r.name, r.type]));
    for (const c of [...NU_COLLEGES, 'National University']) expect(type[c], c).toBe('national');
    expect(type['University of Dhaka']).toBe('public');
    expect(type['BRAC University']).toBe('private');
    expect(type['Islamic University']).toBe('public');
    expect(type['International Islamic University Chittagong']).toBe('private');
  });

  it('ignores case, spaces, full stops and hyphens', async () => {
    const same = async (a: string, b: string) => expect(await key(a), `${a} = ${b}`).toBe(await key(b));
    await same('  north   SOUTH\tuniversity ', 'North South University');
    await same('Govt. Titumir College', 'Govt Titumir College');
    await same(
      'American International University-Bangladesh',
      'American International University Bangladesh',
    );
    await same("St. John's (College) & Co", 'st john s college co');
    expect(await key('Islamic University')).not.toBe(
      await key('International Islamic University Chittagong'),
    );
    expect(await key(' .,-() ')).toBe('');
  });

  it('gives both Unicode forms of the Bangla letter one key and drops no Bangla mark', async () => {
    expect((await rows('SHOW server_encoding'))[0].server_encoding).toBe('UTF8');
    const [one, two] = ['বুয়েট'.normalize('NFC').replace('\u09AF\u09BC', '\u09DF'), 'বুয়েট'.normalize('NFC')];
    expect(one).not.toBe(two);
    expect(await key(one)).toBe(await key(two));
    for (const n of UNIVERSITIES.filter((u) => /[\u0980-\u09FF]/.test(u)))
      expect(await key(n)).toBe(n.normalize('NFC'));
    // The composed form still finds its type.
    const id = await apply({ university: one });
    expect(
      await rows('SELECT university_type FROM trust.application_groups WHERE application_id = $1', [id]),
    ).toEqual([{ university_type: 'public' }]);
  });
});

describe('stage_outcomes', () => {
  const outcome = async (id: string) =>
    rows(
      'SELECT job_posting_id, stage, entered_at, first_outcome, outcome_at FROM trust.stage_outcomes WHERE application_id = $1 ORDER BY stage',
      [id],
    );

  it('takes the human decision after a borderline, entered at the borderline time', async () => {
    const id = await apply();
    await decide(id, 'screening', 'decline', 5);
    await decide(id, 'screening', 'borderline', 2, 'system');
    expect(await outcome(id)).toEqual([
      {
        job_posting_id: JOB,
        stage: 'screening',
        entered_at: at(2),
        first_outcome: 'decline',
        outcome_at: at(5),
      },
    ]);
  });

  it('keeps the first decision when it is overturned later', async () => {
    const id = await apply();
    await decide(id, 'screening', 'advance', 9);
    await decide(id, 'screening', 'decline', 3, 'system');
    expect(await outcome(id)).toMatchObject([
      { entered_at: at(3), first_outcome: 'decline', outcome_at: at(3) },
    ]);
  });

  it('has no outcome while only borderline, and one row per stage', async () => {
    const id = await apply();
    await decide(id, 'screening', 'advance', 1, 'system');
    await decide(id, 'assessment', 'borderline', 4, 'system');
    expect(await outcome(id)).toMatchObject([
      { stage: 'assessment', entered_at: at(4), first_outcome: null, outcome_at: null },
      { stage: 'screening', entered_at: at(1), first_outcome: 'advance', outcome_at: at(1) },
    ]);
  });
});

describe('application_progress', () => {
  const progress = async (id: string) =>
    (await rows('SELECT * FROM trust.application_progress WHERE application_id = $1', [id]))[0];

  it('lists an application with no decision', async () => {
    const id = await apply({ consent: 'consent.v1', purged: true });
    expect(await progress(id)).toEqual({
      application_id: id,
      job_posting_id: JOB,
      status: 'submitted',
      submitted_at: at(0),
      screening_passed_at: null,
      assessment_passed_at: null,
      viva_passed_at: null,
      offered_at: null,
    });
  });

  it('gives the first pass at each stage and the first approved offer, withdrawn or not', async () => {
    const id = await apply();
    await decide(id, 'screening', 'decline', 1, 'system');
    await decide(id, 'screening', 'advance', 2);
    await decide(id, 'assessment', 'advance', 3, 'system');
    await decide(id, 'assessment', 'advance', 4);
    await decide(id, 'viva', 'selected', 5);
    for (const [status, hour] of [
      ['withdrawn', 6],
      ['approved', 8],
    ] as const)
      await app.query(
        `INSERT INTO onboarding.offers (application_id, status, salary, joining_date, location, reporting_manager_name,
           reporting_manager_email, drafted_by, approved_by, approved_at, expires_at, letter_sha256)
         VALUES ($1, $2, 1, '2027-01-15', 'Dhaka', 'K', 'k@example.test', $3, $4, $5, $5, 'x')`,
        [id, status, newId(), newId(), at(hour)],
      );
    expect(await progress(id)).toMatchObject({
      screening_passed_at: at(2),
      assessment_passed_at: at(3),
      viva_passed_at: at(5),
      offered_at: at(6),
    });
  });
});

describe('application_groups', () => {
  const groups = (id: string) =>
    rows('SELECT gender, division, university_type FROM trust.application_groups WHERE application_id = $1', [
      id,
    ]);

  it('reads the three groups', async () => {
    const id = await apply({ gender: 'male', district: "Cox's Bazar", university: 'govt titumir college' });
    expect(await groups(id)).toEqual([
      { gender: 'male', division: 'Chattogram', university_type: 'national' },
    ]);
  });

  it.each([null, 'prefer_not'])('calls gender %s not stated', async (gender) => {
    expect(await groups(await apply({ gender }))).toMatchObject([{ gender: 'not_stated' }]);
  });

  it('calls an unknown university or district unmapped', async () => {
    const id = await apply({ university: 'Hogwarts', district: 'Atlantis' });
    expect(await groups(id)).toMatchObject([{ division: 'unmapped', university_type: 'unmapped' }]);
  });

  it('has no row for a deleted candidate or one under consent.v1', async () => {
    expect(await groups(await apply({ purged: true }))).toEqual([]);
    expect(await groups(await apply({ consent: 'consent.v1' }))).toEqual([]);
  });
});

describe('unmapped_universities', () => {
  it('lists each unknown name once, and nothing mapped, empty or under consent.v1', async () => {
    await apply({ university: 'Hogwarts  College' });
    await apply({ university: ' hogwarts-college.' });
    await apply({ university: 'North South University' });
    await apply({ university: ' .,- ' });
    await apply({ university: 'Beauxbatons', consent: 'consent.v1' });
    const found = await rows('SELECT name_key, name FROM trust.unmapped_universities');
    expect(found).toHaveLength(1);
    expect(found[0].name_key).toBe('hogwarts college');
    expect(['Hogwarts  College', 'hogwarts-college.']).toContain(found[0].name);
  });
});

describe('decline_pauses', () => {
  const pause = (reason: string, stage = 'screening') =>
    app.query(
      `INSERT INTO trust.decline_pauses (job_posting_id, stage, reason, metric) VALUES ($1, $2, $3, '{}')`,
      [JOB, stage, reason],
    );

  it('allows one active pause per cause for a job and stage', async () => {
    await pause('audit_agreement');
    await pause('adverse_impact');
    await pause('adverse_impact', 'assessment');
    await expect(pause('adverse_impact')).rejects.toMatchObject({ code: '23505' });
    await expect(pause('audit_agreement')).rejects.toMatchObject({ code: '23505' });
    await app.query(
      `UPDATE trust.decline_pauses SET lifted_at = now(), lifted_by = $1, lift_reason = 'x' WHERE reason = 'adverse_impact'`,
      [newId()],
    );
    await pause('adverse_impact');
  });
});

describe('what niyog_app may do', () => {
  it('reads both tables and all four views, with the columns in the Drizzle schema', async () => {
    const id = await apply({ university: 'Hogwarts' });
    await decide(id, 'screening', 'advance', 1);
    expect(await t.db.select().from(stageOutcomes)).toEqual([
      {
        applicationId: id,
        jobPostingId: JOB,
        stage: 'screening',
        enteredAt: at(1),
        firstOutcome: 'advance',
        outcomeAt: at(1),
      },
    ]);
    expect(await t.db.select().from(applicationProgress)).toMatchObject([
      { applicationId: id, submittedAt: at(0), screeningPassedAt: at(1), offeredAt: null },
    ]);
    expect(await t.db.select().from(applicationGroups)).toEqual([
      { applicationId: id, gender: 'female', division: 'Dhaka', universityType: 'unmapped' },
    ]);
    expect(await t.db.select().from(unmappedUniversities)).toEqual([
      { nameKey: 'hogwarts', name: 'Hogwarts' },
    ]);
    expect(await t.db.select().from(districtDivisions)).toHaveLength(64);
    expect(await t.db.select().from(universityTypes)).toHaveLength(78);
  });

  it('cannot delete a mapping, add a district or change the tables', async () => {
    for (const q of [
      'DELETE FROM trust.district_divisions',
      'DELETE FROM trust.university_types',
      'TRUNCATE trust.district_divisions',
      'TRUNCATE trust.university_types',
      `INSERT INTO trust.district_divisions VALUES ('Atlantis', 'Dhaka')`,
    ])
      await expect(app.query(q), q).rejects.toMatchObject({ code: '42501' });
  });

  it('can change a division and add or change a university, within the allowed values', async () => {
    await app.query('BEGIN');
    try {
      for (const q of [
        `UPDATE trust.district_divisions SET division = 'Khulna' WHERE district = 'Dhaka'`,
        `INSERT INTO trust.university_types (name, type) VALUES ('Hogwarts', 'foreign_other')`,
        `UPDATE trust.university_types SET type = 'private' WHERE name = 'Hogwarts'`,
      ])
        expect((await app.query(q)).rowCount, q).toBe(1);
    } finally {
      await app.query('ROLLBACK');
    }
    await expect(
      app.query(`UPDATE trust.district_divisions SET division = 'Atlantis' WHERE district = 'Dhaka'`),
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      app.query(`INSERT INTO trust.university_types (name, type) VALUES ('Hogwarts', 'magic')`),
    ).rejects.toMatchObject({ code: '23514' });
    // A second spelling of a known name is the same university.
    await expect(
      app.query(`INSERT INTO trust.university_types (name, type) VALUES ('buet.', 'public')`),
    ).rejects.toMatchObject({ code: '23505' });
  });
});
