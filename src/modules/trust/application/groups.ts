import { asc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { requireRole, requireStaff, type SessionUser } from '@/modules/identity';
import type { AuditWriter } from '@/shared/audit';
import { withTx, type Db, type Tx } from '@/shared/db/client';
import { DomainError, err, ok, type Result } from '@/shared/kernel';
import { DIMENSIONS } from '../domain/fairness';
import { districtDivisions, universityTypes, unmappedUniversities } from '../infrastructure/schema';

export const groupInput = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('district'),
    // Postgres refuses a NUL.
    district: z
      .string()
      .max(50)
      .regex(/^\P{Cc}*$/u),
    division: z.enum(DIMENSIONS.division),
  }),
  z.strictObject({
    kind: z.literal('university'),
    name: z.string().trim().min(1).max(150),
    type: z.enum(DIMENSIONS.university_type),
  }),
]);
export type GroupInput = z.infer<typeof groupInput>;

export type GroupMappings = {
  districts: { district: string; division: string }[];
  universities: { id: string; name: string; type: string }[];
  unmapped: string[];
};

const MAX_UNMAPPED = 100;

const invalidName = () => err(new DomainError('validation_failed', 'Give the name of a university'));

/** The two mapping tables behind the fairness groups. HR admin only; rows are never deleted or renamed. */
export function createGroups(deps: { db: Db; audit: AuditWriter }) {
  const adminOnly = (user: SessionUser) => {
    const staff = requireStaff(user);
    return staff.ok ? requireRole(staff.value, ['hr_admin']) : staff;
  };

  async function list(user: SessionUser): Promise<Result<GroupMappings>> {
    const allowed = adminOnly(user);
    if (!allowed.ok) return allowed;
    const [districts, universities, unmapped] = await Promise.all([
      deps.db.select().from(districtDivisions).orderBy(asc(districtDivisions.district)),
      deps.db
        .select({ id: universityTypes.id, name: universityTypes.name, type: universityTypes.type })
        .from(universityTypes)
        .orderBy(asc(universityTypes.name)),
      deps.db
        .select({ name: unmappedUniversities.name })
        .from(unmappedUniversities)
        .orderBy(asc(unmappedUniversities.name))
        .limit(MAX_UNMAPPED),
    ]);
    return ok({ districts, universities, unmapped: unmapped.map((u) => u.name) });
  }

  /** Audits a real change only, by row id or district name: the typed university name stays out. Call last. */
  async function changed(
    tx: Tx,
    user: SessionUser,
    entityType: 'district_division' | 'university_type',
    entityId: string,
    from: string | null,
    to: string,
  ): Promise<void> {
    await deps.audit.append(tx, {
      actor: { type: 'human', id: user.id },
      action: 'fairness.mapping_changed',
      entityType,
      entityId,
      data: { from, to },
    });
  }

  async function setDistrict(user: SessionUser, district: string, division: string): Promise<Result<void>> {
    return withTx(deps.db, async (tx) => {
      const [row] = await tx
        .select({ division: districtDivisions.division })
        .from(districtDivisions)
        .where(eq(districtDivisions.district, district))
        .for('update');
      if (!row) return err(new DomainError('not_found', 'District not found'));
      if (row.division === division) return ok(undefined);
      await tx.update(districtDivisions).set({ division }).where(eq(districtDivisions.district, district));
      await changed(tx, user, 'district_division', district, row.division, division);
      return ok(undefined);
    });
  }

  async function setUniversity(user: SessionUser, name: string, type: string): Promise<Result<void>> {
    // The SQL key folds only the punctuation it lists, and Postgres refuses a NUL.
    if (!/[\p{L}\p{N}]/u.test(name) || /\p{Cc}/u.test(name)) return invalidName();
    return withTx(deps.db, async (tx) => {
      const { rows } = await tx.execute<{ key: string }>(sql`SELECT trust.university_key(${name}) AS key`);
      const key = rows[0]!.key;
      if (key === '') return invalidName();
      // Waits for a concurrent insert of the same key, which FOR UPDATE on a missing row would not.
      const [added] = await tx
        .insert(universityTypes)
        .values({ name, type })
        .onConflictDoNothing({ target: universityTypes.nameKey })
        .returning({ id: universityTypes.id });
      if (added) {
        await changed(tx, user, 'university_type', added.id, null, type);
        return ok(undefined);
      }
      const [row] = await tx
        .select({ id: universityTypes.id, type: universityTypes.type })
        .from(universityTypes)
        .where(eq(universityTypes.nameKey, key))
        .for('update');
      if (row!.type === type) return ok(undefined);
      await tx.update(universityTypes).set({ type }).where(eq(universityTypes.id, row!.id));
      await changed(tx, user, 'university_type', row!.id, row!.type, type);
      return ok(undefined);
    });
  }

  async function set(user: SessionUser, input: GroupInput): Promise<Result<void>> {
    const allowed = adminOnly(user);
    if (!allowed.ok) return allowed;
    const parsed = groupInput.safeParse(input);
    if (!parsed.success) return err(new DomainError('validation_failed', 'Invalid request'));
    const v = parsed.data;
    return v.kind === 'district'
      ? setDistrict(user, v.district, v.division)
      : setUniversity(user, v.name, v.type);
  }

  return { list, set };
}

export type Groups = ReturnType<typeof createGroups>;
