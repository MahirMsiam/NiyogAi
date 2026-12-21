/**
 * Fixed-window counter per key.
 * shortcut: per-instance memory, move to Postgres or Redis before running more than one instance.
 */
export function createRateLimiter(opts: {
  limit: number;
  windowMs: number;
  maxKeys?: number;
  now?: () => number;
}) {
  const now = opts.now ?? Date.now;
  const windows = new Map<string, { start: number; count: number }>();
  return (key: string): boolean => {
    const t = now();
    const w = windows.get(key);
    if (!w || t - w.start > opts.windowMs) {
      if (windows.size >= (opts.maxKeys ?? 10_000)) {
        // bound memory under a key flood: drop only expired windows, never live counters
        for (const [k, v] of windows) if (t - v.start > opts.windowMs) windows.delete(k);
        if (windows.size >= (opts.maxKeys ?? 10_000)) return false;
      }
      windows.set(key, { start: t, count: 1 });
      return true;
    }
    w.count += 1;
    return w.count <= opts.limit;
  };
}
