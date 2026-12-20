import { vivaRoute } from '@/app/api/v1/viva-route';

// No role check here: a hired user has role `employee` and still reads their own offer.
export const GET = vivaRoute({
  run: ({ c, user, params }) => c.onboarding.offers.getForCandidate(user, params.id!),
});
