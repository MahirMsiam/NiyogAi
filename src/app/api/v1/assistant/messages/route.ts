import { getContainer } from '@/container';
import { chatInput } from '@/modules/assistant';
import { clientIp } from '@/shared/http/client-ip';
import { guard, route } from '@/shared/http/handler';
import { scopedKey } from '@/shared/http/idempotency';
import { toProblem } from '@/shared/http/problem';
import { createRateLimiter } from '@/shared/http/rate-limit';
import { DomainError } from '@/shared/kernel';

// Per instance and per minute, on top of the daily caps. Dev and test share the key `unknown`, hence not 10.
const limiter = createRateLimiter({ limit: 30, windowMs: 60_000 });

/**
 * One assistant message. Anyone may call it: with no session, or a staff session, it is the public assistant
 * (level 0, no history, no Idempotency-Key, never the idempotency store). A candidate or employee replays by
 * Idempotency-Key. The service decides mode and level from the session user; nothing in the body can.
 */
export const POST = (request: Request) =>
  guard(request, async (correlationId) => {
    const c = getContainer();
    const user = await c.identity.getSessionUser(request.headers);
    const ip = clientIp(request);
    const signedIn = user && (user.role === 'candidate' || user.role === 'employee') ? user : null;
    if (!limiter(signedIn ? signedIn.id : `ip:${ip ?? 'unknown'}`))
      return toProblem(new DomainError('rate_limited', 'Too many requests'), correlationId);
    // Fixed replies have no user to take a language from when public; the page says which it is showing.
    const locale = new URL(request.url).searchParams.get('lang') === 'en' ? 'en' : 'bn';
    const handle = route({
      input: chatInput,
      handler: (input) => c.assistant.chat.reply({ user, ip, locale, ...input }),
    });
    return signedIn
      ? c.idempotent(scopedKey(request, signedIn), signedIn.id, () => handle(request))
      : handle(request);
  });
