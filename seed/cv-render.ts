import { Document, Packer, Paragraph, TextRun } from 'docx';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import type { Synthetic } from './candidates';

export const PDF_MIME = 'application/pdf';
export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

const EXPERIENCE: Record<string, string> = {
  'shapla-medical-information-officer':
    'visited doctors and pharmacists to explain medicines, and filed weekly visit reports',
  'shapla-field-counsellor':
    'counselled patients and families in the field and kept case notes in Bangla and English',
  'shapla-production-officer': 'supervised a tablet production shift following GMP and kept batch records',
};

/** The CV as lines of text. Bangla candidates write their labels in Bangla, in a DOCX. */
export function cvLines(c: Synthetic): string[] {
  const bn = c.locale === 'bn';
  const years = `${c.experienceYears} year${c.experienceYears === 1 ? '' : 's'}`;
  return [
    c.fullName,
    `${bn ? 'ইমেইল' : 'Email'}: ${c.email}  ${bn ? 'ফোন' : 'Phone'}: ${c.phone}`,
    `${bn ? 'ঠিকানা' : 'Address'}: House ${1 + (c.index % 40)}, Road ${1 + (c.index % 9)}, ${c.district}`,
    `Education: ${c.educationLevel.toUpperCase()} in ${c.subject}, ${c.university}, ${c.passingYear}`,
    `Experience: ${years}; ${EXPERIENCE[c.job.slug]}.`,
    'Skills: communication, spreadsheet reporting, time management, Bangla and English.',
    `Achievement: Met the quarterly target in ${2 + (c.index % 5)} consecutive quarters.`,
    'I am applying because this role fits my training and my experience.',
  ];
}

export type RenderedCv = { bytes: Uint8Array; mime: string; text: string };

/**
 * English CVs become PDFs with a standard Latin font. Bangla CVs become DOCX, because Bangla shaping in
 * a hand-built PDF is unreliable (ADR-019). Embedding Noto Sans is skipped: it needs the font file.
 * An `no_text` candidate gets a PDF with a blank page, like a scan.
 */
export async function renderCv(c: Synthetic): Promise<RenderedCv> {
  const lines = cvLines(c);
  if (c.locale === 'bn' && c.outcome !== 'no_text') {
    const doc = new Document({
      sections: [
        {
          children: lines.map(
            (l) => new Paragraph({ children: [new TextRun({ text: l, font: 'Noto Sans Bengali' })] }),
          ),
        },
      ],
    });
    return { bytes: new Uint8Array(await Packer.toBuffer(doc)), mime: DOCX_MIME, text: lines.join('\n') };
  }
  const pdf = await PDFDocument.create();
  pdf.setCreationDate(new Date(0));
  pdf.setModificationDate(new Date(0));
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const page = pdf.addPage([595, 842]);
  if (c.outcome !== 'no_text')
    lines.forEach((l, n) => page.drawText(l, { x: 40, y: 800 - n * 16, size: 10, font, maxWidth: 515 }));
  return { bytes: await pdf.save(), mime: PDF_MIME, text: c.outcome === 'no_text' ? '' : lines.join('\n') };
}
