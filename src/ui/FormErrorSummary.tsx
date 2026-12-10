'use client';

import { useEffect, useRef } from 'react';

/** Focused on mount (so screen readers announce it) and links to each invalid field. */
export function FormErrorSummary({
  title,
  errors,
}: {
  title: string;
  errors: { id: string; message: string }[];
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus(), [errors]);
  if (errors.length === 0) return null;
  return (
    <div
      ref={ref}
      tabIndex={-1}
      role="alert"
      className="rounded-md border border-danger bg-danger-soft p-4 text-foreground"
    >
      <h2 className="text-h3 font-semibold">{title}</h2>
      <ul className="mt-2 list-disc space-y-1 ps-5">
        {errors.map((e) => (
          <li key={e.id + e.message}>
            <a
              href={`#${e.id}`}
              className="underline"
              onClick={(ev) => {
                const el = document.getElementById(e.id);
                if (el) {
                  ev.preventDefault();
                  el.focus();
                }
              }}
            >
              {e.message}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
