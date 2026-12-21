import { vivaRoute } from '@/app/api/v1/viva-route';
import { knowledgeEditInput } from '@/modules/assistant';

export const PATCH = vivaRoute({
  input: knowledgeEditInput,
  post: true,
  run: ({ c, user, params, input }) => c.assistant.knowledge.edit(user, params.id!, input),
});
