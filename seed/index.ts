import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { and, eq, inArray, like } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import { usageCounters } from '@/modules/assistant/infrastructure/schema';
import { user } from '@/modules/identity/infrastructure/schema';
import { jobConfigVersions, jobPostings, positions, questions } from '@/modules/jobs/infrastructure/schema';
import { assessmentAttempts, assessmentResults } from '@/modules/evaluation/assessment/infrastructure/schema';
import {
  applications,
  auditSamples,
  candidates,
  decisions,
  reviewRequests,
} from '@/modules/pipeline/infrastructure/schema';
import { screenings } from '@/modules/evaluation';
import { redact } from '@/modules/evaluation/screening/domain/redact';
import { checkIns, documents, employees, offers } from '@/modules/onboarding/infrastructure/schema';
import { declinePauses } from '@/modules/trust/infrastructure/schema';
import { bookings, panelScores, vivaSlots } from '@/modules/scheduling/infrastructure/schema';
import { createAuditWriter } from '@/shared/audit';
import { config } from '@/shared/config/config';
import { createDb, createPool, withTx, type Db } from '@/shared/db/client';
import { fixedClock, newId, SYSTEM } from '@/shared/kernel';
import { createFileStore } from '@/shared/storage';
import { files } from '@/shared/storage/schema';
import districts from './data/bd-districts.json';
import honorifics from './data/honorifics.json';
import universities from './data/bd-universities.json';
import { generateCandidates } from './candidates';
import { renderCv } from './cv-render';
import { seedKnowledge, wipeKnowledge } from './knowledge';
import { seedJobs } from './jobs';
import { SEED_STAFF, upsertStaff } from './staff';
import { seedOffers } from './offers';
import { seedOversight } from './oversight';
import { seedPracticeBank } from './practice-bank';
import { seedViva } from './viva';

const ALLOWED_ENVS = ['dev', 'test', 'demo'];
const SEED_EMAILS = 'seed.%@candidate.test';
const JOB_SLUGS = [
  'shapla-medical-information-officer',
  'shapla-field-counsellor',
  'shapla-production-officer',
];

export type SeedOptions = {
  db: Db;
  appEnv: string;
  candidates: number;
  seed: number;
  now: Date;
  dataEncryptionKey: string;
};

/**
 * Removes what an earlier seed run created. The audit log is append-only, so it stays.
 * WARNING: this deletes ALL applications on the three seed job slugs, including those of non-seed users.
 */
async function wipe(db: Db) {
  await withTx(db, async (tx) => {
    // So a re-run of the practice e2e is not stopped by yesterday's daily cap rows.
    await tx.delete(usageCounters).where(eq(usageCounters.kind, 'practice'));
    const users = (await tx.select({ id: user.id }).from(user).where(like(user.email, SEED_EMAILS))).map(
      (u) => u.id,
    );
    const jobs = await tx
      .select({ id: jobPostings.id, position: jobPostings.positionId })
      .from(jobPostings)
      .where(inArray(jobPostings.slug, JOB_SLUGS));
    const cands = users.length
      ? (
          await tx.select({ id: candidates.id }).from(candidates).where(inArray(candidates.userId, users))
        ).map((c) => c.id)
      : [];
    const jobIds = jobs.map((j) => j.id);
    const apps = [
      ...(cands.length
        ? await tx
            .select({ id: applications.id, cv: applications.cvFileId })
            .from(applications)
            .where(inArray(applications.candidateId, cands))
        : []),
      ...(jobIds.length
        ? await tx
            .select({ id: applications.id, cv: applications.cvFileId })
            .from(applications)
            .where(inArray(applications.jobPostingId, jobIds))
        : []),
    ];
    const appIds = [...new Set(apps.map((a) => a.id))];
    const fileIds = [...new Set(apps.flatMap((a) => (a.cv ? [a.cv] : [])))];
    if (appIds.length) {
      const hired = tx
        .select({ id: employees.id })
        .from(employees)
        .where(inArray(employees.applicationId, appIds));
      const docFiles = await tx
        .select({ id: documents.fileId })
        .from(documents)
        .where(inArray(documents.employeeId, hired));
      await tx.delete(checkIns).where(inArray(checkIns.employeeId, hired));
      await tx.delete(documents).where(inArray(documents.employeeId, hired));
      fileIds.push(...docFiles.flatMap((d) => (d.id ? [d.id] : [])));
      await tx.delete(employees).where(inArray(employees.applicationId, appIds));
      await tx.delete(offers).where(inArray(offers.applicationId, appIds));
      const bks = tx
        .select({ id: bookings.id })
        .from(bookings)
        .where(inArray(bookings.applicationId, appIds));
      await tx.delete(panelScores).where(inArray(panelScores.bookingId, bks));
      await tx.delete(bookings).where(inArray(bookings.applicationId, appIds));
    }
    if (jobIds.length) await tx.delete(vivaSlots).where(inArray(vivaSlots.jobPostingId, jobIds));
    if (appIds.length) {
      // A pause needs applications, so this is skipped on an empty database (where the app role may seed).
      if (jobIds.length) await tx.delete(declinePauses).where(inArray(declinePauses.jobPostingId, jobIds));
      // Samples point at decisions and requests at applications, so both go first.
      const decided = tx
        .select({ id: decisions.id })
        .from(decisions)
        .where(inArray(decisions.applicationId, appIds));
      await tx.delete(auditSamples).where(inArray(auditSamples.decisionId, decided));
      await tx.delete(reviewRequests).where(inArray(reviewRequests.applicationId, appIds));
      await tx.delete(decisions).where(inArray(decisions.applicationId, appIds));
      await tx.delete(screenings).where(inArray(screenings.applicationId, appIds));
      // Responses go with their attempt (on delete cascade).
      await tx.delete(assessmentAttempts).where(inArray(assessmentAttempts.applicationId, appIds));
      await tx.delete(assessmentResults).where(inArray(assessmentResults.applicationId, appIds));
      await tx.delete(applications).where(inArray(applications.id, appIds));
    }
    if (fileIds.length) await tx.delete(files).where(inArray(files.id, fileIds));
    if (cands.length) await tx.delete(candidates).where(inArray(candidates.id, cands));
    if (users.length) await tx.delete(user).where(inArray(user.id, users));
    if (jobIds.length) {
      await tx.delete(questions).where(inArray(questions.jobPostingId, jobIds));
      await tx.delete(jobConfigVersions).where(inArray(jobConfigVersions.jobPostingId, jobIds));
      await tx.delete(jobPostings).where(inArray(jobPostings.id, jobIds));
      await tx.delete(positions).where(
        inArray(
          positions.id,
          jobs.map((j) => j.position),
        ),
      );
    }
  });
}

