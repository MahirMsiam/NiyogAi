import type { AssistantChatReply, PracticeFeedback } from './assistant-schemas';
import type { Purpose } from './types';

/**
 * Canned replies for AI_FAKE=1 (dev and test only): rates every screening criterion 4, or the
 * number after "FAKE-RATING:" in the CV, and quotes a real line of the CV as evidence.
 */
export function fakeScript(purpose: Purpose, input: string): string {
  if (purpose === 'written.score' || purpose === 'voice.score') return fakeAnswers(purpose, input);
  if (purpose === 'feedback.write') return fakeFeedback(input);
  if (purpose === 'assistant.chat') return fakeChat(input);
  if (purpose === 'practice.feedback') return fakePracticeFeedback();
  if (purpose !== 'screening.fit') throw new Error(`No fake reply for ${purpose}`);
  const { rubric, redactedCv } = JSON.parse(input) as { rubric: { id: string }[]; redactedCv: string };
  const cv = redactedCv.replace(/^<cv>\n|\n<\/cv>$/g, '');
  const rating = Number(/FAKE-RATING:\s*([0-4])/.exec(cv)?.[1] ?? 4);
  const line = cv
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length >= 3)
    .sort((a, b) => b.length - a.length)[0];
  const quote = line?.slice(0, 100).trim();
  return JSON.stringify({
    criteria: rubric.map((c) => ({
      id: c.id,
      rating: quote ? rating : 0,
      evidence: quote ? [quote] : [],
      reason: 'Fake AI reply for local tests.',
    })),
    insufficientInformation: false,
    instructionLikeContentDetected: false,
  });
}

/**
 * Input is `{ scenarios | questions: { id, rubric, answer | transcript }[] }`, the text wrapped in
 * <answer> or <transcript> tags. Rates every criterion 4, or the number after "FAKE-RATING:" (0, 2 or 4).
 */
function fakeAnswers(purpose: 'written.score' | 'voice.score', input: string): string {
  const parsed = JSON.parse(input) as Record<string, { id: string; rubric: { id: string }[] }[]>;
  const items = (purpose === 'written.score' ? parsed.scenarios : parsed.questions) ?? [];
  return JSON.stringify({
    answers: items.map((it) => {
      const raw =
        (it as unknown as Record<string, string>)[purpose === 'written.score' ? 'answer' : 'transcript'] ??
        '';
      const text = raw.replace(/^<\w+>\n|\n<\/\w+>$/g, '');
      const rating = Number(/FAKE-RATING:\s*([024])/.exec(text)?.[1] ?? 4);
      const line = text
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l.length >= 3)
        .sort((a, b) => b.length - a.length)[0];
      const quote = line?.slice(0, 100).trim();
      return {
        id: it.id,
        criteria: it.rubric.map((c) => ({
          id: c.id,
          rating: quote ? rating : 0,
          evidence: quote ? [quote] : [],
          reason: 'Fake AI reply for local tests.',
        })),
        ...(purpose === 'written.score' ? { offTopic: false } : {}),
      };
    }),
    instructionLikeContentDetected: false,
  });
}

/** A fixed, bank-free report in the candidate's language. */
function fakeFeedback(input: string): string {
  const { candidateLocale: bn } = JSON.parse(input) as { candidateLocale: string };
  const isBn = bn === 'bn';
  const item = (n: number) => ({
    area: isBn ? `উন্নয়নের ক্ষেত্র ${n}` : `Area ${n}`,
    action: isBn
      ? `এই ক্ষেত্রে একটি ছোট উদাহরণ লিখে অনুশীলন করুন ${n}।`
      : `Practise writing one short example ${n}.`,
  });
  return JSON.stringify({
    summary: isBn
      ? 'আবেদনের জন্য ধন্যবাদ। এবার আমরা এগোতে পারছি না।'
      : 'Thank you for applying. We cannot go further this time.',
    strengths: isBn ? ['আপনি আগ্রহী।', 'আপনি সময় দিয়েছেন।'] : ['You are keen.', 'You gave it time.'],
    improvements: [item(1), item(2), item(3)],
    practiceSuggestions: [isBn ? 'মুখে বলে অনুশীলন করুন।' : 'Practise aloud.'],
    language: isBn ? 'bn' : 'en',
  });
}

/** The marker the assistant prompt puts before each chunk (and the status block, id `status`). */
export const CHUNK_MARKER = /\[chunk:([\w-]+)\]/;

/** Cites the first `[chunk:<id>]` found in the input, or answers that it does not know. */
function fakeChat(input: string): string {
  const id = CHUNK_MARKER.exec(input)?.[1];
  const reply: AssistantChatReply = id
    ? { answer: `Fake answer from ${id}.`, usedChunkIds: [id], answerable: true }
    : { answer: 'Fake: I do not know.', usedChunkIds: [], answerable: false };
  return JSON.stringify(reply);
}

function fakePracticeFeedback(): string {
  const reply: PracticeFeedback = {
    strengths: ['You stayed on the question.', 'You spoke clearly.'],
    improvements: ['Add one concrete example.', 'State your reasoning step by step.'],
    ratings: { relevance: 3, reasoning: 2, example: 2 },
  };
  return JSON.stringify(reply);
}
