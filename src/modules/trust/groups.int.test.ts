import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Container } from '@/container';
import type { SessionUser } from '@/modules/identity';
import { createAuditWriter } from '@/shared/audit';
import { createIdempotency } from '@/shared/http/idempotency';
import { createLogger } from '@/shared/observability/logger';
import { newId } from '@/shared/kernel';
import { POST } from '../../app/api/v1/staff/fairness-groups/route';
import { startTestDb, type TestDb } from '../../../tests/helpers/db';
import { ADMIN, clock } from '../../../tests/helpers/assistant';
import { ADMIN2, CAND, EMP, HR, PANEL, SYS } from '../../../tests/helpers/onboarding';
import { createGroups } from '.';

// The app role cannot delete mapping rows, so every test uses its own names.
let t: TestDb;
let app: Client; // connected as niyog_app
let groups: ReturnType<typeof createGroups>;
let session: SessionUser | null = null;

beforeAll(async () => {
  t = await startTestDb();
  app = new Client({ connectionString: t.appUrl });
  await app.connect();
  groups = createGroups({ db: t.db, audit: createAuditWriter(clock) });
  (globalThis as unknown as { __niyogContainer: Partial<Container> }).__niyogContainer = {
    identity: { getSessionUser: async () => session } as unknown as Container['identity'],
    idempotent: createIdempotency(t.db, clock),
    groups,
  };
}, 180_000);
afterAll(async () => {
  delete (globalThis as { __niyogContainer?: unknown }).__niyogContainer;
  await app?.end();
  await t?.stop();
});

const rows = async <T>(sql: string, values: unknown[] = []) => (await app.query(sql, values)).rows as T[];
const audits = () =>
  rows<{ actor_id: string; entity_type: string; entity_id: string; data: unknown }>(
    `SELECT actor_id, entity_type, entity_id, data FROM trust.audit_log
     WHERE action = 'fairness.mapping_changed' ORDER BY seq`,
  );
const newAudits = async (from: number) => (await audits()).slice(from);
const university = (name: string) =>
  rows<{ id: string; name: string; type: string }>(
    `SELECT id, name, type FROM trust.university_types WHERE name_key = trust.university_key($1)`,
    [name],
  );
const set = (name: string, type: 'public' | 'private' | 'national' | 'foreign_other') =>
  groups.set(ADMIN, { kind: 'university', name, type });

async function typed(name: string, consent = 'consent.v2') {
  const candidate = newId();
  await app.query(
    `INSERT INTO pipeline.candidates (id, user_id, full_name, phone, district, gender, university, preferred_locale)
     VALUES ($1, $2, 'X', '01700000000', 'Dhaka', 'female', $3, 'en')`,
    [candidate, newId(), name],
  );
  await app.query(
    `INSERT INTO pipeline.applications (id, candidate_id, job_posting_id, job_config_version_id, education_level,
       subject, passing_year, experience_years, consent_version, consented_at, submitted_at, status_changed_at)
     VALUES ($1, $2, $3, $3, 'bachelor', 'x', 2020, 1, $4, now(), now(), now())`,
    [newId(), candidate, newId(), consent],
  );
}

