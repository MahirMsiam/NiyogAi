import { z } from 'zod';
import { candidateRoute } from '../../stage-route';

const body = z.object({
  answers: z
    .array(
      z.object({
        questionId: z.string().max(64),
        choice: z.number().optional(),
        text: z.string().optional(),
      }),
    )
    .max(50)
    .optional(),
  integrity: z.object({ pastes: z.number().optional(), tabSwitches: z.number().optional() }).optional(),
});

export const GET = candidateRoute({
  run: (a, { userId, applicationId, stage }) => a.get({ id: userId }, applicationId, stage),
});

export const PATCH = candidateRoute({
  input: body,
  run: (a, { userId, applicationId, stage }, patch) => a.save({ id: userId }, applicationId, stage, patch),
});
