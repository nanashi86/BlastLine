import { PDFDocument, rgb, StandardFonts } from "pdf-lib";
import { applyFaxTags, type CoverSheet, type FaxTagValues } from "./document";

export const MAX_FAX_PDF_BYTES = 25 * 1024 * 1024;

export class PdfRejected extends Error {}

/** Confirms the file is a readable PDF and counts its pages. */
export async function inspectPdf(data: Uint8Array) {
  if (data.length === 0) throw new PdfRejected("That file is empty.");
  if (data.length > MAX_FAX_PDF_BYTES) throw new PdfRejected("That PDF is over 25 MB. Compress it and try again.");
  if (Buffer.from(data.subarray(0, 1024)).indexOf("%PDF-") < 0) throw new PdfRejected("That file isn't a PDF.");
  try {
    const pdf = await PDFDocument.load(data);
    const pages = pdf.getPageCount();
    if (pages < 1) throw new PdfRejected("That PDF has no pages.");
    return { pages };
  } catch (error) {
    if (error instanceof PdfRejected) throw error;
    if (error instanceof Error && /encrypt/i.test(error.message)) {
      throw new PdfRejected("That PDF is password protected. Remove the password and try again.");
    }
    throw new PdfRejected("That PDF couldn't be read. Export it again and retry.");
  }
}

export interface CoverRenderInput {
  cover: CoverSheet;
  recipient: FaxTagValues & { faxNumber: string };
  fromName: string;
  callerId: string;
  reference: string;
  totalPages: number;
  sentAt: Date;
}

const LETTER: [number, number] = [612, 792];
const MARGIN = 54;

/** Fax fonts only cover basic Latin, so anything else is swapped rather than crashing a wave. */
const printable = (text: string) => text.replace(/[^\x20-\x7E\xA0-\xFF\n]/g, "?");

function wrap(text: string, width: number, measure: (line: string) => number) {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const word of paragraph.split(/\s+/)) {
      const candidate = line ? `${line} ${word}` : word;
      if (measure(candidate) > width && line) {
        lines.push(line);
        line = word;
      } else {
        line = candidate;
      }
    }
    lines.push(line);
  }
  return lines;
}

/** Draws one recipient's cover sheet in high-contrast black, which is what survives fax resolution. */
export async function renderCoverSheetPdf(input: CoverRenderInput) {
  const { cover, recipient } = input;
  const pdf = await PDFDocument.create();
  const page = pdf.addPage(LETTER);
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const black = rgb(0, 0, 0);
  const width = LETTER[0] - MARGIN * 2;
  let y = LETTER[1] - MARGIN - 28;

  page.drawText("FAX", { x: MARGIN, y, size: 36, font: bold, color: black });
  y -= 18;
  page.drawLine({ start: { x: MARGIN, y }, end: { x: LETTER[0] - MARGIN, y }, thickness: 2, color: black });
  y -= 30;

  const rows: Array<[string, string]> = [
    ["To", applyFaxTags(cover.attention, recipient)],
    ["Facility", recipient.facility],
    ["Fax", recipient.faxNumber],
    ["From", [input.fromName, cover.department].filter(Boolean).join(", ")],
    ["Fax from", input.callerId],
    ["Callback", cover.callbackPhone],
    ["Reference", input.reference],
    ["Date", input.sentAt.toLocaleDateString("en-US")],
    ["Pages", `${input.totalPages} including this cover`],
  ];
  for (const [label, value] of rows) {
    if (!value.trim()) continue;
    page.drawText(`${label}:`, { x: MARGIN, y, size: 12, font: bold, color: black });
    page.drawText(printable(value), { x: MARGIN + 90, y, size: 12, font: regular, color: black, maxWidth: width - 90 });
    y -= 22;
  }

  if (cover.memo.trim()) {
    y -= 14;
    page.drawText("Notes", { x: MARGIN, y, size: 12, font: bold, color: black });
    y -= 18;
    const memo = printable(applyFaxTags(cover.memo, recipient));
    for (const line of wrap(memo, width, (text) => regular.widthOfTextAtSize(text, 12))) {
      if (y < MARGIN + 80) break;
      page.drawText(line, { x: MARGIN, y, size: 12, font: regular, color: black });
      y -= 16;
    }
  }

  if (cover.optOutNotice.trim()) {
    const lines = wrap(printable(cover.optOutNotice), width, (text) => regular.widthOfTextAtSize(text, 10));
    let bottom = MARGIN + lines.length * 13;
    for (const line of lines) {
      page.drawText(line, { x: MARGIN, y: bottom, size: 10, font: regular, color: black });
      bottom -= 13;
    }
  }
  return pdf.save();
}
