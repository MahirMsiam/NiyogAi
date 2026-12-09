import { EyeOff } from 'lucide-react';
import type { ReactNode } from 'react';

/** Blind variant: shows the candidate code instead of an identity (02 §3). Only redacted text goes in. */
export function ReviewPanel({
  title,
  blindNote,
  cvHeading,
  cv,
  children,
}: {
  title: string;
  blindNote: string;
  cvHeading: string;
  cv: string;
  children?: ReactNode;
}) {
  return (
    <section className="rounded-md border border-border bg-surface p-5">
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="text-h1 font-bold">{title}</h1>
        <span className="inline-flex items-center gap-1.5 rounded-sm bg-primary-soft px-2 py-0.5 text-caption font-medium text-primary">
          <EyeOff className="size-4" aria-hidden />
          {blindNote}
        </span>
      </header>
      {children}
      <h2 className="mt-6 text-h3 font-semibold">{cvHeading}</h2>
      <div
        role="region"
        aria-label={cvHeading}
        tabIndex={0}
        className="mt-2 max-h-[28rem] overflow-auto rounded-sm border border-border bg-background p-3"
      >
        <p className="whitespace-pre-wrap">{cv}</p>
      </div>
    </section>
  );
}