/**
 * Seeds the fictional company, jobs, staff and synthetic candidates. Safe to run again, but a reseed deletes
 * ALL applications on the three seed job slugs, including those of non-seed users.
 */
export async function runSeed(o: SeedOptions): Promise<{ secrets: Record<string, string> }> {
  if (!ALLOWED_ENVS.includes(o.appEnv))
    throw new Error(`Refusing to seed: APP_ENV is "${o.appEnv}"; seeding runs only in dev, test or demo`);
  await wipe(o.db);
  await wipeKnowledge(o.db);
  const clock = fixedClock(o.now.toISOString());
  const audit = createAuditWriter(clock);
  const store = createFileStore(o.db);

  const secrets: Record<string, string> = {};
  const staff: Record<string, string> = {};
  for (const s of SEED_STAFF) {
    const r = await upsertStaff({ db: o.db, clock, dataEncryptionKey: o.dataEncryptionKey, audit }, s, {
      resetMfa: true,
    });
    secrets[s.email] = r.secret;
    staff[s.email] = r.id;
  }
  await withTx(o.db, (tx) =>
    audit.append(tx, {
      actor: SYSTEM,
      action: 'seed.run',
      entityType: 'seed',
      entityId: newId(),
      data: { candidates: o.candidates, seed: o.seed },
    }),
  );

  const jobs = await seedJobs(o.db, { id: staff['hr.admin@shapla.test']! }, o.now);
  for (const c of generateCandidates(o.candidates, o.seed, jobs)) {
    const cv = await renderCv(c);
    const submittedAt = new Date(o.now.getTime() - c.hoursAgo * 3_600_000);
    const completedAt = new Date(submittedAt.getTime() + 5 * 60_000);
    const status = {
      advance: 'assessment_invited',
      borderline: 'screen_review',
      decline: 'declined',
      ineligible: 'declined',
      no_text: 'needs_text_cv',
    }[c.outcome] as 'declined';
    await withTx(o.db, async (tx) => {
      const [u] = await tx
        .insert(user)
        .values({
          email: c.email,
          name: c.fullName,
          emailVerified: true,
          role: 'candidate',
          locale: c.locale,
        })
        .returning({ id: user.id });
      const [cand] = await tx
        .insert(candidates)
        .values({
          userId: u!.id,
          fullName: c.fullName,
          phone: c.phone,
          district: c.district,
          gender: c.gender,
          university: c.university,
          dateOfBirth: c.dateOfBirth,
          preferredLocale: c.locale,
          createdAt: submittedAt,
        })
        .returning({ id: candidates.id });
      const { fileId } = await store.put(tx, { ownerModule: 'pipeline', bytes: cv.bytes, mime: cv.mime });
      const [app] = await tx
        .insert(applications)
        .values({
          candidateId: cand!.id,
          jobPostingId: c.job.id,
          jobConfigVersionId: c.job.configVersionId,
          status,
          educationLevel: c.educationLevel,
          subject: c.subject,
          passingYear: c.passingYear,
          experienceYears: c.experienceYears,
          cvFileId: fileId,
          consentVersion: 'consent.v2',
          consentedAt: submittedAt,
          submittedAt,
          statusChangedAt: completedAt,
        })
        .returning({ id: applications.id });
      const applicant = { type: 'candidate' as const, id: u!.id };
      await audit.append(tx, {
        actor: applicant,
        action: 'application.submitted',
        entityType: 'application',
        entityId: app!.id,
        data: { jobPostingId: c.job.id, consentVersion: 'consent.v2' },
      });
      if (c.outcome === 'no_text') return;

      const { text } = redact(
        cv.text,
        {
          fullName: c.fullName,
          email: c.email,
          phone: c.phone,
          university: c.university,
          district: c.district,
        },
        { universities, districts, honorifics },
      );
      const band = c.aiBand ?? 'decline';
      const scored = c.aiBand !== null;
      const { dateOfBirth: _dob, ...profile } = {
        educationLevel: c.educationLevel,
        subject: c.subject,
        experienceYears: c.experienceYears,
        dateOfBirth: c.dateOfBirth,
      };
      await tx.insert(screenings).values({
        applicationId: app!.id,
        redactedText: text,
        profile,
        eligibility: c.eligibility,
        fitScore: c.fitScore,
        reasons: scored
          ? c.ratings.map((r) => ({ id: r.id, rating: r.rating, evidence: [], reason: 'seeded' }))
          : null,
        aiBand: c.aiBand,
        band,
        reviewReason: c.outcome === 'borderline' ? 'borderline' : null,
        injectionFlag: false,
        model: scored ? 'seed' : null,
        provider: scored ? 'seed' : null,
        promptVersion: scored ? 'seed' : null,
        inputHash: scored ? createHash('sha256').update(text).digest('hex') : null,
        completedAt,
      });
      await tx.insert(decisions).values({
        applicationId: app!.id,
        stage: 'screening',
        outcome: band,
        actorType: 'system',
        aiBand: c.aiBand,
        isOverride: false,
        decidedAt: completedAt,
      });
      await audit.append(tx, {
        actor: scored ? { type: 'ai', id: null } : SYSTEM,
        action: 'screening.scored',
        entityType: 'application',
        entityId: app!.id,
        data: { band, aiBand: c.aiBand, fitScore: c.fitScore, injectionFlag: false },
      });
    });
  }
  // Applications have arrived, so the rules are locked, as they would be for real.
  await o.db
    .update(jobPostings)
    .set({ rulesLockedAt: o.now })
    .where(and(inArray(jobPostings.slug, JOB_SLUGS)));
  await seedViva(o.db, jobs, o.now);
  await seedOffers(o.db, jobs, o.now, o.dataEncryptionKey);
  await seedOversight(o.db, o.now);
  await seedPracticeBank(o.db);
  await seedKnowledge({ db: o.db, clock, audit, adminId: staff['hr.admin@shapla.test']! });
  return { secrets };
}

