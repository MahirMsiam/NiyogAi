'use client';

import { useEffect, useId, useRef, type ReactNode } from 'react';

/**
 * Native modal <dialog>: the browser traps focus, closes on Escape and returns focus to the opener.
 * Children mount only while open, so form state resets on every open.
 */
export function Dialog({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      className="m-auto w-[min(32rem,calc(100vw-2rem))] rounded-lg bg-surface p-6 text-foreground shadow-overlay backdrop:bg-foreground/40"
    >
      {open ? (
        <>
          <h2 id={titleId} className="text-h2 font-semibold">
            {title}
          </h2>
          {children}
        </>
      ) : null}
    </dialog>
  );
}
