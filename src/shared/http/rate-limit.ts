/**
 * Fixed-window counter per key.
 * shortcut: per-instance memory, move to Postgres or Redis before running more than one instance.
 */
export function createRateLimiter(opts: { limit: number; windowMs: number; now?: () => number }) {
  const now = opts.now ?? Date.now;
  const windows = new Map<string, { start: number; count: number }>();
  return (key: string): boolean => {
    const t = now();
    const w = windows.get(key);
    if (!w || t - w.start > opts.windowMs) {
      if (windows.size > 10_000) windows.clear(); // bound memory under a key flood
      windows.set(key, { start: t, count: 1 });
      return true;
    }
    w.count += 1;
    return w.count <= opts.limit;
  };
}
