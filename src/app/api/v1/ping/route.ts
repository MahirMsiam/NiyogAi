import { ok } from '@/shared/kernel';
import { route } from '@/shared/http/handler';

const ping = route({ handler: async () => ok({ ok: true }) });

export const GET = ping;
export const POST = ping;
