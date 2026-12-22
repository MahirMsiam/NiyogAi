import { and, eq, inArray, max } from 'drizzle-orm';
import type { SessionUser } from '@/modules/identity';
import { user } from '@/modules/identity/infrastructure/schema';
import { createAssessmentSummaries } from '@/modules/evaluation';
import { createPipeline } from '@/modules/pipeline';
import { applications, candidates, decisions } from '@/modules/pipeline/infrastructure/schema';
import { createScheduling } from '@/modules/scheduling';
import { vivaSlots } from '@/modules/scheduling/infrastructure/schema';
import { createAuditWriter } from '@/shared/audit';
import { withTx, type Db } from '@/shared/db/client';
import { makeEvent } from '@/shared/jobs';
import { fixedClock, SYSTEM } from '@/shared/kernel';
import { createFileStore } from '@/shared/storage';
import type { SeededJob } from './jobs';

const HOUR = 3_600_000;
const SLOTS_PER_JOB = 4;
const INVITED_PER_JOB = 3;

const staffUser = (u: { id: string; email: string; role: string }): SessionUser =>
  ({
    id: u.id,
    sessionId: 'seed',
    email: u.email,
    role: u.role,
    accessLevel: 3,
    locale: 'en',
    mfaEnrolled: true,
    mfaVerified: true,
  }) as SessionUser;

/**
 * The decision behind a status the seed sets directly, so that statuses and decisions agree. It is timed
 * halfway between the application's last decision and `now`.
 */
export async function seedDecision(
  db: Db,
  applicationId: string,
  now: Date,
  d: Pick<typeof decisions.$inferInsert, 'stage' | 'outcome' | 'actorType' | 'actorId' | 'reason' | 'aiBand'>,
): Promise<void> {
  const [last] = await db
    .select({ at: max(decisions.decidedAt) })
    .from(decisions)
    .where(eq(decisions.applicationId, applicationId));
  await db.insert(decisions).values({
    ...d,
    applicationId,
    isOverride: false,
    decidedAt: new Date((last!.at!.getTime() + now.getTime()) / 2),
  });
}

/**
 * Viva slots for the two seeded panel users, a few applications waiting to book, and one booked viva with
 * one submitted score sheet. Everything goes through the scheduling and pipeline services, so the guards,
 * audit and events run as in the app. Only the step into viva_invited is set directly (with its assessment
 * decision): its real path is the whole assessment. Emails and background events are dropped (there is no worker during a seed).
 */
