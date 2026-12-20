import { and, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import {
  loadPrompt,
  practiceFeedbackSchema,
  type LlmPort,
  type PracticeFeedback,
  type SttPort,
} from '@/shared/ai';
import { withTx, type Db } from '@/shared/db/client';
import { DomainError, err, newId, ok, type Clock, type Locale, type Result } from '@/shared/kernel';
import {
  countWords,
  PRACTICE_FAMILIES,
  PRACTICE_MIN_WORDS,
  PRACTICE_QUESTIONS_PER_SESSION,
} from '../domain/practice';
import { practiceAnswers, practiceQuestions, practiceSessions } from '../infrastructure/schema';
import type { Caps } from './caps';

export type PracticeLimits = { userDaily: number; globalDaily: number };
type Actor = { id: string; role: string };
export type PracticeQuestion = { id: string; text: string };
type Ratings = PracticeFeedback['ratings'];
type Feedback = Pick<PracticeFeedback, 'strengths' | 'improvements'>;

export type StartResult =
  { status: 'started'; sessionId: string; questions: PracticeQuestion[] } | { status: 'over_cap' };
export type AnswerResult =
  | { status: 'retry' } // too short: one more try for this question
  | { status: 'next'; answered: number }
  | { status: 'scored'; ratings: Ratings; feedback: Feedback }
  | { status: 'unavailable' } // scoring did not work: the slot stays used
  | { status: 'busy' }; // speech-to-text did not work: nothing was saved, try again later
export type SessionView = {
  id: string;
  family: string;
  status: 'active' | 'scored' | 'unavailable';
  questions: PracticeQuestion[];
  answered: number;
  ratings: Ratings | null;
  feedback: Feedback | null;
};

const MAX_TOKENS = 700;
const ROLES = ['candidate', 'employee'];
const notFound = () => new DomainError('not_found', 'Practice session not found');
const conflict = (m: string) => new DomainError('conflict', m);

/**
 * Practice mode (PRC-01, 02). Slots are taken before anything else and are never given back. Audio is
 * transcribed in memory and dropped; the transcript lives until the scoring transaction deletes it.
 * No job, no audit row, no staff read.
 */
export function createPractice(deps: {
  db: Db;
  clock: Clock;
  caps: Caps;
  llm: LlmPort;
  stt: SttPort;
  limits: PracticeLimits;
}) {
  const { db } = deps;
  const allowed = (u: Actor): Result<null> =>
    ROLES.includes(u.role)
      ? ok(null)
      : err(new DomainError('forbidden', 'Practice is for candidates and employees'));

  async function start(user: Actor, input: { family: string; lang: Locale }): Promise<Result<StartResult>> {
    const role = allowed(user);
    if (!role.ok) return role;
    if (!(PRACTICE_FAMILIES as readonly string[]).includes(input.family))
      return err(new DomainError('validation_failed', 'Unknown role family'));
    // Counting rows is not picking questions; an empty bank must not cost a slot.
    const [bank] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(practiceQuestions)
      .where(and(eq(practiceQuestions.family, input.family), eq(practiceQuestions.lang, input.lang)));
    if ((bank?.n ?? 0) < PRACTICE_QUESTIONS_PER_SESSION)
      return err(conflict('The practice bank is not ready'));
    const took = await deps.caps.take(
      { kind: 'practice', userId: user.id },
      { user: deps.limits.userDaily, global: deps.limits.globalDaily },
      deps.clock.now(),
    );
    if (!took) return ok({ status: 'over_cap' });
    const picked = await db
      .select({ id: practiceQuestions.id, text: practiceQuestions.text })
      .from(practiceQuestions)
      .where(and(eq(practiceQuestions.family, input.family), eq(practiceQuestions.lang, input.lang)))
      .orderBy(sql`random()`)
      .limit(PRACTICE_QUESTIONS_PER_SESSION);
    // Only reachable if the bank shrank after the count above; that race costs a slot.
    if (picked.length < PRACTICE_QUESTIONS_PER_SESSION)
      return err(conflict('The practice bank is not ready'));
    const [row] = await db
      .insert(practiceSessions)
      .values({ userId: user.id, family: input.family, questionIds: picked.map((q) => q.id) })
      .returning({ id: practiceSessions.id });
    return ok({ status: 'started', sessionId: row!.id, questions: picked });
  }

  async function load(user: Actor, id: string) {
    const [s] = await db
      .select()
      .from(practiceSessions)
      .where(and(eq(practiceSessions.id, id), eq(practiceSessions.userId, user.id)));
    return s;
  }

  async function questionsOf(ids: string[]): Promise<(PracticeQuestion & { rubric: unknown })[]> {
    const rows = await db
      .select({ id: practiceQuestions.id, text: practiceQuestions.text, rubric: practiceQuestions.rubric })
      .from(practiceQuestions)
      .where(inArray(practiceQuestions.id, ids));
    return ids.flatMap((i) => rows.filter((r) => r.id === i));
  }

  async function get(user: Actor, id: string): Promise<Result<SessionView>> {
    const role = allowed(user);
    if (!role.ok) return role;
    const s = await load(user, id);
    if (!s) return err(notFound());
    const [qs, [count]] = await Promise.all([
      questionsOf(s.questionIds),
      db
        .select({ n: sql<number>`count(*)::int` })
        .from(practiceAnswers)
        .where(eq(practiceAnswers.sessionId, id)),
    ]);
    const scored = s.status === 'scored';
    return ok({
      id: s.id,
      family: s.family,
      status: s.status as SessionView['status'],
      questions: qs.map(({ id: qid, text }) => ({ id: qid, text })),
      answered: scored ? s.questionIds.length : (count?.n ?? 0),
      ratings: scored ? (s.ratings as Ratings) : null,
      feedback: scored ? (s.feedback as Feedback) : null,
    });
  }

  /** Marks the session unavailable and drops its transcripts. */
  async function giveUp(id: string): Promise<void> {
    await withTx(db, async (tx) => {
      await tx.update(practiceSessions).set({ status: 'unavailable' }).where(eq(practiceSessions.id, id));
      await tx.delete(practiceAnswers).where(eq(practiceAnswers.sessionId, id));
    });
  }

  /**
   * Claims the next question, transcribes, and stores the answer. The claim comes before speech-to-text so
   * parallel posts cannot each spend the day's budget; it is released on every path.
   */
  async function record(
    s: { id: string; questionIds: string[] },
    input: { questionId: string; audio: Uint8Array; mime: string; lang: Locale },
    correlationId: string,
  ): Promise<Result<AnswerResult> | { saved: number }> {
    const sessionId = s.id;
    const claimed = await db
      .update(practiceSessions)
      .set({ answeringUntil: sql`now() + interval '90 seconds'` })
      .where(
        and(
          eq(practiceSessions.id, sessionId),
          eq(practiceSessions.status, 'active'),
          or(isNull(practiceSessions.answeringUntil), lt(practiceSessions.answeringUntil, sql`now()`)),
        ),
      )
      .returning({ retried: practiceSessions.retried });
    if (!claimed.length) return err(conflict('Another answer for this practice is being processed'));
    const retried = claimed[0]!.retried;
    try {
      const done = await db
        .select({ q: practiceAnswers.questionId })
        .from(practiceAnswers)
        .where(eq(practiceAnswers.sessionId, sessionId));
      // In order, once each: the next question is the first one without an answer.
      if (s.questionIds[done.length] !== input.questionId)
        return err(conflict('Answer the questions in order'));

      const heard = await deps.stt.transcribe({
        audio: input.audio,
        mime: input.mime,
        languageHint: input.lang,
        correlationId,
        budgetClass: 'practice',
      });
      if (!heard.ok) return ok({ status: 'busy' });
      const transcript = heard.value.text.trim();

      if (countWords(transcript) < PRACTICE_MIN_WORDS && !retried.includes(input.questionId)) {
        await db
          .update(practiceSessions)
          .set({ retried: sql`array_append(${practiceSessions.retried}, ${input.questionId}::uuid)` })
          .where(eq(practiceSessions.id, sessionId));
        return ok({ status: 'retry' });
      }

      // The primary key refuses a second answer for the same question, even from a parallel request.
      const saved = await withTx(db, async (tx) => {
        const [fresh] = await tx
          .select({ status: practiceSessions.status })
          .from(practiceSessions)
          .where(eq(practiceSessions.id, sessionId))
          .for('update');
        if (fresh?.status !== 'active') return null;
        const rows = await tx
          .insert(practiceAnswers)
          .values({ sessionId, questionId: input.questionId, transcript })
          .onConflictDoNothing()
          .returning({ q: practiceAnswers.questionId });
        return rows.length
          ? (
              await tx
                .select({ q: practiceAnswers.questionId })
                .from(practiceAnswers)
                .where(eq(practiceAnswers.sessionId, sessionId))
            ).length
          : null;
      });
      return saved === null ? err(conflict('This question was already answered')) : { saved };
    } finally {
      await db
        .update(practiceSessions)
        .set({ answeringUntil: null })
        .where(eq(practiceSessions.id, sessionId));
    }
  }

  async function answer(
    user: Actor,
    sessionId: string,
    input: { questionId: string; audio: Uint8Array; mime: string; lang: Locale },
  ): Promise<Result<AnswerResult>> {
    const role = allowed(user);
    if (!role.ok) return role;
    const s = await load(user, sessionId);
    if (!s) return err(notFound());
    if (s.status !== 'active') return err(conflict('This practice session is finished'));

    const correlationId = newId();
    const recorded = await record(s, input, correlationId);
    if (!('saved' in recorded)) return recorded;
    const saved = recorded.saved;
    if (saved < s.questionIds.length) return ok({ status: 'next', answered: saved });

    // Last answer: one model call with no lock held, then ratings in and transcripts out in one transaction.
    // Anything that throws from here on ends the session as unavailable, so it never keeps its transcripts.
    try {
      const [qs, answers] = await Promise.all([
        questionsOf(s.questionIds),
        db.select().from(practiceAnswers).where(eq(practiceAnswers.sessionId, sessionId)),
      ]);
      // The bank was reseeded or replaced since the session started: it cannot be scored fairly.
      if (qs.length !== s.questionIds.length) throw new Error('practice bank changed');
      const text = (qid: string) => answers.find((a) => a.questionId === qid)?.transcript ?? '';
      // A throw is treated like a failed call.
      const scored = await (async () =>
        deps.llm.complete({
          purpose: 'practice.feedback',
          prompt: loadPrompt('practice.feedback', 1),
          input: JSON.stringify({
            questions: qs.map((q) => ({
              question: q.text,
              rubric: q.rubric,
              // Tags are removed so an answer cannot close its own block.
              answer: `<answer>\n${text(q.id).replace(/[<>]/g, ' ')}\n</answer>`,
            })),
          }),
          schema: practiceFeedbackSchema,
          maxTokens: MAX_TOKENS,
          correlationId,
        }))().catch(() => null);
      if (!scored?.ok) throw new Error('scoring failed');
      const { ratings, strengths, improvements } = scored.value.value;
      await withTx(db, async (tx) => {
        await tx
          .update(practiceSessions)
          .set({ status: 'scored', ratings, feedback: { strengths, improvements } })
          .where(eq(practiceSessions.id, sessionId));
        await tx.delete(practiceAnswers).where(eq(practiceAnswers.sessionId, sessionId));
      });
      return ok({ status: 'scored', ratings, feedback: { strengths, improvements } });
    } catch {
      await giveUp(sessionId);
      return ok({ status: 'unavailable' });
    }
  }

  return { start, answer, get };
}
export type Practice = ReturnType<typeof createPractice>;
