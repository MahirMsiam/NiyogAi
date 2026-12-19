import { vivaRoute } from '@/app/api/v1/viva-route';

export const POST = vivaRoute({
  post: true,
  run: ({ c, user, params }) => c.scheduling.vivaFeedback.release(user, params.applicationId!),
});
