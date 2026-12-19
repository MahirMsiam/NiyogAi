import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAutosave } from './assessment-signals';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('createAutosave', () => {
  it('saves every 10 s only while dirty', async () => {
    let dirty = false;
    const save = vi.fn(() => {
      dirty = false;
    });
    const a = createAutosave({ save, isDirty: () => dirty });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(save).not.toHaveBeenCalled();
    dirty = true;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(save).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(save).toHaveBeenCalledTimes(1);
    a.stop();
  });
  it('flush saves at once, does not overlap, and retries after a failure', async () => {
    let release!: () => void;
    const save = vi
      .fn<() => Promise<void>>()
      .mockImplementationOnce(() => new Promise<void>((r) => (release = r)))
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(undefined);
    const a = createAutosave({ save, isDirty: () => true });
    const first = a.flush();
    await a.flush(); // no overlap: queued until the save in flight ends
    expect(save).toHaveBeenCalledTimes(1);
    release();
    await first;
    await vi.advanceTimersByTimeAsync(0); // the queued save runs, rejects, and is swallowed
    expect(save).toHaveBeenCalledTimes(2);
    await a.flush();
    expect(save).toHaveBeenCalledTimes(3);
    a.stop();
  });
  it('a flush asked during a save is sent right after it, not on the next tick', async () => {
    let dirty = true;
    let release!: () => void;
    const save = vi
      .fn<() => Promise<void>>()
      .mockImplementationOnce(() => new Promise<void>((r) => (release = r)))
      .mockImplementation(async () => {
        dirty = false;
      });
    const a = createAutosave({ save, isDirty: () => dirty });
    const first = a.flush();
    await a.flush();
    release();
    await first;
    await vi.advanceTimersByTimeAsync(0);
    expect(save).toHaveBeenCalledTimes(2);
    a.stop();
  });
  it('stops ticking after stop()', async () => {
    const save = vi.fn();
    createAutosave({ save, isDirty: () => true }).stop();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(save).not.toHaveBeenCalled();
  });
});
