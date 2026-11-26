import { CircleAlert, CircleCheck, CircleHelp, CircleMinus, Clock } from 'lucide-react';

export type StatusTone = 'advance' | 'borderline' | 'decline' | 'progress' | 'action';

const TONES = {
  advance: { cls: 'bg-success-soft text-success', Icon: CircleCheck },
  borderline: { cls: 'bg-warning-soft text-warning', Icon: CircleHelp },
  decline: { cls: 'bg-background text-neutral-status border border-border', Icon: CircleMinus },
  progress: { cls: 'bg-primary-soft text-primary', Icon: Clock },
  action: { cls: 'bg-warning-soft text-warning', Icon: CircleAlert },
} as const;

/** Meaning is carried by text + icon + colour, never colour alone (02 §2.1). */
export function StatusBadge({ tone, label }: { tone: StatusTone; label: string }) {
  const { cls, Icon } = TONES[tone];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-sm px-2 py-0.5 text-caption font-medium ${cls}`}
    >
      <Icon className="size-4" aria-hidden />
      {label}
    </span>
  );
}
