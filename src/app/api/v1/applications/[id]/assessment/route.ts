import { candidateRoute } from './stage-route';

export const GET = candidateRoute({
  run: (a, { userId, applicationId }) => a.overview({ id: userId }, applicationId),
});
