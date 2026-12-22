import { z } from 'zod';
import { vivaRoute } from '@/app/api/v1/viva-route';

/** The service takes the daily slots before it creates a session and answers over the cap with a friendly status, not an error. */
export const POST = vivaRoute({
  input: z.object({ family: z.string().min(1).max(60), lang: z.enum(['bn', 'en']) }).strict(),
  post: true,
  status: 201,
  run: ({ c, user, input }) => c.assistant.practice.start(user, input),
});