describe('university mappings', () => {
  it('adds a new name once, with one audit entry that does not hold the name', async () => {
    const before = (await audits()).length;
    const name = 'Zebra Institute "of"; DROP TABLE x; --';
    expect(await set(`  ${name}  `, 'private')).toEqual({ ok: true, value: undefined });
    const [row] = await university(name);
    expect(row).toMatchObject({ name, type: 'private' });
    const entries = await newAudits(before);
    expect(entries).toEqual([
      {
        actor_id: ADMIN.id,
        entity_type: 'university_type',
        entity_id: row!.id,
        data: { from: null, to: 'private' },
      },
    ]);
    expect(JSON.stringify(entries)).not.toContain('Zebra');
  });

  it('a different spelling updates the type of that row and never renames it', async () => {
    await set('Govt. Alpha College', 'private');
    const [first] = await university('Govt. Alpha College');
    const before = (await audits()).length;
    await set('govt   alpha-college', 'national');
    expect(await university('Govt. Alpha College')).toEqual([
      { id: first!.id, name: 'Govt. Alpha College', type: 'national' },
    ]);
    expect((await newAudits(before)).map((e) => [e.entity_id, e.data])).toEqual([
      [first!.id, { from: 'private', to: 'national' }],
    ]);
  });

  it('the same value again writes nothing', async () => {
    await set('Beta University', 'public');
    const before = (await audits()).length;
    const row = await rows(`SELECT xmin::text FROM trust.university_types WHERE name = 'Beta University'`);
    expect(await set('BETA university', 'public')).toMatchObject({ ok: true });
    expect(
      await rows(`SELECT xmin::text FROM trust.university_types WHERE name = 'Beta University'`),
    ).toEqual(row);
    expect(await newAudits(before)).toEqual([]);
  });

  it('refuses a name with no key or no letter or digit; accepts Bangla', async () => {
    const count = () => rows(`SELECT count(*) FROM trust.university_types`);
    const [n, before] = [await count(), (await audits()).length];
    for (const name of ['...', '"(&)-"', '!!!', '???', 'Gamma\u0000University'])
      expect(await set(name, 'public')).toMatchObject({ ok: false, error: { code: 'validation_failed' } });
    expect(await count()).toEqual(n);
    expect(await newAudits(before)).toEqual([]);
    expect(await set('ঢাকা কলেজ', 'national')).toMatchObject({ ok: true });
  });

  it('two admins adding the same new name at once give one row and no error', async () => {
    for (let i = 0; i < 5; i++) {
      const before = (await audits()).length;
      const name = `Race University ${i}`;
      const results = await Promise.all([
        set(name, 'public'),
        groups.set(ADMIN2, { kind: 'university', name, type: 'public' }),
      ]);
      expect(results.map((r) => r.ok)).toEqual([true, true]);
      expect(await university(name)).toHaveLength(1);
      expect(await newAudits(before)).toHaveLength(1);
    }
    const before = (await audits()).length;
    await Promise.all([set('Race Mixed', 'public'), set('Race Mixed', 'private')]);
    const [row] = await university('Race Mixed');
    const [a, b] = (await newAudits(before)).map((e) => e.data as { from: string | null; to: string });
    expect(a!.from).toBeNull();
    expect(b).toEqual({ from: a!.to, to: row!.type });
  });

  it('a failed write leaves no typed name in the log line', async () => {
    const broken = createGroups({
      db: t.db,
      audit: {
        append: async (tx) => {
          await tx.execute('SELECT no_such_column' as never);
          throw new Error('unreachable');
        },
      },
    });
    const thrown = await broken
      .set(ADMIN, { kind: 'university', name: 'Secretname University', type: 'public' })
      .catch((e: unknown) => e);
    expect(thrown).toBeInstanceOf(Error);
    let line = '';
    createLogger({ write: (s) => void (line += s) }).error({ err: thrown }, 'unhandled route error');
    expect(line).not.toContain('Secretname');
    expect(await university('Secretname University')).toEqual([]);
  });
});

describe('district mappings', () => {
  it('changes a division, audits it by district name, and ignores the same value', async () => {
    const before = (await audits()).length;
    const input = { kind: 'district', district: 'Gazipur', division: 'Mymensingh' } as const;
    expect(await groups.set(ADMIN, input)).toMatchObject({ ok: true });
    expect(await groups.set(ADMIN, input)).toMatchObject({ ok: true });
    expect(await rows(`SELECT division FROM trust.district_divisions WHERE district = 'Gazipur'`)).toEqual([
      { division: 'Mymensingh' },
    ]);
    expect(await newAudits(before)).toEqual([
      {
        actor_id: ADMIN.id,
        entity_type: 'district_division',
        entity_id: 'Gazipur',
        data: { from: 'Dhaka', to: 'Mymensingh' },
      },
    ]);
  });

  it('an unknown district is not_found', async () => {
    expect(
      await groups.set(ADMIN, { kind: 'district', district: "Atlantis'; --", division: 'Dhaka' }),
    ).toMatchObject({ ok: false, error: { code: 'not_found' } });
  });
});

