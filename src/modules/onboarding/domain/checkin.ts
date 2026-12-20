export const CHECKIN_DAYS = [7, 30, 60, 90] as const;
export const CHECKIN_STATUSES = ['open', 'answered', 'missed'] as const;
export type CheckInStatus = (typeof CHECKIN_STATUSES)[number];
export const BANDS = ['low', 'medium', 'high'] as const;
export type Band = (typeof BANDS)[number];

/** Four questions, each answered 1 (strongly disagree) to 5 (strongly agree). The text lives in the message files. */
export const QUESTION_COUNT = 4;
/** The last question: "I see myself still working here in six months". */
export const STAY_QUESTION = QUESTION_COUNT - 1;
/** The version of the notice text the employee ticks; bump it when the wording changes. */
export const CHECKIN_NOTICE_VERSION = 'checkin-notice.v1';
/** An open check-in can be answered for this long after it is due. */
export const CHECKIN_WINDOW_DAYS = 7;
const DAY = 86_400_000;
export const CHECKIN_WINDOW_MS = CHECKIN_WINDOW_DAYS * DAY;

export type Thresholds = { highBelow: number; mediumBelow: number; leaveAtMost: number };
export const DEFAULT_THRESHOLDS: Thresholds = { highBelow: 2.5, mediumBelow: 3.5, leaveAtMost: 2 };

const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

/** The thresholds from a frozen job config; a version written before they existed gets the defaults. */
export function resolveThresholds(config: unknown): Thresholds {
  const c = (config ?? {}) as Record<string, unknown>;
  const t = {
    highBelow: num(c.checkInHighBelow, DEFAULT_THRESHOLDS.highBelow),
    mediumBelow: num(c.checkInMediumBelow, DEFAULT_THRESHOLDS.mediumBelow),
    leaveAtMost: num(c.checkInLeaveAtMost, DEFAULT_THRESHOLDS.leaveAtMost),
  };
  // A stored config that breaks the rule the schema enforces gets the defaults, not a band that cannot happen.
  return t.highBelow < t.mediumBelow ? t : DEFAULT_THRESHOLDS;
}

/** Day 7, 30, 60 and 90 after joining at 09:00 Asia/Dhaka (UTC+6, no DST); dates not after `now` are dropped. */
export function dueDates(joiningDate: string, now: Date): { day: number; dueAt: Date }[] {
  const start = Date.parse(`${joiningDate}T03:00:00Z`);
  return CHECKIN_DAYS.map((day) => ({ day, dueAt: new Date(start + day * DAY) })).filter(
    (d) => d.dueAt.getTime() > now.getTime(),
  );
}

/** Four integers from 1 to 5, or null. */
export function parseAnswers(input: unknown): number[] | null {
  if (!Array.isArray(input) || input.length !== QUESTION_COUNT) return null;
  return input.every((a) => Number.isInteger(a) && a >= 1 && a <= 5) ? (input as number[]) : null;
}

export const scoreOf = (answers: number[]): number => answers.reduce((a, b) => a + b, 0) / answers.length;

/** High if the mean is below `highBelow` or the stay answer is at most `leaveAtMost`; medium below `mediumBelow`. */
export function bandOf(score: number, stay: number, t: Thresholds): Band {
  if (score < t.highBelow || stay <= t.leaveAtMost) return 'high';
  return score < t.mediumBelow ? 'medium' : 'low';
}
