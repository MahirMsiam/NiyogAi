import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Container } from '@/container';
import type { SessionUser } from '@/modules/identity';
import { DomainError, err, ok } from '@/shared/kernel';
import { GET as listMine, POST as upload } from './me/documents/route';
import { GET as ownFile } from './me/documents/[id]/file/route';
import { GET as listStaff } from './staff/documents/route';
import { GET as staffFile } from './staff/documents/[id]/file/route';
import { POST as review } from './staff/documents/[id]/review/route';

const U = '00000000-0000-4000-8000-0000000000d2';
const ID = '00000000-0000-4000-8000-0000000000a8';
let session: SessionUser | null;
let reply: () => unknown;
let n = 0; // the limiter is per user id, so each test gets its own

const svc = () => vi.fn(async () => reply() as never);
const documents = { listMine: svc(), upload: svc(), fileForOwner: svc() };
const reviewSvc = { list: svc(), openFile: svc(), resolve: svc() };
const idempotent = vi.fn((_k: unknown, _u: unknown, fn: () => Promise<Response>) => fn());
(globalThis as unknown as { __niyogContainer: Partial<Container> }).__niyogContainer = {
  identity: { getSessionUser: async () => session } as unknown as Container['identity'],
  onboarding: { documents, review: reviewSvc } as unknown as Container['onboarding'],
  idempotent: idempotent as unknown as Container['idempotent'],
};
afterAll(() => {
  delete (globalThis as { __niyogContainer?: unknown }).__niyogContainer;
});
const FILE = { bytes: new Uint8Array([1, 2, 3]), mime: 'application/pdf' };
beforeEach(() => {
  session = {
    id: `${U.slice(0, -4)}${String(n++).padStart(4, '0')}`,
    role: 'employee',
  } as unknown as SessionUser;
  reply = () => ok({ done: true });
  vi.clearAllMocks();
});

const base = 'http://localhost:3000/api/v1';
const ctx = { params: Promise.resolve({ id: ID }) } as never;
const headers = { 'idempotency-key': 'k1' };
async function multipart(fields: Record<string, string>, withLength = true) {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  form.set('file', new File([new Uint8Array([37, 80, 68, 70])], 'evil/../name.pdf'));
  const packed = new Response(form);
  const body = await packed.blob();
  return new Request(`${base}/me/documents`, {
    method: 'POST',
    headers: {
      ...headers,
      'content-type': packed.headers.get('content-type')!,
      ...(withLength ? { 'content-length': String(body.size) } : {}),
    },
    body,
  });
}
const nidFields = { type: 'nid', slot: '1', nidNumber: '1987654321098' };

// [name, call, service method, is POST, replies with a file]
const routes: [string, () => Promise<Response>, { mock: unknown }, boolean, boolean][] = [
  ['list mine', () => listMine(new Request(`${base}/me/documents`), ctx), documents.listMine, false, false],
  ['upload', async () => upload(await multipart(nidFields), ctx), documents.upload, true, false],
  ['own file', () => ownFile(new Request(`${base}/x`), ctx), documents.fileForOwner, false, true],
  ['staff list', () => listStaff(new Request(`${base}/staff/documents`), ctx), reviewSvc.list, false, false],
  ['staff file', () => staffFile(new Request(`${base}/x`), ctx), reviewSvc.openFile, false, true],
  [
    'review',
    () =>
      review(
        new Request(`${base}/x`, {
          method: 'POST',
          headers: { ...headers, 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'accept', reason: 'a long enough reason' }),
        }),
        ctx,
      ),
    reviewSvc.resolve,
    true,
    false,
  ],
];

