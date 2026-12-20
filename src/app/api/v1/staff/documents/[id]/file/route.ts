import { vivaFileRoute } from '@/app/api/v1/viva-route';

/** The audited HR view: the service writes the `document.viewed` entry. */
export const GET = vivaFileRoute(({ c, user, params }) => c.onboarding.review.openFile(user, params.id!));
