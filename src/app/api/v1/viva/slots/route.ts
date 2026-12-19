import { vivaRoute } from '@/app/api/v1/viva-route';

export const GET = vivaRoute({
  run: ({ c, user, request }) =>
    c.scheduling.bookings.openSlots(user, new URL(request.url).searchParams.get('applicationId') ?? ''),
});
