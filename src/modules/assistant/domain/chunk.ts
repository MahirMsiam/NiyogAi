import { MAX_BODY_CHARS } from './knowledge';

export const MAX_CHUNK_CHARS = 800;

/** Cuts after the last sentence end (Latin full stop or Bangla danda) inside the limit, else at the limit. */
function splitLong(text: string): string[] {
  const out: string[] = [];
  let rest = text;
  while (rest.length > MAX_CHUNK_CHARS) {
    const head = rest.slice(0, MAX_CHUNK_CHARS);
    const end = Math.max(head.lastIndexOf('.'), head.lastIndexOf('।'));
    const cut = end > 0 ? end + 1 : MAX_CHUNK_CHARS;
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  out.push(rest);
  return out;
}

/** Splits on blank lines into chunks of at most 800 characters; empty chunks are dropped. A body over 20,000 characters is refused (null). */
export function chunkBody(body: string): string[] | null {
  if (body.length > MAX_BODY_CHARS) return null;
  return body
    .split(/\r?\n\s*\r?\n/)
    .flatMap((p) => splitLong(p.trim()))
    .map((c) => c.trim())
    .filter(Boolean);
}
