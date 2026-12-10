import { crc32, deflateRawSync, deflateSync } from 'node:zlib';

/** CV files generated in code, so no binary fixtures are committed. */
function assemble(objects: string[], trailer: string): Buffer {
  let out = '%PDF-1.4\n';
  const offsets = objects.map((body, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  out += offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R ${trailer}>>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(out, 'latin1');
}

/** One page per entry, one text line per string (ASCII only). An empty page is like a scan. */
export function pdf(pages: string[][], trailer = '', extra: string[] = []): Buffer {
  const kids = pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  pages.forEach((lines, i) => {
    const text = lines
      .map((l, n) => `BT /F1 10 Tf 40 ${800 - n * 14} Td (${l.replace(/[\\()]/g, '\\$&')}) Tj ET`)
      .join('\n');
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`,
      `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
    );
  });
  return assemble([...objects, ...extra], trailer);
}

/** A small file whose one page inflates to `inflated` bytes. */
export function pdfBomb(inflated: number): Buffer {
  const packed = deflateSync(Buffer.alloc(inflated, ' ')).toString('latin1');
  return assemble(
    [
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R >>',
      `<< /Length ${packed.length} /Filter /FlateDecode >>
stream
${packed}
endstream`,
    ],
    '',
  );
}

/** Password protected: the empty password does not open it. */
export function encryptedPdf(): Buffer {
  const hex = 'ab'.repeat(32);
  const id = '0123456789abcdef';
  // The encryption dictionary follows the 3 fixed objects and the page's 2.
  return pdf([['secret']], `/Encrypt 6 0 R /ID [<${id}> <${id}>] `, [
    `<< /Filter /Standard /V 1 /R 2 /O <${hex}> /U <${hex}> /P -4 >>`,
  ]);
}

function zip(files: [string, Buffer][]): Buffer {
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, data] of files) {
    const packed = deflateRawSync(data);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(8, 8);
    head.writeUInt32LE(crc32(data), 14);
    head.writeUInt32LE(packed.length, 18);
    head.writeUInt32LE(data.length, 22);
    head.writeUInt16LE(name.length, 26);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0);
    head.copy(dir, 6, 4, 30);
    dir.writeUInt32LE(offset, 42);
    local.push(head, Buffer.from(name), packed);
    central.push(dir, Buffer.from(name));
    offset += 30 + name.length + packed.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, cd, end]);
}

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const TYPES = 'http://schemas.openxmlformats.org/package/2006';
const WORD = 'application/vnd.openxmlformats-officedocument.wordprocessingml';

export function docx(lines: string[], padding?: Buffer): Buffer {
  const body = lines.map((l) => `<w:p><w:r><w:t>${xml(l)}</w:t></w:r></w:p>`).join('');
  const parts: [string, string][] = [
    [
      '[Content_Types].xml',
      `<?xml version="1.0"?><Types xmlns="${TYPES}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="${WORD}.document.main+xml"/></Types>`,
    ],
    [
      '_rels/.rels',
      `<?xml version="1.0"?><Relationships xmlns="${TYPES}/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
    ],
    [
      'word/document.xml',
      `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`,
    ],
  ];
  const files = parts.map(([name, text]): [string, Buffer] => [name, Buffer.from(text)]);
  if (padding) files.push(['word/media/pad.bin', padding]);
  return zip(files);
}

export const CV_LINES = [
  'Rahim Uddin',
  'Email: rahim@candidate.test  Phone: 01712-345678',
  'Address: House 4, Road 2, Bogura',
  'Education: B.Pharm, Test University, 2024',
  'Experience: Two years visiting doctors and explaining medicines in Bogura district.',
  'Skills: pharmacology, product presentation, spreadsheet reporting, Bangla and English.',
  'Achievement: Reached the quarterly visit target in six consecutive quarters.',
];
