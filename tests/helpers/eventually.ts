/** Polls an assertion until it passes or the timeout elapses (for async workers). */
export async function eventually(
  assertion: () => Promise<void> | void,
  timeoutMs = 15_000,
  stepMs = 100,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let last: unknown;
  while (Date.now() < deadline) {
    try {
      await assertion();
      return;
    } catch (e) {
      last = e;
      await new Promise((r) => setTimeout(r, stepMs));
    }
  }
  throw last;
}

export const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