describe('document routes', () => {
  it.each(routes)('%s: no session -> 401, service untouched', async (_n, call, svcFn) => {
    session = null;
    expect((await call()).status).toBe(401);
    expect(svcFn.mock).toMatchObject({ calls: [] });
  });

  it.each(routes)('%s: calls exactly one service method', async (_n, call, svcFn, _p, isFile) => {
    if (isFile) reply = () => ok(FILE);
    expect((await call()).status).toBeLessThan(300);
    expect(svcFn.mock).toMatchObject({ calls: [expect.anything()] });
  });

  it.each([
    ['forbidden', 403],
    ['not_found', 404],
    ['conflict', 409],
    ['validation_failed', 400],
  ])('%s from the service -> %i', async (code, status) => {
    reply = () => err(new DomainError(code as 'forbidden', 'nope'));
    for (const [, call] of routes) expect((await call()).status).toBe(status);
  });

  it('every POST replays by Idempotency-Key, and no GET does', async () => {
    for (const [, call, , isPost, isFile] of routes) {
      idempotent.mockClear();
      if (isFile) reply = () => ok(FILE);
      await call();
      expect(idempotent).toHaveBeenCalledTimes(isPost ? 1 : 0);
    }
  });

  it('an upload without an Idempotency-Key is refused by the real idempotency layer', async () => {
    const { createIdempotency } = await import('@/shared/http/idempotency');
    const g = (globalThis as unknown as { __niyogContainer: Partial<Container> }).__niyogContainer;
    g.idempotent = createIdempotency({} as never, { now: () => new Date() });
    const req = await multipart(nidFields);
    req.headers.delete('idempotency-key');
    const res = await upload(req, ctx);
    g.idempotent = idempotent as unknown as Container['idempotent'];
    expect(res.status).toBe(400);
    expect(documents.upload.mock).toMatchObject({ calls: [] });
  });

  it('an upload hands the service the form fields and the file, as numbers where they are numbers', async () => {
    await upload(await multipart({ type: 'certificate', slot: '2', title: 'BSc', year: '2020' }), ctx);
    expect(documents.upload).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        type: 'certificate',
        slot: 2,
        claim: { title: 'BSc', year: 2020 },
        file: expect.objectContaining({ bytes: expect.any(Uint8Array) }),
      }),
    );
  });

  it('an upload with no Content-Length, or no file, never reaches the service', async () => {
    expect((await upload(await multipart(nidFields, false), ctx)).status).toBe(400);
    const noFile = new Request(`${base}/me/documents`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'multipart/form-data; boundary=x', 'content-length': '5' },
      body: 'x',
    });
    expect((await upload(noFile, ctx)).status).toBe(400);
    expect(documents.upload.mock).toMatchObject({ calls: [] });
  });

  it('a review with a malformed body is refused before the service', async () => {
    const bad = new Request(`${base}/x`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 5 }),
    });
    expect((await review(bad, ctx)).status).toBe(400);
    expect(reviewSvc.resolve.mock).toMatchObject({ calls: [] });
  });

  it('the document id comes from the path, never the body', async () => {
    await review(
      new Request(`${base}/x`, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'accept', reason: 'long enough reason', id: 'evil' }),
      }),
      ctx,
    );
    expect(reviewSvc.resolve).toHaveBeenCalledWith(
      expect.anything(),
      ID,
      expect.not.objectContaining({ id: 'evil' }),
    );
  });

  it('a file is sent as a private attachment and the body is the service bytes', async () => {
    reply = () => ok(FILE);
    for (const call of [routes[2]![1], routes[4]![1]]) {
      const res = await call();
      expect(res.headers.get('content-type')).toBe('application/pdf');
      expect(res.headers.get('content-disposition')).toBe('attachment; filename="document.pdf"');
      expect(res.headers.get('cache-control')).toBe('private, no-store');
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
      expect([...new Uint8Array(await res.arrayBuffer())]).toEqual([1, 2, 3]);
    }
  });

  it('the staff list passes the status filter from the query', async () => {
    await listStaff(new Request(`${base}/staff/documents?status=verified`), ctx);
    expect(reviewSvc.list).toHaveBeenCalledWith(expect.anything(), { status: 'verified' });
  });
});
