import { candidateRoute } from '../../../stage-route';

export const POST = candidateRoute({
  run: (a, { userId, applicationId, stage }) => a.submit({ id: userId }, applicationId, stage),
});
