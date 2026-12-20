import { z } from 'zod';
import { vivaRoute } from '@/app/api/v1/viva-route';
import { clientIp } from '@/shared/http/client-ip';

export const POST = vivaRoute({
  input: z.object({ fullName: z.string().max(200) }),
  post: true,
  run: ({ c, user, params, input, request }) =>
    c.onboarding.offers.accept(user, {
      offerId: params.id!,
      fullName: input.fullName,
      ip: clientIp(request),
    }),
});
