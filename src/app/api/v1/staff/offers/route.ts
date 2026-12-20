import { z } from 'zod';
import { vivaRoute } from '@/app/api/v1/viva-route';

const body = z.object({
  applicationId: z.string().max(64),
  salary: z.number().int(),
  joiningDate: z.string().max(10),
  location: z.string().max(200),
  reportingManagerName: z.string().max(200),
  reportingManagerEmail: z.string().max(254),
});

export const GET = vivaRoute({ run: ({ c, user }) => c.onboarding.offers.list(user) });

export const POST = vivaRoute({
  input: body,
  status: 201,
  post: true,
  run: ({ c, user, input }) => c.onboarding.offers.draft(user, input),
});
