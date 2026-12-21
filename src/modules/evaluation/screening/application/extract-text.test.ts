import { describe, expect, it } from 'vitest';
import { serial } from './extract-text';

describe('serial', () => {
  it('runs tasks one at a time, in order, and keeps going after a failure', async () => {
    const log: string[] = [];
    const task =
      (name: string, ms: number, fail = false) =>
      () =>
        new Promise<string>((resolve, reject) => {
          log.push(`start ${name}`);
          setTimeout(() => {
            log.push(`end ${name}`);
            if (fail) reject(new Error(name));
            else resolve(name);
          }, ms);
        });
    const [a, b, c] = [serial(task('a', 20, true)), serial(task('b', 1)), serial(task('c', 1))];
    await expect(a).rejects.toThrow('a');
    expect(await b).toBe('b');
    expect(await c).toBe('c');
    expect(log).toEqual(['start a', 'end a', 'start b', 'end b', 'start c', 'end c']);
  });
});
