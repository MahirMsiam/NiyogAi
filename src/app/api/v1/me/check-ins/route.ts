import { vivaRoute } from '@/app/api/v1/viva-route';

export const GET = vivaRoute({ run: ({ c, user }) => c.onboarding.checkIns.listMine(user) });
