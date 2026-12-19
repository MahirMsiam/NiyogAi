'use client';

import { useEffect, useRef } from 'react';

export const AUTOSAVE_MS = 10_000;

export type Signals = { pastes: number; hidden: number };

/** Framework-free core so it is unit-testable without a DOM. */
export function createAutosave(opts: {
  save: () => Promise<void> | void;
  isDirty: () => boolean;
  intervalMs?: number;
}) {
  let saving = false;
  let again = false;
  const run = async (): Promise<void> => {
    if (saving) {
      again = true; // asked while a save is out: send what changed meanwhile as soon as it ends
      return;
    }
    if (!opts.isDirty()) return; // nothing to send when unchanged
    saving = true;
    try {
      await opts.save();
    } catch {
      // stays dirty, so the next tick or blur retries
    } finally {
      saving = false;
      if (again) {
        again = false;
        void run();
      }
    }
  };
  const id = setInterval(() => void run(), opts.intervalMs ?? AUTOSAVE_MS);
  return { flush: run, stop: () => clearInterval(id) };
}

/**
 * Autosaves every 10 s while dirty, and returns `flush` (call on blur) plus recorders for the
 * paste / tab-hidden counters. `save` receives the counters so they travel with the answer.
 */
export function useAssessmentSignals(opts: {
  save: (signals: Signals) => Promise<void> | void;
  isDirty: () => boolean;
}) {
  const signals = useRef<Signals>({ pastes: 0, hidden: 0 });
  const latest = useRef(opts);
  useEffect(() => {
    latest.current = opts;
  });
  // What the server last received, so a tab switch or paste with no edits still gets saved.
  const sent = useRef<Signals>({ pastes: 0, hidden: 0 });
  const autosave = useRef<ReturnType<typeof createAutosave> | null>(null);

  useEffect(() => {
    const a = createAutosave({
      save: async () => {
        const now = { ...signals.current };
        await latest.current.save(now);
        sent.current = now;
      },
      isDirty: () =>
        latest.current.isDirty() ||
        signals.current.pastes !== sent.current.pastes ||
        signals.current.hidden !== sent.current.hidden,
    });
    autosave.current = a;
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        signals.current.hidden++;
        void a.flush(); // tab hidden: persist now, the page may be frozen or closed
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      a.stop();
    };
  }, []);

  return {
    flush: () => autosave.current?.flush(),
    recordPaste: () => {
      signals.current.pastes++;
    },
  };
}
