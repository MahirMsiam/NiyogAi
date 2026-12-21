import { z } from 'zod';

/** What `assistant.chat` returns: the answer and the chunk ids it relied on (`status` is the status block). */
export const assistantChatReplySchema = z.object({
  answer: z.string().min(1).max(1200),
  usedChunkIds: z.array(z.string().min(1).max(100)).max(4),
  // false when the sources do not hold the answer; a cited "not provided" must not pass as a sourced answer.
  answerable: z.boolean().default(true),
});
export type AssistantChatReply = z.infer<typeof assistantChatReplySchema>;

/** What `practice.feedback` returns: two strengths, two improvements, three 0 to 4 ratings. */
const rating = z.number().int().min(0).max(4);
export const practiceFeedbackSchema = z.object({
  // A small model writes three points now and then: keep the first two instead of failing the whole session.
  strengths: z
    .array(z.string().min(1).max(400))
    .min(2)
    .transform((a) => a.slice(0, 2)),
  improvements: z
    .array(z.string().min(1).max(400))
    .min(2)
    .transform((a) => a.slice(0, 2)),
  ratings: z.object({ relevance: rating, reasoning: rating, example: rating }),
});
export type PracticeFeedback = z.infer<typeof practiceFeedbackSchema>;