export async function seedViva(db: Db, jobs: SeededJob[], now: Date): Promise<void> {
  const clock = fixedClock(now.toISOString());
  const audit = createAuditWriter(clock);
  const noop = { publish: async () => {} };
  const notify = { enqueueEmail: async () => {} } as never;
  const jobsPort = {
    getJobSchedule: async (id: string) => {
      const j = jobs.find((x) => x.id === id);
      return j ? { titleBn: j.titleEn, titleEn: j.titleEn, closesAt: j.closesAt } : null;
    },
    getJobTitles: async () => new Map(),
    getConfigVersion: async () => null,
  } as never;
  const staff = await db
    .select()
    .from(user)
    .where(inArray(user.email, ['hr.admin@shapla.test', 'panel1@shapla.test', 'panel2@shapla.test']));
  const by = (email: string) => staff.find((s) => s.email === email)!;
  const identity = {
    getRoles: async (ids: string[]) => {
      const rows = ids.length
        ? await db.select({ id: user.id, role: user.role }).from(user).where(inArray(user.id, ids))
        : [];
      return new Map(rows.map((r) => [r.id, r.role]));
    },
    getEmail: async (id: string) =>
      (await db.select({ e: user.email }).from(user).where(eq(user.id, id)))[0]?.e ?? null,
  } as never;
  const pipeline = createPipeline({
    db,
    clock,
    audit,
    publisher: noop,
    notify,
    jobs: jobsPort,
    files: createFileStore(db),
  });
  const scheduling = createScheduling({
    db,
    clock,
    audit,
    publisher: noop,
    notify,
    // No handler runs in the seed, so no link is ever sent.
    appUrl: process.env.APP_URL ?? 'http://localhost:3000',
    jobs: jobsPort,
    identity,
    pipeline,
    assessmentSummaries: createAssessmentSummaries(db),
  });

  const hr = staffUser(by('hr.admin@shapla.test'));
  const p1 = staffUser(by('panel1@shapla.test'));
  const p2 = staffUser(by('panel2@shapla.test'));
  // One panel for every slot, so each slot gets its own hour pair: no member is ever double-booked.
  const first = Math.ceil((now.getTime() + 3 * 24 * HOUR) / HOUR) * HOUR;
  let n = 0;
  const slotIds = new Map<string, string[]>();
  for (const job of jobs) {
    for (let i = 0; i < SLOTS_PER_JOB; i++) {
      const startsAt = new Date(first + n++ * 2 * HOUR);
      const r = await scheduling.slots.create(hr, {
        jobPostingId: job.id,
        startsAt,
        endsAt: new Date(startsAt.getTime() + HOUR),
        location: 'Shapla Head Office, Dhaka',
        room: `Room ${i + 1}`,
        panelUserIds: [p1.id, p2.id],
        chairUserId: p1.id,
      });
      if (!r.ok) throw new Error(`Seeding a viva slot failed: ${r.error.message}`);
      slotIds.set(job.id, [...(slotIds.get(job.id) ?? []), r.value.id]);
    }
  }

  const invite = async (applicationId: string) => {
    await seedDecision(db, applicationId, now, {
      stage: 'assessment',
      outcome: 'advance',
      actorType: 'system',
      aiBand: 'advance',
    });
    await db
      .update(applications)
      .set({ status: 'viva_invited', statusChangedAt: now })
      .where(eq(applications.id, applicationId));
  };

  let booked = false;
  for (const job of jobs) {
    const rows = await db
      .select({ id: applications.id, uid: candidates.userId })
      .from(applications)
      .innerJoin(candidates, eq(candidates.id, applications.candidateId))
      .innerJoin(user, eq(user.id, candidates.userId))
      .where(and(eq(applications.jobPostingId, job.id), eq(applications.status, 'assessment_invited')))
      // By email, not the random id: every run picks the same candidates.
      .orderBy(user.email)
      .limit(INVITED_PER_JOB);
    for (const [i, a] of rows.entries()) {
      await invite(a.id);
      if (booked || i !== 0) continue;
      const [u] = await db.select().from(user).where(eq(user.id, a.uid));
      const cand = {
        ...staffUser(u!),
        role: 'candidate',
        accessLevel: 1,
        locale: u!.locale === 'bn' ? 'bn' : 'en',
      } as SessionUser;
      const b = await scheduling.bookings.book(cand, {
        applicationId: a.id,
        slotId: slotIds.get(job.id)![0]!,
      });
      if (!b.ok) throw new Error(`Seeding a viva booking failed: ${b.error.message}`);
      // A sheet needs a started viva, so move the booked slot to just before `now` (booking needs it ahead).
      await db
        .update(vivaSlots)
        .set({ startsAt: new Date(now.getTime() - 2 * HOUR), endsAt: new Date(now.getTime() - HOUR) })
        .where(eq(vivaSlots.id, b.value.slotId));
      const s = await scheduling.scoring.submit(p1, {
        bookingId: b.value.id,
        ratings: { knowledge: 4, communication: 3, problem_solving: 4, role_fit: 4 },
        comment: 'Seeded sheet: clear answers, some gaps on field work.',
        recommendation: 'advance',
      });
      if (!s.ok) throw new Error(`Seeding a score sheet failed: ${s.error.message}`);
      booked = true;
    }
  }

  // Four FBK-05 reports, each on its own application and slot: a not_selected draft and a released one, a lapsed
  // (assessment) notice released at once, and a lapsed (no-show) draft that waits for HR (D12).
  const spare = await db
    .select({ id: applications.id, uid: candidates.userId, job: applications.jobPostingId })
    .from(applications)
    .innerJoin(candidates, eq(candidates.id, applications.candidateId))
    .innerJoin(user, eq(user.id, candidates.userId))
    .where(
      and(
        eq(applications.status, 'assessment_invited'),
        inArray(
          applications.jobPostingId,
          jobs.map((j) => j.id),
        ),
      ),
    )
    .orderBy(user.email);
  const nextSlot = new Map<string, number>();
  let past = 0;
  const bookInPast = async (a: (typeof spare)[number]) => {
    const [u] = await db.select().from(user).where(eq(user.id, a.uid));
    const cand = { ...staffUser(u!), role: 'candidate', accessLevel: 1, locale: 'en' } as SessionUser;
    await invite(a.id);
    const i = nextSlot.get(a.job) ?? 1;
    nextSlot.set(a.job, i + 1);
    const b = await scheduling.bookings.book(cand, { applicationId: a.id, slotId: slotIds.get(a.job)![i]! });
    if (!b.ok) throw new Error(`Seeding a viva booking failed: ${b.error.message}`);
    await db
      .update(vivaSlots)
      // Its own past hour, so the seeded slots never overlap.
      .set({
        startsAt: new Date(now.getTime() - (4 + 2 * past) * HOUR),
        endsAt: new Date(now.getTime() - (3 + 2 * past++) * HOUR),
      })
      .where(eq(vivaSlots.id, b.value.slotId));
    return b.value.id;
  };
  const handle = (applicationId: string, to: string, event: string) =>
    withTx(db, (tx) =>
      scheduling.vivaFeedback.onTransitioned(
        makeEvent('ApplicationTransitioned', SYSTEM, { applicationId, from: 'x', to, event }, clock),
        tx,
      ),
    );
  const need = (r: { ok: boolean; error?: Error }) => {
    if (!r.ok) throw new Error(`Seeding viva feedback failed: ${r.error?.message}`);
  };
  const [d1, d2, d3, d4] = spare;
  if (d1 && d2 && d3 && d4) {
    for (const [a, releaseIt] of [
      [d1, false],
      [d2, true],
    ] as const) {
      const bookingId = await bookInPast(a);
      for (const member of [p1, p2])
        need(
          await scheduling.scoring.submit(member, {
            bookingId,
            ratings: { knowledge: 4, communication: 3, problem_solving: 2, role_fit: 4 },
            comment: 'Seeded sheet: not selected.',
            recommendation: 'not_advance',
          }),
        );
      need(
        await scheduling.outcome.record(p1, {
          bookingId,
          outcome: 'not_selected',
          reason: 'Seeded: not selected after the viva.',
        }),
      );
      await handle(a.id, 'not_selected', 'reject_candidate');
      if (releaseIt) need(await scheduling.vivaFeedback.release(hr, a.id));
    }
    await db
      .update(applications)
      .set({ status: 'lapsed', statusChangedAt: now })
      .where(eq(applications.id, d3.id));
    await handle(d3.id, 'lapsed', 'lapse_assessment');
    need(await scheduling.outcome.recordNoShow(p1, await bookInPast(d4)));
    await handle(d4.id, 'lapsed', 'record_no_show');
  }
}
