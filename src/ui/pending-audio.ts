import type { Clip } from './voice-recorder-state';

/** Recordings not yet confirmed by the server, kept in IndexedDB so a reload or phone sleep loses nothing. */

const STORE = 'pending-audio';
const TIMEOUT_MS = 5000;

/** IndexedDB can hang without ever erroring, and the candidate's screen must not wait on it forever. */
function run<T>(mode: IDBTransactionMode, op: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('indexeddb timeout')), TIMEOUT_MS);
  });
  return Promise.race([transact(mode, op), timeout]).finally(() => clearTimeout(timer));
}

async function transact<T>(
  mode: IDBTransactionMode,
  op: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('niyog-assessment', 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const request = op(tx.objectStore(STORE));
      // Resolve on commit, not on request success: only then is the write durable.
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

const key = (applicationId: string, questionId: string) => `${applicationId}:${questionId}`;

export const pendingAudio = {
  put: (applicationId: string, questionId: string, clip: Clip) =>
    run('readwrite', (s) => s.put(clip, key(applicationId, questionId))),
  get: (applicationId: string, questionId: string) =>
    run<Clip | undefined>('readonly', (s) => s.get(key(applicationId, questionId))),
  delete: (applicationId: string, questionId: string) =>
    run('readwrite', (s) => s.delete(key(applicationId, questionId))),
  /** Drops every clip whose key starts with the prefix (practice clips are never kept past their session). */
  deletePrefix: (prefix: string) =>
    run('readwrite', (s) => s.delete(IDBKeyRange.bound(prefix, prefix + '\uffff'))),
};
