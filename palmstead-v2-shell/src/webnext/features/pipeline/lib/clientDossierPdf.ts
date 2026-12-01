import { jsPDF } from 'jspdf';

import { DOSSIER_SECTIONS, DossierReadError, type ClientDossier } from './clientDossier';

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

export function buildPipelineClientDossierPdf(dossier: ClientDossier, font: string): jsPDF {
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
    print('Client record', left, first ? 31 : 20, first ? 23 : 12, '#FFFFFF');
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
  textLines(wrap('Internal summary of the selected sections and records available to this account. This export does not replace the signed agreement, an issued quotation or an official receipt.', 9), 9, 4.7, gray);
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
  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page);
    doc.setDrawColor('#D5DCE6').line(left, 282, left + width, 282);
    print('PALMSTEAD  /  INTERNAL USE ONLY', left, 288, 8, gray);
    print(`${page} / ${pages}`, 177, 288, 8, gray);
  }
  return doc;
}
