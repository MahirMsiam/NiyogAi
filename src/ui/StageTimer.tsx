'use client';

import { useEffect, useRef, useState } from 'react';

export type TimerLevel = 'normal' | 'warning' | 'critical' | 'expired';

export const WARNING_MS = 5 * 60_000;
export const CRITICAL_MS = 60_000;

export const timerLevel = (remainingMs: number): TimerLevel =>
  remainingMs <= 0
    ? 'expired'
    : remainingMs < CRITICAL_MS
      ? 'critical'
      : remainingMs < WARNING_MS
        ? 'warning'
        : 'normal';

/** m:ss, or h:mm:ss from an hour up; rounds up so 0:00 only shows at expiry. */
export function formatRemaining(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const s = String(total % 60).padStart(2, '0');
  const m = Math.floor(total / 60);
  return m >= 60 ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/**
 * Polite announcement text only when a threshold is first crossed (5 min, 1 min), else ''.
 * `prev` is null on the first tick, so a page loaded mid-warning stays quiet.
 */
export function announcementFor(prev: TimerLevel | null, next: TimerLevel): 'warning' | 'critical' | '' {
  if (prev === null || prev === next) return '';
  return next === 'warning' || next === 'critical' ? next : '';
}

/** Server time is the authority: `serverOffsetMs` = server now minus client now, measured when the page loaded. */
export function StageTimer({
  deadlineAt,
  serverOffsetMs,
  labels,
  onExpire,
}: {
  deadlineAt: string | number;
  serverOffsetMs: number;
  labels: {
    /** Visible caption, e.g. "Time left". */
    timeLeft: string;
    /** Text states so meaning is never colour-only. */
    warning: string;
    critical: string;
    expired: string;
    /** Spoken once when 5 min / 1 min remain. */
    announceWarning: string;
    announceCritical: string;
  };
  onExpire: () => void;
}) {
  const [remaining, setRemaining] = useState<number | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const level = useRef<TimerLevel | null>(null);
  const expired = useRef(false);
  const expire = useRef(onExpire);

  useEffect(() => {
    expire.current = onExpire;
  });

  useEffect(() => {
    const deadline = new Date(deadlineAt).getTime();
    const tick = () => {
      const left = deadline - (Date.now() + serverOffsetMs);
      const next = timerLevel(left);
      const say = announcementFor(level.current, next);
      level.current = next;
      setRemaining(Math.max(0, left));
      if (say) setAnnouncement(say === 'warning' ? labels.announceWarning : labels.announceCritical);
      if (next === 'expired' && !expired.current) {
        expired.current = true;
        expire.current();
      }
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [deadlineAt, serverOffsetMs, labels.announceWarning, labels.announceCritical]);

  const state = remaining === null ? 'normal' : timerLevel(remaining);
  const tone = {
    normal: 'text-foreground',
    warning: 'text-warning',
    critical: 'text-danger',
    expired: 'text-danger',
  }[state];
  const stateText = state === 'normal' ? '' : labels[state];
  return (
    <div className="flex items-center gap-2" data-level={state}>
      <span className="text-body-sm text-muted-foreground">{labels.timeLeft}</span>
      {/* The ticking value is not a live region: only thresholds are announced. */}
      <span className={`font-mono text-h3 font-semibold tabular-nums ${tone}`}>
        {remaining === null ? '–:––' : formatRemaining(remaining)}
      </span>
      {stateText ? <span className={`text-body-sm font-medium ${tone}`}>{stateText}</span> : null}
      <span role="status" aria-live="polite" className="sr-only">
        {announcement}
      </span>
    </div>
  );
}
