import { describe, expect, it } from 'vitest';
import { CV_LINES, docx, encryptedPdf, pdf, pdfBomb } from '../../../../../tests/helpers/cv-fixtures';
import { extractText } from './extract-text';

const PDF_MIME = 'application/pdf';
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const run = (bytes: Buffer, mime = PDF_MIME) => extractText({ bytes, mime });

describe('INT-SCR-PARSE', () => {
  it('text PDF is ok and keeps its lines', async () => {
    const r = await run(pdf([CV_LINES]));
    expect(r.ok).toBe(true);
    expect(r.text.trim().split('\n').length).toBeGreaterThanOrEqual(CV_LINES.length);
    expect(r.text).toContain('pharmacology');
  });
  it('DOCX is ok, including Bangla', async () => {
    const r = await run(docx([...CV_LINES, 'অভিজ্ঞতা: ওষুধ বিপণন']), DOCX_MIME);
    expect(r.ok).toBe(true);
    expect(r.text).toContain('অভিজ্ঞতা');
  });
  it('scanned image PDF gives no_text', async () => {
    expect(await run(pdf([[]]))).toMatchObject({ ok: false, reason: 'no_text' });
  });
  it('encrypted PDF gives encrypted without throwing', async () => {
    expect(await run(encryptedPdf())).toMatchObject({ ok: false, reason: 'encrypted' });
  });
  it('damaged files give corrupt', async () => {
    expect(await run(Buffer.from('%PDF-1.4 rubbish'))).toMatchObject({ reason: 'corrupt' });
    expect(await run(Buffer.from('PK rubbish'), DOCX_MIME)).toMatchObject({ reason: 'corrupt' });
  });
  it('300-page PDF returns within 15 s and reads only 30 pages', async () => {
    const pages = Array.from({ length: 300 }, (_, i) => [`page-${i + 1} ${CV_LINES[4]}`]);
    const started = Date.now();
    const r = await run(pdf(pages));
    expect(Date.now() - started).toBeLessThan(15_000);
    expect(r.text).toContain('page-30 ');
    expect(r.text).not.toContain('page-31 ');
  });
  it('zip-bomb DOCX gives too_large', async () => {
    const bomb = docx(CV_LINES, Buffer.alloc(25 * 1024 * 1024));
    expect(bomb.length).toBeLessThan(100_000);
    expect(await run(bomb, DOCX_MIME)).toMatchObject({ ok: false, reason: 'too_large' });
  });
  it('stops a PDF that inflates far beyond its size', async () => {
    const bomb = pdfBomb(1024 * 1024 * 1024);
    expect(bomb.length).toBeLessThan(5 * 1024 * 1024);
    const before = process.memoryUsage().rss;
    let peak = before;
    const watch = setInterval(() => (peak = Math.max(peak, process.memoryUsage().rss)), 20);
    const r = await run(bomb);
    clearInterval(watch);
    expect(r).toMatchObject({ ok: false, reason: 'too_large' });
    expect((peak - before) / 1024 / 1024).toBeLessThan(900);
  });
  it('keeps no more text than screening could ever use', async () => {
    const r = await run(docx(['word '.repeat(200_000)]), DOCX_MIME);
    expect(r.text.length).toBe(100_000);
  });
  it('terminates a worker that takes too long', async () => {
    expect(await extractText({ bytes: pdf([CV_LINES]), mime: PDF_MIME }, 1)).toMatchObject({
      ok: false,
      reason: 'timeout',
    });
  });
});
