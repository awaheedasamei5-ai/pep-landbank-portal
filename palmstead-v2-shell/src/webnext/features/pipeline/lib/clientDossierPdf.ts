import { jsPDF } from 'jspdf';

import { DOSSIER_SECTIONS, DossierReadError, type ClientDossier } from './clientDossier';
import { ARCHIVE_LABEL, type DossierOriginal } from './clientDossierArchive';

const navy = '#102647';
const gold = '#F0D58B';
const ink = '#23344C';
const gray = '#46576F';
const left = 16;
const width = 178;
const bottom = 273;

type FontMetadata = { characterToGlyph?: (code: number) => number };

/** Loads only a static bundled font, never sends any dossier values. */
export async function loadDossierFont(signal: AbortSignal): Promise<string> {
  const response = await fetch('/fonts/DejaVuSans-Dossier.ttf', { signal, credentials: 'same-origin' });
  if (!response.ok) throw new DossierReadError('The PDF typeface could not be loaded. No PDF was saved. Try again.');
  const bytes = new Uint8Array(await response.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x4000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x4000));
  return btoa(binary);
}

type AppendixEntry = { file: DossierOriginal; pages: number };

export function buildPipelineClientDossierPdf(dossier: ClientDossier, font: string, appendix: AppendixEntry[] = []): jsPDF {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
  doc.setProperties({ title: 'Palmstead | Pipeline client record', subject: 'Confidential internal client record', author: 'Palmstead' });
  doc.addFileToVFS('DossierSans.ttf', font);
  doc.addFont('DossierSans.ttf', 'DossierSans', 'normal');
  doc.setFont('DossierSans', 'normal');
  const metadata = doc.getFont().metadata as FontMetadata;
  if (typeof metadata.characterToGlyph !== 'function') throw new DossierReadError('The PDF typeface is unavailable. No PDF was saved.');
  function supported(value: string): string {
    const normalized = value.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').normalize('NFC');
    for (const ch of normalized) {
      const code = ch.codePointAt(0);
      if (ch !== '\n' && (code === undefined || !metadata.characterToGlyph?.(code))) {
        throw new DossierReadError('A selected section contains text this PDF cannot print without losing characters. No PDF was saved. Try exporting fewer sections.');
      }
    }
    return normalized;
  }
  const context = dossier.clientName ?? 'Pipeline record';
  const issued = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Accra', dateStyle: 'medium', timeStyle: 'short' }).format(dossier.generatedAt);
  const wrap = (value: string, fontSize: number, available = width): string[] => {
    doc.setFont('DossierSans', 'normal').setFontSize(fontSize);
    return supported(value).split('\n').flatMap((line) => line ? doc.splitTextToSize(line, available) as string[] : ['']);
  };
  let y = 0;
  function print(line: string, x: number, baseline: number, size: number, color: string): void {
    doc.setFont('DossierSans', 'normal').setFontSize(size).setTextColor(color).text(line, x, baseline);
  }
  function runningHeader(first: boolean) {
    doc.setFillColor(navy).rect(0, 0, 210, first ? 42 : 27, 'F');
    doc.setFillColor(gold).rect(left, first ? 39 : 24, 21, 0.7, 'F');
    print('PALMSTEAD  /  PIPELINE', left, 12, 9, gold);
    print('Client dossier', left, first ? 31 : 20, first ? 23 : 12, '#FFFFFF');
    print('CONFIDENTIAL', 160, 12, 8, '#FFFFFF');
    y = first ? 54 : 37;
  }
  function addPage() { doc.addPage(); runningHeader(false); }
  function textLines(lines: string[], size: number, step: number, color: string, onBreak: () => void = addPage) {
    for (const line of lines) {
      if (y > bottom) onBreak();
      if (line) print(line, left, y, size, color);
      y += step;
    }
  }
  function sectionHeading(index: number, label: string, continued = false) {
    const title = wrap(`${String(index).padStart(2, '0')}  /  ${label}${continued ? ' (continued)' : ''}`, 13);
    doc.setDrawColor('#D5DCE6').line(left, y - 5.4, left + width, y - 5.4);
    textLines(title, 13, 6, navy);
    y += 3;
  }
  runningHeader(true);
  textLines(wrap(context, 18), 18, 8, navy);
  textLines(wrap(`Record ID: ${dossier.leadId}\nPrepared: ${issued} GMT (Accra)`, 9), 9, 5, gray);
  y += 3;
  textLines(wrap('Confidential record of the selected sections and files available to this account. Current figures are not a historical document.', 9), 9, 4.7, gray);
  y += 4;
  const selectedLabels = dossier.sections.map(({ id }) => DOSSIER_SECTIONS.find((section) => section.id === id)?.label).filter(Boolean);
  textLines(wrap(`Sections: ${selectedLabels.join('  /  ')}`, 9), 9, 4.7, gray);
  textLines(wrap(appendix.length
    ? `Saved originals included: ${appendix.length}. Page copies appear after the summary; extract the unchanged source files from Attachments.`
    : 'No archived PDF files are included. See each selected section for availability.', 9), 9, 4.7, gray);
  y += 8;

  dossier.sections.forEach(({ id, blocks }, section) => {
    const label = DOSSIER_SECTIONS.find((item) => item.id === id)?.label;
    if (!label) throw new DossierReadError('A selected PDF section is unavailable. No PDF was saved.');
    if (y + 20 > bottom) addPage();
    sectionHeading(section + 1, label);
    const continued = () => { addPage(); sectionHeading(section + 1, label, true); };
    for (const { title, detail } of blocks) {
      const titles = wrap(title, 10.5);
      const content = detail ? wrap(detail, 9.4) : [];
      if (y + Math.min(titles.length + Number(!!content.length), 3) * 5 > bottom) continued();
      textLines(titles, 10.5, 5.4, navy, continued);
      if (content.length) textLines(content, 9.4, 4.7, ink, continued);
      y += 4;
    }
    y += 6;
  });
  if (appendix.length) {
    addPage();
    textLines(wrap('Saved document appendix', 19), 19, 8, navy);
    textLines(wrap(
      'The following pages are reading copies, not signature verification. Save this dossier and use a PDF reader’s Attachments panel to open the unchanged saved files. The original files may contain sensitive details not repeated in the summary.',
      9.4,
    ), 9.4, 4.7, gray);
    y += 7;
    for (const [index, { file, pages }] of appendix.entries()) {
      if (y + 17 > bottom) addPage();
      const detail = [file.filename, file.kind === 'receipt' ? `Receipt ${file.identifier}` : '', file.recordedAt, `${pages} page${pages === 1 ? '' : 's'}`].filter(Boolean);
      textLines(wrap(`${String(index + 1).padStart(2, '0')}  /  ${ARCHIVE_LABEL[file.kind]}`, 11), 11, 6, navy);
      textLines(wrap(detail.join('  |  '), 9), 9, 4.7, gray);
      y += 4;
    }
  }

  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page);
    doc.setDrawColor('#D5DCE6').line(left, 282, left + width, 282);
    print('PALMSTEAD  /  INTERNAL USE ONLY', left, 288, 8, gray);
    print(`Summary ${page} / ${pages}`, 163, 288, 8, gray);
  }
  return doc;
}


