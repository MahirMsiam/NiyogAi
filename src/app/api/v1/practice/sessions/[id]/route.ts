import { z } from 'zod';
import { vivaRoute } from '@/app/api/v1/viva-route';
import { DomainError, err } from '@/shared/kernel';

export const GET = vivaRoute({
  run: ({ c, user, params }) => {
    const id = z.string().uuid().safeParse(params.id);
    return id.success
      ? c.assistant.practice.get(user, id.data)
      : Promise.resolve(err(new DomainError('not_found', 'Practice session not found')));
  },
});
