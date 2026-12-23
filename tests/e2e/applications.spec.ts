import { expect, test, type APIRequestContext } from '@playwright/test';
import { FORM, PDF } from '../helpers/cv';
import { insertPublishedJob } from './helpers/fixtures';
import { latestEmail, otpFrom } from './helpers/mailpit';

async function signIn(request: APIRequestContext, origin: string, who: string) {
  const email = `${who}-${Date.now()}@candidate.test`;
  const since = new Date(Date.now() - 1000);
  const headers = { origin };
  await request.post('/api/auth/email-otp/send-verification-otp', {
    headers,
    data: { email, type: 'sign-in' },
  });
  const otp = otpFrom((await latestEmail(email, since)).text);
  const res = await request.post('/api/auth/sign-in/email-otp', { headers, data: { email, otp } });
  expect(res.status()).toBe(200);
}

test('apply over HTTP: auth, upload limits, idempotency and ownership', async ({
  request,
  playwright,
  baseURL,
}, info) => {
  const slug = `e2e-apply-${info.project.name}`; // projects run in parallel
  await insertPublishedJob(slug, 'E2E Apply', 'ই২ই আবেদন');
  const origin = baseURL!;
  const send = (ctx: APIRequestContext, key: string, bytes: Buffer = PDF) =>
    ctx.post('/api/v1/applications', {
      headers: { origin, 'idempotency-key': key },
      multipart: {
        jobSlug: slug,
        form: JSON.stringify(FORM),
        cv: { name: 'cv.pdf', mimeType: 'application/pdf', buffer: bytes },
      },
    });

  expect((await send(request, 'anon')).status()).toBe(401);
  await signIn(request, origin, `a-${info.project.name}`);

  // A full 5 MB CV must survive the proxy's body buffering; one byte more must not.
  const full = Buffer.concat([PDF, Buffer.alloc(5_242_880 - PDF.length)]);
  expect((await send(request, 'big', Buffer.concat([full, Buffer.alloc(1)]))).status()).toBe(400);
  const created = await send(request, 'k1', full);
  expect(created.status()).toBe(201);
  const { applicationId } = await created.json();
  const replay = await send(request, 'k1');
  expect([replay.status(), (await replay.json()).applicationId]).toEqual([201, applicationId]);
  const again = await send(request, 'k2');
  expect([again.status(), (await again.json()).applicationId]).toEqual([200, applicationId]);

  const mine = await request.get(`/api/v1/applications/${applicationId}`);
  // Screening runs in the background and this CV has no text, so it may already have moved on.
  expect(['submitted', 'screening', 'needs_text_cv']).toContain((await mine.json()).status);
  expect((await (await request.get('/api/v1/applications')).json()).data).toHaveLength(1);
  expect((await request.get('/api/v1/applications/abc')).status()).toBe(404);

  const other = await playwright.request.newContext({ baseURL });
  await signIn(other, origin, `b-${info.project.name}`);
  expect((await other.get(`/api/v1/applications/${applicationId}`)).status()).toBe(404);
  const put = await other.put(`/api/v1/applications/${applicationId}/cv`, {
    headers: { origin },
    multipart: { cv: { name: 'cv.pdf', mimeType: 'application/pdf', buffer: PDF } },
  });
  expect(put.status()).toBe(404);
  // P2-09: the first user's key does not give another user the stored answer.
  const theirs = await send(other, 'k1');
  expect(theirs.status()).toBe(201);
  expect((await theirs.json()).applicationId).not.toBe(applicationId);
  await other.dispose();
});