/** Page copies are for reading; file attachments preserve the source bytes,
 * including whatever signature or document structure was actually saved. */
export async function renderPipelineClientDossier(
  dossier: ClientDossier, font: string, signal: AbortSignal,
): Promise<Blob> {
  signal.throwIfAborted();
  if (!dossier.originals.length) return buildPipelineClientDossierPdf(dossier, font).output('blob');
  const { PDFDocument, PDFName } = await import('pdf-lib');
  try {
    const originals: Array<AppendixEntry & { source: Awaited<ReturnType<typeof PDFDocument.load>> }> = [];
    let totalPages = 0;
    for (const file of dossier.originals) {
      signal.throwIfAborted();
      const source = await PDFDocument.load(file.bytes, { updateMetadata: false, throwOnInvalidObject: true });
      const pages = source.getPageCount();
      totalPages += pages;
      if (pages < 1 || pages > 100 || totalPages > 250) {
        throw new DossierReadError('Archived documents exceed the page limit or contain no pages. No PDF was saved. Choose fewer sections.');
      }
      originals.push({ file, source, pages });
    }

    const summary = buildPipelineClientDossierPdf(dossier, font, originals).output('arraybuffer');
    const bundle = await PDFDocument.load(summary, { updateMetadata: false, throwOnInvalidObject: true });
    for (const { file, source } of originals) {
      signal.throwIfAborted();
      const copies = await bundle.copyPages(source, source.getPageIndices());
      for (const copy of copies) {
        // Retain original bytes in Attachments; the visible page copies
        // intentionally do not import interactive actions or annotations.
        copy.node.delete(PDFName.of('Annots'));
        copy.node.delete(PDFName.of('AA'));
        bundle.addPage(copy);
      }
      await bundle.attach(file.bytes, file.filename, {
        mimeType: 'application/pdf',
        description: `Unchanged saved PDF: ${ARCHIVE_LABEL[file.kind]}`,
      });
    }
    const bytes = await bundle.save();
    signal.throwIfAborted();
    return new Blob([new Uint8Array(bytes)], { type: 'application/pdf' });
  } catch (err) {
    signal.throwIfAborted();
    if (err instanceof DossierReadError) throw err;
    throw new DossierReadError('An archived PDF could not be included safely. No PDF was saved. Try again or choose fewer sections.');
  }
}