describe('list', () => {
  it('unmapped: one name per key over all jobs, alphabetical, no count or job; gone once typed', async () => {
    for (const name of ['Yonder College', 'yonder  college', 'Xeno College', '...']) await typed(name);
    await typed('Old Consent College', 'consent.v1');
    const read = async () => {
      const r = await groups.list(ADMIN);
      if (!r.ok) throw r.error;
      return r.value;
    };
    const first = await read();
    // Which spelling stands for a key is the view's choice.
    expect(first.unmapped).toEqual(['Xeno College', expect.stringMatching(/^yonder\s+college$/i)]);
    expect(first.districts).toHaveLength(64);
    expect(Object.keys(first.districts[0]!)).toEqual(['district', 'division']);
    expect(Object.keys(first.universities[0]!)).toEqual(['id', 'name', 'type']);
    await set('Xeno College', 'private');
    expect((await read()).unmapped).toEqual([first.unmapped[1]]);
    for (let i = 0; i < 101; i++) await typed(`Many ${String(i).padStart(3, '0')}`);
    expect((await read()).unmapped).toHaveLength(100);
  });
});

describe('who may', () => {
  it('only an hr_admin with a second factor', async () => {
    const before = (await audits()).length;
    for (const u of [HR, PANEL, SYS, CAND, EMP, { ...ADMIN, mfaVerified: false }]) {
      expect(await groups.list(u)).toMatchObject({ ok: false, error: { code: 'forbidden' } });
      expect(
        await groups.set(u, { kind: 'university', name: 'Refused University', type: 'public' }),
      ).toMatchObject({ ok: false, error: { code: 'forbidden' } });
    }
    expect(await university('Refused University')).toEqual([]);
    expect(await newAudits(before)).toEqual([]);
  });

  it('niyog_app cannot delete a mapping', async () => {
    await expect(app.query('DELETE FROM trust.district_divisions')).rejects.toThrow(/permission denied/);
    await expect(app.query('DELETE FROM trust.university_types')).rejects.toThrow(/permission denied/);
  });
});

describe('POST through the route', () => {
  it('replays by Idempotency-Key: one change, one audit entry', async () => {
    session = ADMIN;
    const before = (await audits()).length;
    const post = () =>
      POST(
        new Request('http://localhost:3000/api/v1/staff/fairness-groups', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'idempotency-key': 'replay-1' },
          body: JSON.stringify({ kind: 'university', name: 'Delta University', type: 'public' }),
        }),
        { params: Promise.resolve({}) },
      );
    const first = await post();
    await set('Delta University', 'private');
    const second = await post();
    expect([first.status, second.status]).toEqual([200, 200]);
    expect(await second.json()).toEqual(await first.json());
    // A replay must not run the write again, so the later change stands.
    expect(await university('Delta University')).toMatchObject([{ type: 'private' }]);
    expect(await newAudits(before)).toHaveLength(2);
  });

  it('P2-09: a stored answer is replayed to nobody else', async () => {
    const post = () =>
      POST(
        new Request('http://localhost:3000/api/v1/staff/fairness-groups', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'idempotency-key': 'replay-2' },
          body: JSON.stringify({ kind: 'university', name: 'Echo University', type: 'public' }),
        }),
        { params: Promise.resolve({}) },
      );
    const before = (await audits()).length;
    const as = async (user: SessionUser | null) => {
      session = user;
      return (await post()).status;
    };
    expect(await as(ADMIN)).toBe(200);
    // The same key: no session, then a role that may not do this.
    expect(await as(null)).toBe(401);
    expect(await as(HR)).toBe(403);
    expect(await newAudits(before)).toHaveLength(1);
  });
});
