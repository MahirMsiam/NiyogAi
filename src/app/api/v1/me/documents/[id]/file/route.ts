import { vivaFileRoute } from '@/app/api/v1/viva-route';

export const GET = vivaFileRoute(({ c, user, params }) =>
  c.onboarding.documents.fileForOwner(user, params.id!),
);
