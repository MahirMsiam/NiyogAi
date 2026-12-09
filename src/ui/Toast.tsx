'use client';

import { CircleAlert, CircleCheck, Info, X } from 'lucide-react';

const KINDS = {
  info: { Icon: Info, cls: 'bg-primary-soft' },
  success: { Icon: CircleCheck, cls: 'bg-success-soft' },
  error: { Icon: CircleAlert, cls: 'bg-danger-soft' },
} as const;

/** Announced politely, errors assertively; stays until dismissed (02 §3). */
export function Toast({
  kind,
  message,
  dismissLabel,
  onDismiss,
}: {
  kind: keyof typeof KINDS;
  message: string;
  dismissLabel: string;
  onDismiss: () => void;
}) {
  const { Icon, cls } = KINDS[kind];
  return (
    <div
      role={kind === 'error' ? 'alert' : 'status'}
      className={`fixed inset-x-4 bottom-4 z-40 mx-auto flex max-w-md items-start gap-3 rounded-md border border-border p-4 text-foreground shadow-overlay ${cls}`}
    >
      <Icon className="mt-0.5 size-5 shrink-0" aria-hidden />
      <p className="flex-1">{message}</p>
      <button
        type="button"
        onClick={onDismiss}
        aria-label={dismissLabel}
        className="flex size-9 items-center justify-center rounded-sm hover:bg-surface"
      >
        <X className="size-4" aria-hidden />
      </button>
    </div>
  );
}
