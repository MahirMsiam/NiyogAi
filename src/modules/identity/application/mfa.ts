import { eq, sql } from 'drizzle-orm';
import { Secret, TOTP } from 'otpauth';
import type { AuditWriter } from '@/shared/audit';
import { withTx, type Db, type Tx } from '@/shared/db/client';
import { decrypt, encrypt } from '@/shared/crypto/aead';
import { DomainError, err, ok, type Clock, type Result } from '@/shared/kernel';
import { session, staffMfa } from '../infrastructure/schema';
import type { SessionUser } from './session';

const PERIOD = 30;
const MAX_FAILURES = 5;

const totp = (secret: string, label = 'staff') =>
  new TOTP({ issuer: 'Niyog AI', label, algorithm: 'SHA1', digits: 6, period: PERIOD, secret });

export function createMfa(deps: { db: Db; clock: Clock; dataEncryptionKey: string; audit: AuditWriter }) {
  const log = (tx: Tx, userId: string, action: string) =>
    deps.audit.append(tx, {
      actor: { type: 'human', id: userId },
      action,
      entityType: 'user',
      entityId: userId,
    });

  return {
    /**
     * Starts enrolment. Refused once an authenticator is confirmed: only an admin reset may replace it.
     * `fromWeb` (a signed-in session) is also refused when the admin script already provisioned a secret,
     * or whoever signs in first could swap it for their own. The script writes its own audit entry.
     */
    async enrol(
      userId: string,
      label?: string,
      opts?: { fromWeb?: boolean },
    ): Promise<{ secret: string; uri: string }> {
      const secret = new Secret({ size: 20 }).base32;
      const secretEnc = encrypt(secret, deps.dataEncryptionKey);
      await withTx(deps.db, async (tx) => {
        // The refusal is part of the write: a check before it would miss a setup finishing at the same time.
        const [written] = await tx
          .insert(staffMfa)
          .values({ userId, secretEnc, confirmed: false, enrolledAt: deps.clock.now() })
          .onConflictDoUpdate({
            target: staffMfa.userId,
            set: { secretEnc, lastUsedStep: null, enrolledAt: deps.clock.now() },
            setWhere: opts?.fromWeb ? sql`false` : eq(staffMfa.confirmed, false),
          })
          .returning({ userId: staffMfa.userId });
        if (!written)
          throw new DomainError('conflict', 'Authenticator already set up; ask an admin to reset it');
        if (opts?.fromWeb) await log(tx, userId, 'staff.mfa_enrolled');
      });
      return { secret, uri: totp(secret, label).toString() };
    },

    /** Verifies a code for this session; confirms enrolment on first success. Replays and brute force are refused. */
    async verify(user: SessionUser, code: string): Promise<Result<void>> {
      return withTx(deps.db, async (tx) => {
        // Locked, so codes sent at once are checked one by one. A refusal returns: a throw would undo the failure count.
        const [row] = await tx.select().from(staffMfa).where(eq(staffMfa.userId, user.id)).for('update');
        if (!row) return err(new DomainError('validation_failed', 'No authenticator set up'));
        const now = deps.clock.now().getTime();
        const delta = totp(decrypt(row.secretEnc, deps.dataEncryptionKey)).validate({
          token: code,
          timestamp: now,
          window: 1,
        });
        const step = delta === null ? null : Math.floor(now / 1000 / PERIOD) + delta;
        if (step === null || (row.lastUsedStep !== null && step <= row.lastUsedStep)) {
          const [s] = await tx
            .update(session)
            .set({ mfaFailures: sql`${session.mfaFailures} + 1` })
            .where(eq(session.id, user.sessionId))
            .returning({ failures: session.mfaFailures });
          if ((s?.failures ?? MAX_FAILURES) >= MAX_FAILURES)
            await tx.delete(session).where(eq(session.id, user.sessionId));
          return err(new DomainError('validation_failed', 'Invalid code'));
        }
        const [live] = await tx
          .update(session)
          .set({ mfaVerifiedAt: deps.clock.now(), mfaFailures: 0 })
          .where(eq(session.id, user.sessionId))
          .returning({ id: session.id });
        // Guesses queued behind the fifth failure: the session is gone, so even a right one counts for nothing.
        if (!live) return err(new DomainError('validation_failed', 'Invalid code'));
        await tx
          .update(staffMfa)
          .set({ confirmed: true, lastUsedStep: step })
          .where(eq(staffMfa.userId, user.id));
        if (!row.confirmed) await log(tx, user.id, 'staff.mfa_confirmed');
        return ok(undefined);
      });
    },

    /** Admin reset (scripts/admin): removes the authenticator and every session so the user must sign in again. */
    async reset(userId: string): Promise<void> {
      await withTx(deps.db, async (tx) => {
        await tx.delete(staffMfa).where(eq(staffMfa.userId, userId));
        await tx.delete(session).where(eq(session.userId, userId));
      });
    },
  };
}

export type Mfa = ReturnType<typeof createMfa>;
