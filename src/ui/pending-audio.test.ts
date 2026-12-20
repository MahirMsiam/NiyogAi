import { afterEach, describe, expect, it, vi } from 'vitest';
import { pendingAudio } from './pending-audio';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('pendingAudio', () => {
  it('gives up when IndexedDB never answers', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('indexedDB', { open: () => ({}) }); // a request that fires no event
    const clip = { blob: new Blob(['audio']), idempotencyKey: 'k1' };
    const settled = Promise.allSettled([
      pendingAudio.put('a', 'q', clip),
      pendingAudio.get('a', 'q'),
      pendingAudio.delete('a', 'q'),
    ]);
    await vi.advanceTimersByTimeAsync(5000);
    expect((await settled).map((r) => r.status)).toEqual(['rejected', 'rejected', 'rejected']);
  });

  it('deletes every key that starts with the prefix and no other', async () => {
    const ranges: { lower: string; upper: string }[] = [];
    const tx = {
      objectStore: () => ({
        delete: (range: { lower: string; upper: string }) => {
          ranges.push(range);
          setTimeout(() => (tx as { oncomplete?: () => void }).oncomplete?.(), 0);
          return {};
        },
      }),
    };
    vi.stubGlobal('IDBKeyRange', { bound: (lower: string, upper: string) => ({ lower, upper }) });
    vi.stubGlobal('indexedDB', {
      open: () => {
        const open: { result: unknown; onsuccess?: () => void } = {
          result: { transaction: () => tx, close: () => {} },
        };
        setTimeout(() => open.onsuccess?.(), 0);
        return open;
      },
    });
    await pendingAudio.deletePrefix('practice-');
    const [range] = ranges;
    expect(range).toEqual({ lower: 'practice-', upper: 'practice-\uffff' });
    // Keys of the live interview ("<application>:<question>") fall outside the range.
    expect('practice-s1-0:q1' >= range!.lower && 'practice-s1-0:q1' <= range!.upper).toBe(true);
    expect('0a1b:q1' >= range!.lower && '0a1b:q1' <= range!.upper).toBe(false);
  });
});
