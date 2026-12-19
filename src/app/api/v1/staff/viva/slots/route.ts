import { z } from 'zod';
import { vivaRoute } from '@/app/api/v1/viva-route';

const when = z.iso.datetime({ offset: true }).transform((s) => new Date(s));
const body = z.object({
  jobPostingId: z.string().max(64),
  startsAt: when,
  endsAt: when,
  location: z.string().max(200),
  room: z.string().max(200),
  panelUserIds: z.array(z.string().max(64)).max(10),
  chairUserId: z.string().max(64),
});

export const GET = vivaRoute({
  run: ({ c, user, request }) =>
    c.scheduling.slots.list(user, {
      jobPostingId: new URL(request.url).searchParams.get('jobPostingId') ?? '',
    }),
});

export const POST = vivaRoute({
  input: body,
  status: 201,
  post: true,
  run: ({ c, user, input }) => c.scheduling.slots.create(user, input),
});