function arg(name: string, fallback: number): number {
  const i = process.argv.indexOf(`--${name}`);
  const n = i >= 0 ? Number(process.argv[i + 1]) : fallback;
  if (!Number.isInteger(n) || n < 0) throw new Error(`--${name} must be a non-negative integer`);
  return n;
}

async function main() {
  const cfg = config();
  // The reset deletes decisions, which the app role may no longer do.
  const pool = createPool(cfg.DATABASE_MIGRATOR_URL, 4);
  try {
    const { secrets } = await runSeed({
      db: createDb(pool),
      appEnv: cfg.APP_ENV,
      candidates: arg('candidates', 500),
      seed: arg('seed', 42),
      now: new Date(),
      dataEncryptionKey: cfg.DATA_ENCRYPTION_KEY,
    });
    // For E2E only; the file is git-ignored. Secrets are never sent to the logger.
    writeFileSync('.seed-secrets.json', JSON.stringify(secrets, null, 2), { mode: 0o600 });
    console.log('Seeded. TOTP secrets are in .seed-secrets.json (git-ignored).');
    if (cfg.APP_ENV === 'dev')
      for (const [email, secret] of Object.entries(secrets)) console.log(`${email}  ${secret}`);
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : 'Seed failed');
    process.exit(1);
  });
}
