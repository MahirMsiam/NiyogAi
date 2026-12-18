import { asc, eq } from 'drizzle-orm';
import districts from '../../../../../seed/data/bd-districts.json';
import universities from '../../../../../seed/data/bd-universities.json';
import honorifics from '../../../../../seed/data/honorifics.json';
import { redact } from '../../screening/domain/redact';
import { assessmentAttempts, assessmentResults, responses } from '../infrastructure/schema';
import type { AssessmentDeps } from './attempts';

/** Lets staff screens read an assessment without importing this module's tables. Text is redacted. */
export const createAssessmentReader =
  (deps: Pick<AssessmentDeps, 'db' | 'jobs' | 'pipeline' | 'emailOf'>) => async (applicationId: string) => {
    const app = await deps.pipeline.getForAssessment(applicationId);
    if (!app) return null;
    const known = { ...app.known, email: (await deps.emailOf(app.userId)) ?? '' };
    const clean = (text: string | null) =>
      text === null ? null : redact(text, known, { universities, districts, honorifics }).text;
    const [result] = await deps.db
      .select()
      .from(assessmentResults)
      .where(eq(assessmentResults.applicationId, applicationId));
    const attempts = await deps.db
      .select()
      .from(assessmentAttempts)
      .where(eq(assessmentAttempts.applicationId, applicationId))
      .orderBy(asc(assessmentAttempts.stage));
    const stages = [];
    for (const a of attempts) {
      const asked = await deps.jobs.getQuestionsByIds(a.questionIds);
      const saved = await deps.db.select().from(responses).where(eq(responses.attemptId, a.id));
      const num = (k: string) => Number(a.integrity[k] ?? 0);
      stages.push({
        stage: a.stage,
        score: a.score,
        integrity: { pastes: num('pastes'), tabSwitches: num('tabSwitches') },
        // Stage 1 is multiple choice: its score is all a reviewer needs.
        answers:
          a.stage === 1
            ? []
            : asked.map((q) => {
                const r = saved.find((s) => s.questionId === q.id);
                return {
                  questionBn: q.textBn,
                  questionEn: q.textEn,
                  text: clean(r?.transcript ?? r?.answerText ?? null),
                };
              }),
      });
    }
    return {
      combined: result?.combined ?? null,
      aiBand: result?.aiBand ?? null,
      reviewReason: result?.reviewReason ?? null,
      stages,
    };
  };
