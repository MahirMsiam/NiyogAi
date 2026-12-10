import { and, asc, eq, inArray } from 'drizzle-orm';
import type { Db } from '@/shared/db/client';
import type { Question } from '../domain/question';
import { questions } from '../infrastructure/schema';

function toQuestion(r: typeof questions.$inferSelect): Question {
  const { id, kind, textBn, textEn } = r;
  return kind === 'mcq'
    ? {
        id,
        kind,
        textBn,
        textEn,
        topic: r.topic!,
        optionsBn: r.optionsBn!,
        optionsEn: r.optionsEn!,
        correct: r.correct!,
      }
    : { id, kind, textBn, textEn, rubric: r.rubric!, position: r.position! };
}

/** Server only: every result includes answer keys or rubrics. */
export function questionReader(db: Db) {
  return {
    /** The live bank of one job: retired questions are left out. */
    async getQuestions(jobPostingId: string, kind: Question['kind']): Promise<Question[]> {
      const rows = await db
        .select()
        .from(questions)
        .where(
          and(
            eq(questions.jobPostingId, jobPostingId),
            eq(questions.kind, kind),
            eq(questions.retired, false),
          ),
        )
        .orderBy(asc(questions.position), asc(questions.id));
      return rows.map(toQuestion);
    },

    /** In the order asked for. Includes retired questions: past attempts still refer to them. */
    async getQuestionsByIds(ids: string[]): Promise<Question[]> {
      if (ids.length === 0) return [];
      const rows = await db.select().from(questions).where(inArray(questions.id, ids));
      const byId = new Map(rows.map((r) => [r.id, toQuestion(r)]));
      return ids.flatMap((id) => byId.get(id) ?? []);
    },
  };
}
