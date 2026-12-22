import { and, eq, inArray } from 'drizzle-orm';
import type { SessionUser } from '@/modules/identity';
import { user } from '@/modules/identity/infrastructure/schema';
import { createJobs } from '@/modules/jobs';
import { createFakeVerifier, createOnboarding } from '@/modules/onboarding';
import { createPipeline } from '@/modules/pipeline';
import { applications, candidates } from '@/modules/pipeline/infrastructure/schema';
import { createAuditWriter } from '@/shared/audit';
import type { Db } from '@/shared/db/client';
import { fixedClock } from '@/shared/kernel';
import { createFileStore } from '@/shared/storage';
import { seedCheckIns } from './checkins';
import { seedDocuments } from './documents';
import { seedDecision } from './viva';
import type { SeededJob } from './jobs';

const DAY = 86_400_000;

const sessionOf = (u: { id: string; email: string; role: string }, locale: 'bn' | 'en'): SessionUser =>
  ({
    id: u.id,
    sessionId: 'seed',
    email: u.email,
    role: u.role,
    accessLevel: 3,
    locale,
    mfaEnrolled: true,
    mfaVerified: true,
  }) as SessionUser;

/**
 * Three applications past the viva: one `selected` (no offer yet), one `offered` (an approved offer, waiting
 * for the candidate) and one `hired` (offer accepted, employee row). Offers go through the onboarding
 * service, so the guards, audit and checks run as in the app. Only the step into `selected` is set directly
 * (with its viva decision): its real path is the whole viva. Emails and background events are dropped (no worker during a seed).
 * Run after `seedViva`, which leaves applications in `viva_invited`.
 */
export async function seedOffers(
  db: Db,
  seedJobs: SeededJob[],
  now: Date,
  dataEncryptionKey: string,
): Promise<void> {
  const clock = fixedClock(now.toISOString());
  const audit = createAuditWriter(clock);
  const noop = { publish: async () => {} };
  const notify = { enqueueEmail: async () => {} } as never;
  const jobs = createJobs({ db, clock, audit, publisher: noop });
  const identity = {
    getRoles: async (ids: string[]) => {
      const rows = ids.length
        ? await db.select({ id: user.id, role: user.role }).from(user).where(inArray(user.id, ids))
        : [];
      return new Map(rows.map((r) => [r.id, r.role]));
    },
    getEmail: async (id: string) =>
      (await db.select({ e: user.email }).from(user).where(eq(user.id, id)))[0]?.e ?? null,
    emailsWithRole: async () => [],
  } as never;
  const pipeline = createPipeline({
    db,
    clock,
    audit,
    publisher: noop,
    notify,
    jobs,
    files: createFileStore(db),
  });
  const onboarding = createOnboarding({
    db,
    clock,
    audit,
    publisher: noop,
    notify,
    jobs,
    identity,
    pipeline,
    appUrl: 'http://localhost:3000',
    files: createFileStore(db),
    dataEncryptionKey,
    verifier: createFakeVerifier(),
  });

  const picked = await db
    .select({ id: applications.id, uid: candidates.userId })
    .from(applications)
    .innerJoin(candidates, eq(candidates.id, applications.candidateId))
    .innerJoin(user, eq(user.id, candidates.userId))
    .where(
      and(
        eq(applications.status, 'viva_invited'),
        inArray(
          applications.jobPostingId,
          seedJobs.map((j) => j.id),
        ),
      ),
    )
    .orderBy(user.email)
    .limit(3);
  // shortcut: a small seed skips the offer examples, upgrade if a test needs them
  if (picked.length < 3) return;

  const staff = await db
    .select()
    .from(user)
    .where(inArray(user.email, ['hr.admin@shapla.test', 'hr.recruiter@shapla.test', 'panel1@shapla.test']));
  const by = (email: string) =>
    sessionOf(
      staff.find((s) => s.email === email)!,
      'en',
    );
  const recruiter = by('hr.recruiter@shapla.test');
  const admin = by('hr.admin@shapla.test');
  // The chair records the outcome, as in the app.
  const chair = by('panel1@shapla.test');
  for (const a of picked) {
    await seedDecision(db, a.id, now, {
      stage: 'viva',
      outcome: 'selected',
      actorType: 'human',
      actorId: chair.id,
      reason: 'Seeded: selected after the viva.',
    });
    await db
      .update(applications)
      .set({ status: 'selected', statusChangedAt: now })
      .where(eq(applications.id, a.id));
  }

  const joiningDate = new Date(now.getTime() + 30 * DAY).toISOString().slice(0, 10);
  const approved = async (applicationId: string, jobPostingId: string) => {
    const pos = await jobs.getPositionForJob(jobPostingId);
    if (!pos) throw new Error('Seeding an offer failed: no position');
    const d = await onboarding.offers.draft(recruiter, {
      applicationId,
      salary: pos.salaryMin,
      joiningDate,
      location: 'Shapla Head Office, Dhaka',
      reportingManagerName: 'Seed Manager',
      reportingManagerEmail: 'seed.manager@shapla.test',
    });
    if (!d.ok) throw new Error(`Seeding an offer failed: ${d.error.message}`);
    const r = await onboarding.offers.approve(admin, {
      offerId: d.value.id,
      expectedVersion: d.value.version,
    });
    if (!r.ok) throw new Error(`Seeding an offer approval failed: ${r.error.message}`);
    return r.value.id;
  };

  // picked[0] stays selected with no offer.
  const [, offered, hired] = picked as [(typeof picked)[0], (typeof picked)[0], (typeof picked)[0]];
  for (const a of [offered, hired]) {
    const [row] = await db
      .select({ jobPostingId: applications.jobPostingId })
      .from(applications)
      .where(eq(applications.id, a.id));
    const pos = (await jobs.getPositionForJob(row!.jobPostingId))!;
    const offerId = await approved(a.id, row!.jobPostingId);
    if (a !== hired) continue;
    const [u] = await db.select().from(user).where(eq(user.id, a.uid));
    const res = await onboarding.offers.accept(
      {
        ...sessionOf(u!, u!.locale === 'bn' ? 'bn' : 'en'),
        role: 'candidate',
        accessLevel: 1,
      } as SessionUser,
      {
        offerId,
        fullName: (
          await db.select({ n: candidates.fullName }).from(candidates).where(eq(candidates.userId, a.uid))
        )[0]!.n,
        ip: null,
      },
    );
    if (!res.ok) throw new Error(`Seeding an offer acceptance failed: ${res.error.message}`);
    // The role change is an event the seed does not run: do what the identity handler does, so the person can sign in as an employee.
    await db.update(user).set({ role: 'employee', accessLevel: pos.accessLevel }).where(eq(user.id, a.uid));
    const employee = {
      ...sessionOf(u!, u!.locale === 'bn' ? 'bn' : 'en'),
      role: 'employee',
      accessLevel: pos.accessLevel,
    } as SessionUser;
    await seedDocuments(onboarding, employee);
    await seedCheckIns(db, onboarding, employee, now);
  }
}
