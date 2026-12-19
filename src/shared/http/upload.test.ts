import { describe, expect, it } from 'vitest';
import { readUpload } from './upload';

const send = (headers: Record<string, string>) => {
  const form = new FormData();
  form.append('file', new Blob(['abc']), 'a.txt');
  return readUpload(new Request('http://x/', { method: 'PUT', body: form, headers }), 'file', 10);
};

describe('readUpload', () => {
  it('refuses a body with no Content-Length (chunked)', async () => {
    expect((await send({})).ok).toBe(false);
  });
  it('refuses a declared length over the limit', async () => {
    expect((await send({ 'content-length': '999999' })).ok).toBe(false);
  });
  it('accepts a declared length within the limit', async () => {
    expect((await send({ 'content-length': '200' })).ok).toBe(true);
  });
});
