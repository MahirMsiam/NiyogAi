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
});
