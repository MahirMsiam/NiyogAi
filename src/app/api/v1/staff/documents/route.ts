import { vivaRoute } from '@/app/api/v1/viva-route';

export const GET = vivaRoute({
  run: ({ c, user, request }) =>
    c.onboarding.review.list(user, { status: new URL(request.url).searchParams.get('status') ?? undefined }),
});
