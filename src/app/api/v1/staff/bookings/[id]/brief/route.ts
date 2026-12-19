import { vivaRoute } from '@/app/api/v1/viva-route';

export const GET = vivaRoute({ run: ({ c, user, params }) => c.scheduling.views.brief(user, params.id!) });
