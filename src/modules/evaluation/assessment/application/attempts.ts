import { and, eq } from 'drizzle-orm';
import type { Jobs, Question } from '@/modules/jobs';
import type { Notify } from '@/modules/notify';
import type { AssessmentSubject, Pipeline } from '@/modules/pipeline';
import type { AuditWriter } from '@/shared/audit';
import { withTx, type Db, type Tx } from '@/shared/db/client';
import { makeEvent, type DomainEvent, type EventPublisher } from '@/shared/jobs';
import { DomainError, err, ok, SYSTEM, type Actor, type Clock, type Result } from '@/shared/kernel';
import { date } from '../../screening/application/screen';
import { drawQuestions } from '../domain/draw';
import { countWords } from '../domain/words';
import { markMcq } from '../domain/marking';
import { deadlineFor, isOpen, type Stage } from '../domain/timer';
import { accommodations, assessmentAttempts, assessmentResults, responses } from '../infrastructure/schema';

export type AssessmentDeps = {
  db: Db;
  clock: Clock;
  audit: AuditWriter;
  publisher: EventPublisher;
  notify: Notify;
  jobs: Pick<Jobs, 'getConfigVersion' | 'getJobSchedule' | 'getQuestions' | 'getQuestionsByIds'>;
  pipeline: Pick<Pipeline, 'getForAssessment' | 'lockStatus' | 'transitionInTx'>;
  emailOf: (userId: string) => Promise<string | null>;
  appUrl: string;
};

type User = { id: string };
type Attempt = typeof assessmentAttempts.$inferSelect;
export type StageState = 'locked' | 'ready' | 'in_progress' | 'submitted';
export type Overview = {
  closesAt: Date;
  stages: { stage: Stage; state: StageState; deadlineAt?: Date }[];
};
export type Answer = { questionId: string; choice?: number; text?: string };
export type SavePatch = {
  answers?: Answer[];
  /** Running totals for this attempt, as counted by the browser. */
  integrity?: { pastes?: number; tabSwitches?: number };
};
/** Everything a candidate may see of a stage. Never add the answer key or the rubric. */
export type StageView = {
  stage: Stage;
  status: Attempt['status'];
  deadlineAt: Date;
  questions: { id: string; textBn: string; textEn: string; optionsBn?: string[]; optionsEn?: string[] }[];
  /** `audio`: the server already has this voice answer, so a reload need not record it again. */
  answers: (Answer & { audio?: true })[];
};

const STAGES: Stage[] = [1, 2, 3];
const MCQ_COUNT = 15;
const FIXED = { 2: { kind: 'scenario', count: 2 }, 3: { kind: 'voice', count: 5 } } as const;
/** D2: voice uploads are accepted this long after the deadline, so stage 3 closes this much later. */
export const VOICE_GRACE_MS = 5 * 60_000;
const graceFor = (stage: Stage) => (stage === 3 ? VOICE_GRACE_MS : 0);
const REMIND_BEFORE_MS = 24 * 60 * 60_000;
const DAY_MS = 86_400_000;
const MAX_ANSWER_CHARS = 10_000;
/** D-rule: a written answer may have at most this many words (Bangla counted by UAX 29 segments). */
export const MAX_WRITTEN_WORDS = 300;
const MAX_COUNT = 1_000_000;
const CLOCK_SKEW_MS = 60_000;
const RETRY_TIMER_MS = 10 * 60_000;

const notFound = () => new DomainError('not_found', 'Assessment not found');
const conflict = (message: string) => new DomainError('conflict', message);
const invalid = (message: string) => new DomainError('validation_failed', message);

