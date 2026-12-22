import { and, asc, eq, gt, inArray } from 'drizzle-orm';
import { createScreeningReader } from '@/modules/evaluation';
import type { SessionUser } from '@/modules/identity';
import { user } from '@/modules/identity/infrastructure/schema';
import { createJobs } from '@/modules/jobs';
import { createAuditSampling, reviewRequestService } from '@/modules/pipeline';
import { applications, auditSamples, candidates, decisions } from '@/modules/pipeline/infrastructure/schema';
import { createPauses } from '@/modules/trust';
import { createAuditWriter } from '@/shared/audit';
import type { Db } from '@/shared/db/client';
import { fixedClock } from '@/shared/kernel';
import type { SeededJob } from './jobs';

const DAY = 86_400_000;

/**
 * Audit samples (agree, disagree, one still pending) and review requests (overturned, which is an override,
 * upheld, and one still open) so the dashboard has something to show. Reviews and requests go through the
 * pipeline services; only the draw is inserted directly, because the service picks by random ids. A small
 * seed gets whatever it has enough candidates for. Run last: overturning moves a status.
 */
export async function seedOversight(db: Db, seedJobs: SeededJob[], now: Date): Promise<void> {
  const clock = fixedClock(now.toISOString());
  const audit = createAuditWriter(clock);
  const publisher = { publish: async () => {} };
  const sampling = createAuditSampling({
    db,
    clock,
    audit,
    publisher,
    screening: createScreeningReader(db),
    onReviewed: createPauses({ db, clock, audit }).evaluateAudit,
  });
  const requests = reviewRequestService({
    db,
    clock,
    audit,
    publisher,
    // No address is returned, so no outcome email is queued (there is no worker during a seed).
    notify: { enqueueEmail: async () => {} } as never,
    emailOf: async () => null,
    jobs: createJobs({ db, clock, audit, publisher }),
    appUrl: 'http://localhost:3000',
  });
  const [recruiter] = await db.select().from(user).where(eq(user.email, 'hr.recruiter@shapla.test'));
  const hr = {
    id: recruiter!.id,
    role: recruiter!.role,
    mfaEnrolled: true,
    mfaVerified: true,
  } as SessionUser;

  const screened = await db
    .select({
      id: decisions.id,
      applicationId: applications.id,
      jobPostingId: applications.jobPostingId,
      userId: candidates.userId,
      status: applications.status,
      outcome: decisions.outcome,
      aiBand: decisions.aiBand,
      decidedAt: decisions.decidedAt,
    })
    .from(decisions)
    .innerJoin(applications, eq(applications.id, decisions.applicationId))
    .innerJoin(candidates, eq(candidates.id, applications.candidateId))
    .innerJoin(user, eq(user.id, candidates.userId))
    .where(
      and(
        eq(decisions.stage, 'screening'),
        eq(decisions.actorType, 'system'),
        gt(decisions.decidedAt, new Date(now.getTime() - 6 * DAY)),
        inArray(
          applications.jobPostingId,
          seedJobs.map((j) => j.id),
        ),
      ),
    )
    .orderBy(asc(user.email));

  const sampled = screened.filter((d) => d.outcome !== 'borderline').slice(0, 3);
  for (const [i, d] of sampled.entries()) {
    const [s] = await db
      .insert(auditSamples)
      .values({
        decisionId: d.id,
        jobPostingId: d.jobPostingId,
        stage: 'screening',
        sampleDay: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(d.decidedAt),
        drawnAt: now,
      })
      .returning({ id: auditSamples.id });
    if (i === 2) continue;
    const r = await sampling.review(hr, s!.id, {
      agree: i === 0,
      reason: i === 0 ? '' : 'Seeded: the rating does not match the CV.',
    });
    if (!r.ok) throw new Error(`Seeding an audit review failed: ${r.error.message}`);
  }

  const declined = screened.filter((d) => d.status === 'declined');
  const overturned = declined.find((d) => d.aiBand === 'decline');
  const [upheld, open] = declined.filter((d) => d !== overturned);
  for (const [d, outcome] of [
    [overturned, 'overturn'],
    [upheld, 'uphold'],
    [open, null],
  ] as const) {
    if (!d) continue;
    const c = await requests.create(
      { id: d.userId } as SessionUser,
      d.applicationId,
      'Seeded: please look at my application again.',
    );
    if (!c.ok) throw new Error(`Seeding a review request failed: ${c.error.message}`);
    if (!outcome) continue;
    const r = await requests.decide(hr, c.value.id, {
      outcome,
      reason: 'Seeded: checked again by a person.',
    });
    if (!r.ok) throw new Error(`Seeding a review decision failed: ${r.error.message}`);
  }
}
