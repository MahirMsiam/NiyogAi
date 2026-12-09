import { Check } from 'lucide-react';

export type StepState = 'done' | 'current' | 'upcoming' | 'blocked';

/** Vertical on phones, horizontal from md. State is text too, not only colour (02 §3). */
export function Stepper({
  label,
  steps,
  stateLabels,
}: {
  label: string;
  steps: { label: string; state: StepState }[];
  stateLabels: Record<StepState, string>;
}) {
  return (
    <ol aria-label={label} className="flex flex-col gap-3 md:flex-row md:gap-6">
      {steps.map((s, i) => (
        <li
          key={s.label}
          aria-current={s.state === 'current' ? 'step' : undefined}
          className="flex items-center gap-2 md:flex-1"
        >
          <span
            aria-hidden
            className={`flex size-8 shrink-0 items-center justify-center rounded-full border text-body-sm font-medium ${
              s.state === 'done'
                ? 'border-success bg-success text-on-primary'
                : s.state === 'current'
                  ? 'border-primary bg-primary text-on-primary'
                  : s.state === 'blocked'
                    ? 'border-neutral-status bg-background text-neutral-status'
                    : 'border-border-strong bg-surface text-muted-foreground'
            }`}
          >
            {s.state === 'done' ? <Check className="size-4" /> : i + 1}
          </span>
          <span className="flex flex-col leading-tight">
            <span className={s.state === 'current' ? 'font-semibold' : undefined}>{s.label}</span>
            <span className="text-caption text-muted-foreground">{stateLabels[s.state]}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}