export function assessmentAttemptsService(deps: AssessmentDeps) {
  async function inTx<T>(fn: (tx: Tx) => Promise<T>): Promise<Result<T>> {
    try {
      return ok(await withTx(deps.db, fn));
    } catch (e) {
      if (e instanceof DomainError) return err(e);
      throw e;
    }
  }

  async function closesAt(app: AssessmentSubject & { invitedAt: Date }): Promise<Date> {
    const rules = await deps.jobs.getConfigVersion(app.configVersionId);
    if (!rules) throw new Error('The job rules are missing');
    const base = app.invitedAt.getTime() + rules.assessmentWindowDays * DAY_MS;
    // HR's answer to a written-alternative request moves the close later (D3).
    const [acc] = await deps.db
      .select({ until: accommodations.extendedUntil })
      .from(accommodations)
      .where(eq(accommodations.applicationId, app.applicationId));
    return new Date(Math.max(base, acc?.until?.getTime() ?? 0));
  }

  /** The written alternative to the voice stage, if HR approved it. */
  async function accommodationStatus(db: Db | Tx, applicationId: string) {
    const [row] = await db
      .select({ status: accommodations.status })
      .from(accommodations)
      .where(eq(accommodations.applicationId, applicationId));
    return row?.status;
  }

  /** The application and its window, only if this user owns it. */
  async function mine(user: User, applicationId: string) {
    const app = await deps.pipeline.getForAssessment(applicationId);
    if (!app || app.userId !== user.id) return err(notFound());
    const { invitedAt } = app;
    if (!invitedAt) return err(conflict('You have not been invited to the assessment'));
    return ok({ app, closes: await closesAt({ ...app, invitedAt }) });
  }

  const ofStage = (applicationId: string, stage: Stage) =>
    and(eq(assessmentAttempts.applicationId, applicationId), eq(assessmentAttempts.stage, stage));

  const find = async (db: Db | Tx, applicationId: string, stage: Stage) =>
    (await db.select().from(assessmentAttempts).where(ofStage(applicationId, stage)))[0];

  const lock = async (tx: Tx, applicationId: string, stage: Stage) =>
    (await tx.select().from(assessmentAttempts).where(ofStage(applicationId, stage)).for('update'))[0];

  async function view(a: Attempt): Promise<StageView> {
    const drawn = await deps.jobs.getQuestionsByIds(a.questionIds);
    const saved = await deps.db.select().from(responses).where(eq(responses.attemptId, a.id));
    return {
      stage: a.stage,
      status: a.status,
      deadlineAt: a.deadlineAt,
      questions: drawn.map((q) => ({
        id: q.id,
        textBn: q.textBn,
        textEn: q.textEn,
        ...(q.kind === 'mcq' && { optionsBn: q.optionsBn, optionsEn: q.optionsEn }),
      })),
      answers: saved.map((r) => ({
        questionId: r.questionId,
        ...(r.choice !== null && { choice: r.choice }),
        ...(r.answerText !== null && { text: r.answerText }),
        ...(r.audioFileId !== null && { audio: true as const }),
      })),
    };
  }

  async function pick(app: AssessmentSubject, stage: Stage): Promise<string[]> {
    if (stage === 1) {
      const bank = await deps.jobs.getQuestions(app.jobPostingId, 'mcq');
      const mcqs = bank.flatMap((q) => (q.kind === 'mcq' ? [q] : []));
      return drawQuestions(mcqs, MCQ_COUNT, `${app.applicationId}:1`);
    }
    const { kind, count } = FIXED[stage];
    const fixed = await deps.jobs.getQuestions(app.jobPostingId, kind);
    if (fixed.length < count) throw new Error(`The job has too few ${kind} questions`);
    return fixed.slice(0, count).map((q) => q.id);
  }

  async function move(
    tx: Tx,
    applicationId: string,
    event: 'start_assessment' | 'submit_assessment' | 'lapse_assessment',
    actor: Actor,
  ) {
    const r = await deps.pipeline.transitionInTx(tx, { applicationId, event, actor });
    if (!r.ok) throw r.error;
  }

  const log = (tx: Tx, actor: Actor, action: string, applicationId: string, data: Record<string, unknown>) =>
    deps.audit.append(tx, { actor, action, entityType: 'application', entityId: applicationId, data });

  /** The whole assessment is over: hand it to scoring. */
  async function complete(tx: Tx, applicationId: string, actor: Actor, incomplete: boolean) {
    if (incomplete) {
      const row = { reviewReason: 'incomplete' as const };
      await tx
        .insert(assessmentResults)
        .values({ applicationId, ...row })
        .onConflictDoUpdate({ target: assessmentResults.applicationId, set: row });
    }
    await deps.publisher.publish(
      tx,
      makeEvent('AssessmentSubmitted', actor, { applicationId, incomplete }, deps.clock),
    );
    await move(tx, applicationId, 'submit_assessment', actor);
    await log(tx, actor, 'assessment.submitted', applicationId, { incomplete });
  }

  /** The window, not the stage timer, shortened this attempt: whoever closes it, it is incomplete. */
  const cutShort = (a: Attempt) => a.deadlineAt < deadlineFor(a.stage, a.startedAt);

  /** `a` must be locked and in progress. `drawn` are its questions, for marking stage 1. */
  async function close(tx: Tx, a: Attempt, actor: Actor, drawn: Question[]) {
    let score: number | null = null;
    if (a.stage === 1) {
      const saved = await tx.select().from(responses).where(eq(responses.attemptId, a.id));
      score = markMcq(
        a.questionIds,
        new Map(drawn.flatMap((q) => (q.kind === 'mcq' ? [[q.id, q.correct]] : []))),
        new Map(saved.flatMap((r) => (r.choice === null ? [] : [[r.questionId, r.choice]]))),
      );
    }
    await tx
      .update(assessmentAttempts)
      .set({ status: 'submitted', submittedAt: deps.clock.now(), score })
      .where(eq(assessmentAttempts.id, a.id));
    await log(tx, actor, 'assessment.stage_submitted', a.applicationId, { stage: a.stage, score });
  }

  async function overview(user: User, applicationId: string): Promise<Result<Overview>> {
    const m = await mine(user, applicationId);
    if (!m.ok) return m;
    const { app, closes } = m.value;
    const rows = await deps.db
      .select()
      .from(assessmentAttempts)
      .where(eq(assessmentAttempts.applicationId, applicationId));
    const open =
      (app.status === 'assessment_invited' || app.status === 'assessment_in_progress') &&
      deps.clock.now() < closes;
    const stages = STAGES.map((stage) => {
      const a = rows.find((r) => r.stage === stage);
      if (a) return { stage, state: a.status, deadlineAt: a.deadlineAt };
      const unlocked = stage === 1 || rows.some((r) => r.stage === stage - 1 && r.status === 'submitted');
      return { stage, state: open && unlocked ? ('ready' as const) : ('locked' as const) };
    });
    return ok({ closesAt: closes, stages });
  }

  async function start(user: User, applicationId: string, stage: Stage): Promise<Result<StageView>> {
    const m = await mine(user, applicationId);
    if (!m.ok) return m;
    const { app, closes } = m.value;
    const existing = await find(deps.db, applicationId, stage);
    if (existing) return ok(await view(existing));
    if (deps.clock.now() >= closes) return err(conflict('The assessment window has closed'));
    // Read before the transaction: a second pool connection inside it could starve the pool.
    const questionIds = await pick(app, stage);
    const actor: Actor = { type: 'candidate', id: user.id };

    const r = await inTx(async (tx) => {
      // The application lock makes concurrent starts take turns.
      const status = await deps.pipeline.lockStatus(tx, applicationId);
      const raced = await find(tx, applicationId, stage);
      if (raced) return raced;
      const startedAt = deps.clock.now();
      if (startedAt >= closes) throw conflict('The assessment window has closed');
      if (status !== (stage === 1 ? 'assessment_invited' : 'assessment_in_progress'))
        throw conflict('This stage cannot be started now');
      if (stage > 1 && (await find(tx, applicationId, (stage - 1) as Stage))?.status !== 'submitted')
        throw conflict('Finish the previous stage first');

      // A stage never runs past the window (D1).
      const deadlineAt = new Date(Math.min(deadlineFor(stage, startedAt).getTime(), closes.getTime()));
      const [a] = await tx
        .insert(assessmentAttempts)
        .values({ applicationId, stage, questionIds, startedAt, deadlineAt })
        .returning();
      await deps.publisher.publish(
        tx,
        makeEvent('StageDeadlinePassed', SYSTEM, { applicationId, stage }, deps.clock),
        { startAfter: new Date(deadlineAt.getTime() + graceFor(stage)) },
      );
      if (stage === 1) await move(tx, applicationId, 'start_assessment', actor);
      await log(tx, actor, 'assessment.stage_started', applicationId, { stage });
      return a!;
    });
    return r.ok ? ok(await view(r.value)) : r;
  }

  async function get(user: User, applicationId: string, stage: Stage): Promise<Result<StageView>> {
    const m = await mine(user, applicationId);
    if (!m.ok) return m;
    const a = await find(deps.db, applicationId, stage);
    return a ? ok(await view(a)) : err(notFound());
  }

  /** Why an answer cannot be saved, or null if it can. */
  function problem(
    stage: Stage,
    q: Question | undefined,
    { choice, text }: Answer,
    written: boolean,
  ): string | null {
    if (!q) return 'That question is not part of this stage';
    if (stage === 1) {
      const valid =
        q.kind === 'mcq' &&
        text === undefined &&
        Number.isInteger(choice) &&
        choice! >= 0 &&
        choice! < q.optionsEn.length;
      return valid ? null : 'Choose one of the options';
    }
    if (stage === 2 || written) {
      const valid = choice === undefined && typeof text === 'string' && text.length <= MAX_ANSWER_CHARS;
      if (!valid) return 'Write your answer as text';
      return countWords(text!) > MAX_WRITTEN_WORDS
        ? `Keep your answer to ${MAX_WRITTEN_WORDS} words or fewer`
        : null;
    }
    return 'Voice answers are recorded, not typed';
  }

  async function save(
    user: User,
    applicationId: string,
    stage: Stage,
    patch: SavePatch,
  ): Promise<Result<{ savedAt: Date }>> {
    const m = await mine(user, applicationId);
    if (!m.ok) return m;
    const found = await find(deps.db, applicationId, stage);
    if (!found) return err(notFound());
    const drawn = new Map(
      (await deps.jobs.getQuestionsByIds(found.questionIds)).map((q) => [q.id, q] as const),
    );
    const answers = patch.answers ?? [];
    const written = stage === 3 && (await accommodationStatus(deps.db, applicationId)) === 'approved';
    for (const answer of answers) {
      const why = problem(stage, drawn.get(answer.questionId), answer, written);
      if (why) return err(invalid(why));
    }
    const counts = (['pastes', 'tabSwitches'] as const).flatMap((key) => {
      const n = patch.integrity?.[key];
      return n === undefined ? [] : [[key, n] as const];
    });
    if (counts.some(([, n]) => !Number.isInteger(n) || n < 0 || n > MAX_COUNT))
      return err(invalid('Counts must be whole numbers'));

    return inTx(async (tx) => {
      const status = await deps.pipeline.lockStatus(tx, applicationId);
      const a = (await lock(tx, applicationId, stage))!;
      const savedAt = deps.clock.now();
      if (status !== 'assessment_in_progress' || a.status !== 'in_progress' || !isOpen(a.deadlineAt, savedAt))
        throw conflict('This stage is closed');

      for (const { questionId, choice, text } of answers) {
        // A typed stage 3 answer is stored as the transcript, so the voice rubric scores it as it is.
        const row = {
          choice: choice ?? null,
          answerText: text ?? null,
          ...(written && { transcript: text ?? null, status: 'transcribed' as const }),
        };
        await tx
          .insert(responses)
          .values({ attemptId: a.id, questionId, ...row })
          .onConflictDoUpdate({ target: [responses.attemptId, responses.questionId], set: row });
      }
      if (counts.length) {
        const integrity = { ...a.integrity };
        // The highest total wins, so a retry or a reload never erases a flag.
        for (const [key, n] of counts) integrity[key] = Math.max(n, Number(integrity[key] ?? 0));
        await tx.update(assessmentAttempts).set({ integrity }).where(eq(assessmentAttempts.id, a.id));
      }
      return { savedAt };
    });
  }

  async function submit(
    user: User,
    applicationId: string,
    stage: Stage,
  ): Promise<Result<{ next: Stage | null }>> {
    const m = await mine(user, applicationId);
    if (!m.ok) return m;
    const found = await find(deps.db, applicationId, stage);
    if (!found) return err(notFound());
    const drawn = await deps.jobs.getQuestionsByIds(found.questionIds);
    const actor: Actor = { type: 'candidate', id: user.id };

    return inTx(async (tx) => {
      const status = await deps.pipeline.lockStatus(tx, applicationId);
      const a = (await lock(tx, applicationId, stage))!;
      const next = stage < 3 ? ((stage + 1) as Stage) : null;
      // Submitting twice is harmless.
      if (a.status === 'submitted') return { next };
      if (status !== 'assessment_in_progress') throw conflict('This stage is closed');
      await close(tx, a, actor, drawn);
      if (stage === 3) await complete(tx, applicationId, actor, cutShort(a));
      return { next };
    });
  }

  /**
   * True once `due` has come. A timer far ahead of its time is ignored: the window moved, or the
   * clock is a test's. One that is only just early is retried by the queue.
   */
  function reached(due: Date): boolean {
    const early = due.getTime() - deps.clock.now().getTime();
    if (early > 0 && early <= CLOCK_SKEW_MS) throw new Error('Timer fired early; retry');
    return early <= 0;
  }

  /** The invitation and the three timers. Registered as one job handler. */
  async function onEvent(event: DomainEvent, tx: Tx): Promise<void> {
    const payload = event.payload as { applicationId: string; to?: string; stage?: Stage };
    if (event.type === 'ApplicationTransitioned' && payload.to !== 'assessment_invited') return;
    const { applicationId } = payload;
    const app = await deps.pipeline.getForAssessment(applicationId);
    if (!app?.invitedAt) return;
    const closes = await closesAt({ ...app, invitedAt: app.invitedAt });
    const remindAt = new Date(closes.getTime() - REMIND_BEFORE_MS);

    if (event.type === 'ApplicationTransitioned') {
      for (const [type, startAfter] of [
        ['AssessmentReminderDue', remindAt],
        ['AssessmentWindowClosed', closes],
      ] as const)
        await deps.publisher.publish(tx, makeEvent(type, SYSTEM, { applicationId }, deps.clock), {
          startAfter,
        });
      return;
    }
    if (event.type === 'AssessmentReminderDue') return remind(tx, app, closes, remindAt);
    if (event.type === 'AssessmentWindowClosed') return closeWindow(tx, applicationId, closes);
    return expireStage(tx, applicationId, payload.stage!);
  }

  async function remind(tx: Tx, app: AssessmentSubject, closes: Date, remindAt: Date) {
    if (!reached(remindAt) || deps.clock.now() >= closes) return;
    const status = await deps.pipeline.lockStatus(tx, app.applicationId);
    if (status !== 'assessment_invited' && status !== 'assessment_in_progress') return;
    const to = await deps.emailOf(app.userId);
    const job = await deps.jobs.getJobSchedule(app.jobPostingId);
    if (!to || !job) return;
    await deps.notify.enqueueEmail(tx, {
      to,
      template: 'assessment_reminder',
      locale: app.locale,
      data: {
        jobTitle: app.locale === 'bn' ? job.titleBn : job.titleEn,
        deadline: date(closes, app.locale),
        portalUrl: `${deps.appUrl}/${app.locale}/me/applications`,
      },
      // Once per invitation.
      idempotencyKey: `assessment_reminder:${app.applicationId}:${app.invitedAt!.getTime()}`,
    });
  }

  /** Never declines anyone: an untouched assessment lapses, a started one goes to a person (D1). */
  async function closeWindow(tx: Tx, applicationId: string, closes: Date) {
    if (!reached(closes)) return;
    // D3: the window cannot close on a request nobody has answered; the decision sets a new timer.
    if ((await accommodationStatus(tx, applicationId)) === 'pending') return;
    const status = await deps.pipeline.lockStatus(tx, applicationId);
    if (status === 'assessment_invited') return move(tx, applicationId, 'lapse_assessment', SYSTEM);
    if (status !== 'assessment_in_progress') return;
    const rows = await tx
      .select()
      .from(assessmentAttempts)
      .where(eq(assessmentAttempts.applicationId, applicationId))
      .for('update');
    // An open voice stage keeps its grace for late uploads (D2).
    if (rows.some((a) => a.stage === 3)) return expireStage(tx, applicationId, 3);
    for (const a of rows.filter((r) => r.status === 'in_progress'))
      await close(tx, a, SYSTEM, await deps.jobs.getQuestionsByIds(a.questionIds));
    await complete(tx, applicationId, SYSTEM, true);
  }

  async function expireStage(tx: Tx, applicationId: string, stage: Stage) {
    if ((await deps.pipeline.lockStatus(tx, applicationId)) !== 'assessment_in_progress') return;
    const a = await lock(tx, applicationId, stage);
    if (!a || a.status !== 'in_progress') return;
    if (!reached(new Date(a.deadlineAt.getTime() + graceFor(stage)))) return;
    await close(tx, a, SYSTEM, await deps.jobs.getQuestionsByIds(a.questionIds));
    // Incomplete if the window, not the stage timer, cut the last stage short.
    if (stage === 3) await complete(tx, applicationId, SYSTEM, cutShort(a));
  }

  /** Dead-letter handler: a timer that failed every retry (a database timeout, say) is queued again, never lost. */
  async function retryTimer(event: DomainEvent): Promise<void> {
    // ApplicationTransitioned also reaches other handlers; re-sending it would run them twice.
    if (!['AssessmentReminderDue', 'AssessmentWindowClosed', 'StageDeadlinePassed'].includes(event.type))
      return;
    await withTx(deps.db, (tx) =>
      deps.publisher.publish(tx, makeEvent(event.type, SYSTEM, event.payload, deps.clock), {
        startAfter: new Date(deps.clock.now().getTime() + RETRY_TIMER_MS),
      }),
    );
  }

  return { overview, start, get, save, submit, onEvent, retryTimer };
}

export type Assessment = Omit<ReturnType<typeof assessmentAttemptsService>, 'onEvent' | 'retryTimer'>;
