import { toNextJsHandler } from 'better-auth/next-js';
import { getContainer } from '@/container';

const handler = () => toNextJsHandler(getContainer().identity.auth);

export const GET = (req: Request) => handler().GET(req);
export const POST = (req: Request) => handler().POST(req);
