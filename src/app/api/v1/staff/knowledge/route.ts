import { vivaRoute } from '@/app/api/v1/viva-route';
import { knowledgeCreateInput } from '@/modules/assistant';

export const GET = vivaRoute({ run: ({ c, user }) => c.assistant.knowledge.list(user) });

export const POST = vivaRoute({
  input: knowledgeCreateInput,
  post: true,
  status: 201,
  run: ({ c, user, input }) => c.assistant.knowledge.create(user, input),
});
