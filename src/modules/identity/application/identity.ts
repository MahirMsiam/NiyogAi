import { eq, inArray } from 'drizzle-orm';
import type { AuditWriter } from '@/shared/audit';
import type { Db } from '@/shared/db/client';
import type { JobsRuntime } from '@/shared/jobs';
import type { AccessLevel, Clock, Locale } from '@/shared/kernel';
import { isStaff, type Role } from '../domain/roles';
import { createAuth, type AuthDeps } from '../infrastructure/auth';
import { session, staffMfa, user } from '../infrastructure/schema';
import { registerEmployeeHandler } from './employee-handler';
import { createMfa } from './mfa';
import { STAFF_ABSOLUTE_MS, STAFF_IDLE_MS, type SessionUser } from './session';

export function createIdentity(deps: AuthDeps & { dataEncryptionKey: string }) {
  const auth = createAuth(deps);
  const mfa = createMfa({ db: deps.db, clock: deps.clock, dataEncryptionKey: deps.dataEncryptionKey });

  /** Role and access level come from the DB on every call (ADR-010); staff sessions time out. */
  async function getSessionUser(headers: Headers): Promise<SessionUser | null> {
    const found = await auth.api.getSession({ headers, query: { disableCookieCache: true } });
    if (!found) return null;
    const [row] = await deps.db
      .select({ u: user, s: session, mfaConfirmed: staffMfa.confirmed })
      .from(session)
      .innerJoin(user, eq(user.id, session.userId))
      .leftJoin(staffMfa, eq(staffMfa.userId, user.id))
      .where(eq(session.id, found.session.id));
    if (!row) return null;
    const role = row.u.role as Role;
    const now = deps.clock.now().getTime();
    if (isStaff(role)) {
      const lastSeen = (row.s.lastSeenAt ?? row.s.createdAt).getTime();
      if (now - row.s.createdAt.getTime() > STAFF_ABSOLUTE_MS || now - lastSeen > STAFF_IDLE_MS) {
        await deps.db.delete(session).where(eq(session.id, row.s.id));
        return null;
      }
    }
    if (!row.s.lastSeenAt || now - row.s.lastSeenAt.getTime() > 60_000) {
      await deps.db.update(session).set({ lastSeenAt: deps.clock.now() }).where(eq(session.id, row.s.id));
    }
    return {
      id: row.u.id,
      sessionId: row.s.id,
      email: row.u.email,
      role,
      accessLevel: row.u.accessLevel as AccessLevel,
      locale: row.u.locale as Locale,
      mfaEnrolled: row.mfaConfirmed === true,
      mfaVerified: row.s.mfaVerifiedAt !== null,
    };
  }

  return {
    auth,
    mfa,
    getSessionUser,
    /** For notifying a user when there is no request, e.g. from a background job. */
    async getEmail(userId: string): Promise<string | null> {
      const [row] = await deps.db.select({ email: user.email }).from(user).where(eq(user.id, userId));
      return row?.email ?? null;
    },
    /** Roles of the given users; unknown ids are absent from the map. */
    async getRoles(ids: string[]): Promise<Map<string, Role>> {
      if (ids.length === 0) return new Map();
      const rows = await deps.db
        .select({ id: user.id, role: user.role })
        .from(user)
        .where(inArray(user.id, ids));
      return new Map(rows.map((r) => [r.id, r.role as Role]));
    },
    /** Email and locale of everyone holding one of the roles, in a fixed order (for staff notices from a job). */
    async emailsWithRole(roles: Role[]): Promise<{ email: string; locale: Locale }[]> {
      if (roles.length === 0) return [];
      const rows = await deps.db
        .select({ email: user.email, locale: user.locale })
        .from(user)
        .where(inArray(user.role, roles))
        .orderBy(user.email);
      return rows.map((r) => ({ email: r.email, locale: r.locale as Locale }));
    },
    /** Registers the job handlers; the audit writer is passed here because the container builds it after identity. */
    register: (runtime: JobsRuntime, audit: AuditWriter) => registerEmployeeHandler(runtime, { audit }),
    /** Records activity for idle tracking (getSessionUser already does this). */
    touchSession: async (headers: Headers) => void (await getSessionUser(headers)),
  };
}

export type Identity = ReturnType<typeof createIdentity>;
export type { Db, Clock };
