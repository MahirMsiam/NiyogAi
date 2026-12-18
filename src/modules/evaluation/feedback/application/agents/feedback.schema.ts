import { z } from 'zod';
import type { Locale } from '@/shared/kernel';

const words = (s: string) => s.trim().split(/\s+/).length;
const line = z.string().trim().min(1).max(400);

/** Output of agent A4 (04 §A4). The language must be the candidate's, so the schema is per request. */
export const feedbackOutputFor = (language: Locale) =>
  z.object({
    summary: z
      .string()
      .trim()
      .min(1)
      .refine((s) => words(s) <= 60, 'summary is at most 60 words'),
    strengths: z.array(line).length(2),
    improvements: z.array(z.object({ area: line, action: line })).length(3),
    practiceSuggestions: z.array(line).min(1).max(3),
    language: z.literal(language),
  });
