// Runs in its own thread with a memory cap, loaded by path: only package and node: imports work here.
import { inflateRawSync } from 'node:zlib';
import { parentPort, workerData } from 'node:worker_threads';
import mammoth from 'mammoth';
import { getDocumentProxy } from 'unpdf';

const MAX_PAGES = 30;
const MAX_UNZIPPED = 20 * 1024 * 1024;
// Far more than screening sends on; the rest would only cost redaction time.
const MAX_TEXT = 100_000;

/**
 * Inflates every entry against a shared budget, because the sizes a ZIP declares can be forged.
 * Throws on a damaged archive; returns false when the content is over the budget.
 */
function unzipsWithinLimit(zip: Buffer): boolean {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0) throw new Error('not a zip');
  let at = zip.readUInt32LE(end + 16);
  let left = MAX_UNZIPPED;
  for (let i = zip.readUInt16LE(end + 10); i > 0; i--) {
    const method = zip.readUInt16LE(at + 10);
    const packed = zip.readUInt32LE(at + 20);
    const local = zip.readUInt32LE(at + 42);
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const data = zip.subarray(start, start + packed);
    try {
      left -= method === 0 ? data.length : inflateRawSync(data, { maxOutputLength: left + 1 }).length;
    } catch (e) {
      if ((e as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE') return false;
      throw e;
    }
    if (left < 0) return false;
    at += 46 + zip.readUInt16LE(at + 28) + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  return true;
}

async function pdfText(bytes: Uint8Array): Promise<string> {
  const pdf = await getDocumentProxy(bytes, { verbosity: 0 });
  const pages: string[] = [];
  for (let n = 1; n <= Math.min(pdf.numPages, MAX_PAGES); n++) {
    const { items } = await (await pdf.getPage(n)).getTextContent();
    // Line breaks matter: redaction removes whole "Address:" lines.
    pages.push(items.map((i) => ('str' in i ? i.str + (i.hasEOL ? '\n' : '') : '')).join(''));
  }
  return pages.join('\n');
}

async function run() {
  const { bytes, mime } = workerData as { bytes: Uint8Array; mime: string };
  if (mime === 'application/pdf') return { text: await pdfText(bytes) };
  const buffer = Buffer.from(bytes);
  if (!unzipsWithinLimit(buffer)) return { reason: 'too_large' };
  return { text: (await mammoth.extractRawText({ buffer })).value };
}

run().then(
  (result) => parentPort!.postMessage({ ...result, text: result.text?.slice(0, MAX_TEXT) }),
  (e: unknown) => {
    const encrypted = (e as { name?: string }).name === 'PasswordException';
    parentPort!.postMessage({ reason: encrypted ? 'encrypted' : 'corrupt' });
  },
);
