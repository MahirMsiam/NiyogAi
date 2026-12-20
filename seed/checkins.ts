import { eq } from 'drizzle-orm';
import type { SessionUser } from '@/modules/identity';
import type { Onboarding } from '@/modules/onboarding';
import { employees } from '@/modules/onboarding/infrastructure/schema';
import type { Db } from '@/shared/db/client';

const DAY = 86_400_000;

/**
 * The hired employee gets a check-in in each state: days 7 and 30 open (the e2e answers them), day 60 answered
 * with a middling result, day 90 missed. The service answers it and the open and close jobs run inline, because
 * a seed has no worker. The due dates are in the past relative to `now` although the joining date is ahead: synthetic.
 */
export async function seedCheckIns(
  db: Db,
  onboarding: Onboarding,
  employee: SessionUser,
  now: Date,
): Promise<void> {
  const [emp] = await db
    .select({ id: employees.id })
    .from(employees)
    .where(eq(employees.userId, employee.id));
  if (!emp) throw new Error('Seeding check-ins failed: no employee');
  const ago = (days: number) => new Date(now.getTime() - days * DAY);
  await onboarding.checkIns.openNow(emp.id, 7, ago(1));
  await onboarding.checkIns.openNow(emp.id, 30, ago(1));
  await onboarding.checkIns.openNow(emp.id, 60, ago(3));
  await onboarding.checkIns.openNow(emp.id, 90, ago(10));
  const mine = await onboarding.checkIns.listMine(employee);
  if (!mine.ok) throw new Error(`Seeding check-ins failed: ${mine.error.message}`);
  const byDay = (day: number) => mine.value.find((c) => c.day === day)!;
  const answered = await onboarding.checkIns.answer(employee, byDay(60).id, {
    answers: [3, 3, 4, 3],
    understood: true,
  });
  if (!answered.ok) throw new Error(`Seeding a check-in answer failed: ${answered.error.message}`);
  await onboarding.checkIns.closeNow(byDay(90).id);
}
