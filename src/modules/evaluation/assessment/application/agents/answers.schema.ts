import { z } from 'zod';
import type { RedactedText } from '../../../screening/domain/redact';
import { verifyEvidence } from '../../../screening/domain/score';

const criterion = z
  .object({
    id: z.string(),
    rating: z.union([z.literal(0), z.literal(2), z.literal(4)]),
    evidence: z.array(z.string().max(600)).max(3),
    reason: z.string().max(1000),
  })
  .strict();

/** Output of agent A2 (04 §3): one entry per scenario answer. */
export const WrittenScoreOutput = z
  .object({
    answers: z.array(
      z.object({ id: z.string(), criteria: z.array(criterion), offTopic: z.boolean() }).strict(),
    ),
    instructionLikeContentDetected: z.boolean(),
  })
  .strict();

/** Output of agent A3 (04 §3): one entry per voice answer. No offTopic: content is judged by the rubric. */
export const VoiceScoreOutput = z
  .object({
    answers: z.array(z.object({ id: z.string(), criteria: z.array(criterion) }).strict()),
    instructionLikeContentDetected: z.boolean(),
  })
  .strict();

/** What the code knows about one answer: its rubric's criterion ids and the redacted text sent to the model. */
export type AnswerSpec = { id: string; criterionIds: string[]; answer: RedactedText };

type Scored = { answers: { id: string; criteria: z.infer<typeof criterion>[] }[] };

// Same-as-A1 post-validation: ids match exactly, evidence quotes the answer. A failure makes the gateway repair once.
const matches = (o: Scored, specs: AnswerSpec[]) =>
  o.answers.length === specs.length &&
  specs.every((s) => {
    const a = o.answers.find((x) => x.id === s.id);
    return (
      !!a &&
      a.criteria.length === s.criterionIds.length &&
      s.criterionIds.every((id) => a.criteria.filter((c) => c.id === id).length === 1) &&
      verifyEvidence(a, s.answer).valid
    );
  });

export const writtenOutputFor = (specs: AnswerSpec[]) =>
  WrittenScoreOutput.refine((o) => matches(o, specs), 'answers must match the rubrics and quote the answers');

export const voiceOutputFor = (specs: AnswerSpec[]) =>
  VoiceScoreOutput.refine(
    (o) => matches(o, specs),
    'answers must match the rubrics and quote the transcripts',
  );
