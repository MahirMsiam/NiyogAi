import type { SessionUser } from '@/modules/identity';
import type { AccessLevel } from '@/shared/kernel';

export type Mode = 'public' | 'candidate' | 'employee';
export type Resolved = { mode: Mode; level: AccessLevel; userId?: string };

/**
 * Who is asking and at which level. The only input is the session user, which `getSessionUser` reads from the
 * database on every call, so a level change applies to the next message (A6). Nothing in the request body or
 * headers reaches this function. Any staff role (or an unknown one) gets the public view with no history.
 */
export function resolveMode(user: Pick<SessionUser, 'id' | 'role' | 'accessLevel'> | null): Resolved {
  if (user?.role === 'candidate') return { mode: 'candidate', level: user.accessLevel, userId: user.id };
  if (user?.role === 'employee') return { mode: 'employee', level: user.accessLevel, userId: user.id };
  return { mode: 'public', level: 0 };
}
