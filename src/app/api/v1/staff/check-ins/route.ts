import { vivaRoute } from '@/app/api/v1/viva-route';

export const GET = vivaRoute({
  run: ({ c, user, request }) =>
    c.onboarding.checkIns.listForStaff(user, {
      band: new URL(request.url).searchParams.get('band') ?? undefined,
    }),
});
