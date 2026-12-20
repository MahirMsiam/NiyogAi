/** A real 1x1 PNG, and a PDF that is only a header and a comment: enough for the file signature check. */
export const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);
export const pdf = (text = 'a scanned certificate'): Buffer =>
  Buffer.from(`%PDF-1.4\n% ${text} ${'.'.repeat(80)}\n%%EOF\n`);
/** A valid PDF signature padded to `size` bytes. */
export const pdfOfSize = (size: number): Buffer =>
  Buffer.concat([pdf(), Buffer.alloc(size - pdf().length, 32)]);
