import path from 'node:path';
import { Worker } from 'node:worker_threads';

export type ExtractReason = 'no_text' | 'timeout' | 'too_large' | 'encrypted' | 'corrupt';
export type Extracted = { text: string; ok: boolean; reason?: ExtractReason };

const TIMEOUT_MS = 15_000;
const MIN_CHARS = 200;
/**
 * The worker's heap cap does not count the buffers a PDF decompresses into, so the process is
 * watched too. shortcut: it measures the whole process and polls, so it is not a hard cap; run
 * extraction in a child process with an OS memory limit before accepting real uploads.
 */
const MAX_RSS_GROWTH = 512 * 1024 * 1024;
const WATCH_MS = 20;

const failed = (reason: ExtractReason): Extracted => ({ text: '', ok: false, reason });

let tail: Promise<unknown> = Promise.resolve();
/**
 * One at a time per process: the RSS watcher below measures the whole process, so two parallel
 * extractions would charge each other's memory and reject a normal CV as too_large.
 * shortcut: serial per process; a child process with an OS memory limit removes the need.
 */
export function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = tail.then(fn, fn);
  tail = run.catch(() => undefined);
  return run;
}

/** Parses a hostile file safely: its own thread, a memory cap and a hard time limit. */
export const extractText = (file: { bytes: Uint8Array; mime: string }, timeoutMs = TIMEOUT_MS) =>
  serial(() => extractOne(file, timeoutMs));

function extractOne(file: { bytes: Uint8Array; mime: string }, timeoutMs = TIMEOUT_MS): Promise<Extracted> {
  // Loaded by path, like prompts/: Node strips the types itself, and a bundler leaves it alone.
  const script = path.resolve('src/modules/evaluation/screening/application/extract-worker.ts');
  const worker = new Worker(/* turbopackIgnore: true */ script, {
    workerData: { bytes: new Uint8Array(file.bytes), mime: file.mime },
    resourceLimits: { maxOldGenerationSizeMb: 256 },
  });
  return new Promise((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer);
      clearInterval(watch);
    };
    const done = (result: Extracted) => {
      stop();
      // Free the queue slot only once the worker is gone, so the next CV's RSS baseline is clean.
      void worker.terminate().finally(() => resolve(result));
    };
    const timer = setTimeout(() => done(failed('timeout')), timeoutMs);
    const ceiling = process.memoryUsage.rss() + MAX_RSS_GROWTH;
    const watch = setInterval(() => {
      if (process.memoryUsage.rss() > ceiling) done(failed('too_large'));
    }, WATCH_MS);
    worker.on('message', (m: { text?: string; reason?: ExtractReason }) => {
      if (m.reason) return done(failed(m.reason));
      const text = m.text ?? '';
      done(
        text.replace(/\s/g, '').length >= MIN_CHARS
          ? { text, ok: true }
          : { text, ok: false, reason: 'no_text' },
      );
    });
    worker.on('error', (e: Error & { code?: string }) => {
      if (e.code === 'ERR_WORKER_OUT_OF_MEMORY') return done(failed('too_large'));
      // The worker itself could not run: that is our fault, not the file's, so let the job retry.
      stop();
      reject(e);
    });
  });
}
