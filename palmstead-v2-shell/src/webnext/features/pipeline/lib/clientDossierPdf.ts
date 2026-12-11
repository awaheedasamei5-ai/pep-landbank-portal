import { jsPDF } from 'jspdf';

import { DossierReadError, type ClientDossier, type DossierBlock, type DossierField, type DossierSectionId } from './clientDossier';
import { ARCHIVE_LABEL } from './clientDossierArchive';

const navy = '#112849';
const ink = '#223752';
const gray = '#53677E';
const edge = '#D9E1E9';
const paper = '#F5F8FA';
const gold = '#E3BB64';
const paleGold = '#FAF4E5';
const margin = 17;
const width = 176;
const bottom = 270;

/** Internal dossier order is deliberate; workflow notes follow formal documents. */
const sections = [
  { id: 'identity', number: '01', title: 'Client profile' },
  { id: 'quotations', number: '02', title: 'Quotation' },
  { id: 'contracts', number: '03', title: 'Contract of sale' },
  { id: 'plots', number: '04', title: 'Allocation' },
  { id: 'payments', number: '05', title: 'Payments and receipts' },
  { id: 'conversations', number: '06', title: 'Conversations and service dates' },
  { id: 'schedule', number: '07', title: 'Follow-ups and scheduled visits' },
] as const;
type Section = (typeof sections)[number];
type FlowItem = { type: 'recordPage'; index: number }
  | { type: 'source'; name: string; section: Section; block: DossierBlock };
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

function layoutDossier(dossier: ClientDossier, font: string) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
  doc.setProperties({ title: 'Palmstead | Client dossier', subject: 'Confidential internal client record', author: 'Palmstead' });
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
  function wrap(value: string, size: number, available = width): string[] {
    doc.setFont('DossierSans', 'normal').setFontSize(size);
    return supported(value).split('\n').flatMap((line) => line ? doc.splitTextToSize(line, available) as string[] : ['']);
  }
  function print(line: string, x: number, y: number, size: number, color: string, align: 'left' | 'right' = 'left') {
    doc.setFont('DossierSans', 'normal').setFontSize(size).setTextColor(color).text(supported(line), x, y, { align });
  }
  function rule(y: number) { doc.setDrawColor(edge).setLineWidth(0.22).line(margin, y, margin + width, y); }

  const selected = new Map<DossierSectionId, DossierBlock[]>(dossier.sections.map((section) => [section.id, section.blocks]));
  const files = new Set(dossier.originals.map((original) => original.filename));
  if (files.size !== dossier.originals.length) throw new DossierReadError('The saved files could not be matched to unique dossier entries. No PDF was saved.');
  const referenced = new Set<string>();
  const context = dossier.clientName ?? 'Selected client record';
  const issued = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Accra', dateStyle: 'medium', timeStyle: 'short' }).format(dossier.generatedAt);
  const flow: FlowItem[] = [];
  let y = 0;
  let generatedActive = false;
  let currentSection: Section = sections[0];

  function page(cover = false) {
    if (flow.length) doc.addPage();
    flow.push({ type: 'recordPage', index: doc.getNumberOfPages() - 1 });
    generatedActive = true;
    doc.setFillColor(navy).rect(0, 0, 210, cover ? 40 : 22, 'F');
    doc.setFillColor(gold).rect(margin, cover ? 37.5 : 20.5, 18, 0.7, 'F');
    print('PALMSTEAD  /  CLIENT RECORDS', margin, cover ? 14 : 12, 8.5, gold);
    print('CONFIDENTIAL', 193, cover ? 14 : 12, 8, '#FFFFFF', 'right');
    if (cover) print('Client dossier', margin, 30, 22, '#FFFFFF');
    rule(282);
    print('PALMSTEAD   /   INTERNAL USE ONLY', margin, 288, 7, gray);
    y = cover ? 54 : 33;
  }
  function sectionHeading(section: Section, continued = false) {
    if (!generatedActive || y > bottom - 19) page();
    doc.setFillColor(paleGold).roundedRect(margin, y - 5.4, 11, 7.1, 1.2, 1.2, 'F');
    print(section.number, margin + 2.5, y - 0.8, 8, navy);
    const lines = wrap(section.title + (continued ? ' (continued)' : ''), 15.5, width - 17);
    for (const [i, line] of lines.entries()) {
      print(line, margin + 15, y, 15.5, navy);
      y += i ? 5.1 : 6.2;
    }
    rule(y - 0.6);
    y += 7;
  }
  function next() {
    page();
    sectionHeading(currentSection, true);
  }
  function ensure(height: number) {
    if (!generatedActive || y + height > bottom) next();
  }
  function lines(content: string[], x: number, style: {size: number; leading: number; color: string}) {
    for (const line of content) {
      ensure(style.leading);
      if (line) print(line, x, y, style.size, style.color);
      y += style.leading;
    }
  }
  const body = { size: 9.4, leading: 4.9, color: ink };
  const minor = { size: 8.5, leading: 4.6, color: gray };

  function fieldGrid(fields: DossierField[], emphasized = false) {
    // Two aligned columns with measured wrapping. Oversized fields keep
    // their full text and flow through a single full-width row if necessary.
    const gap = 6;
    const cell = (width - gap) / 2;
    const size = emphasized ? 12 : 9.8;
    const step = 4.7;
    for (let i = 0; i < fields.length; i += 2) {
      const pair = fields.slice(i, i + 2).map((field) => ({ ...field, labelLines: wrap(field.label.toUpperCase(), 7.6, cell - 10), valueLines: wrap(field.value, size, cell - 10) }));
      const height = 12 + Math.max(...pair.map((field) => field.valueLines.length * step + field.labelLines.length * 4));
      if (height > 70) {
        for (const field of pair) {
          ensure(12);
          print(field.label.toUpperCase(), margin + 2, y, 7.6, gray);
          y += 5;
          lines(wrap(field.value, body.size, width - 5), margin + 2, body);
          y += 4;
        }
        continue;
      }
      ensure(height + 1);
      for (const [j, field] of pair.entries()) {
        const x = margin + j * (cell + gap);
        doc.setFillColor(emphasized ? paleGold : paper).roundedRect(x, y - 3.2, cell, height, 1.8, 1.8, 'F');
        field.labelLines.forEach((line, row) => print(line, x + 5, y + 3.2 + row * 4, 7.6, gray));
        field.valueLines.forEach((line, row) => print(line, x + 5, y + 6.8 + field.labelLines.length * 4 + row * step, size, ink));
      }
      y += height + 1.3;
    }
  }

  function fieldSummary(fields: DossierField[]) {
    for (const field of fields) {
      const labelLines = wrap(field.label, 8.6, 45);
      const valueLines = wrap(field.value, 9.5, width - 52);
      const height = Math.max(labelLines.length, valueLines.length) * 4.6 + 3;
      if (height > 52) { fieldGrid([field]); continue; }
      ensure(height + 1);
      labelLines.forEach((line, i) => print(line, margin + 2, y + i * 4.6, 8.6, gray));
      valueLines.forEach((line, i) => print(line, margin + 51, y + i * 4.6, 9.5, ink));
      y += height;
      rule(y - 2.8);
    }
    if (fields.length) y += 4;
  }

  function renderRecord(block: DossierBlock) {
    ensure(12);
    if (block.sheet) {
      doc.setFillColor(paper).rect(margin, y - 5.2, width, 8.1, 'F');
      print(block.title.toUpperCase(), margin + 3, y, 9.4, navy);
      y += 8;
      fieldSummary(block.fields ?? []);
    } else {
      lines(wrap(block.title, 10.3), margin, { size: 10.3, leading: 5.2, color: navy });
      if (block.fields?.length) fieldSummary(block.fields);
    }
    if (block.detail) lines(wrap(block.detail, body.size), margin, body);
    for (const notice of block.notices ?? []) lines(wrap(notice, minor.size), margin, minor);
    y += 4.6;
  }

  page(true);
  lines(wrap(context, 22), margin, { size: 22, leading: 8.7, color: navy });
  y += 5;
  ensure(12);
  print(selected.has('identity') ? 'CLIENT PROFILE' : 'DOCUMENT EXPORT', margin, y, 8, gray);
  y += 6.5;
  if (selected.has('identity')) {
    const profile = selected.get('identity')?.[0]?.fields ?? [];
    const headline = profile.filter(({ label }) => ['Telephone', 'Plots requested'].includes(label));
    fieldGrid(headline, true);
    fieldGrid(profile.filter(({ label }) => !['Telephone', 'Plots requested'].includes(label)));
    y += 5;
  }
  lines(wrap(`RECORD  ${dossier.leadId}   /   ${issued} GMT`, 7.8), margin, {size: 7.8, leading: 4.6, color: gray});
  y += 6;
  if (selected.has('kyc')) {
    const kyc = selected.get('kyc')?.[0];
    if (kyc) {
      ensure(13);
      print('DUE DILIGENCE / RESTRICTED', margin, y, 9.2, navy);
      y += 6;
      if (kyc.detail) lines(wrap(kyc.detail, minor.size), margin, minor);
      y += 4;
      fieldGrid(kyc.fields ?? []);
    }
  }

  for (const section of sections.slice(1)) {
    const blocks = selected.get(section.id);
    if (!blocks) continue;
    currentSection = section;
    let printedHeading = false;
    for (const block of blocks) {
      const inline = block.documents ?? [];
      // A valid original serves as the quotation/contract/receipt page,
      // not a placeholder paragraph or a second document at the back.
      const inlineProofNotice = section.id === 'payments' && inline.length > 0 && block.notices?.includes(proofNotice);
      const onRecord = inlineProofNotice ? { ...block, notices: block.notices?.filter((notice) => notice !== proofNotice) } : block;
      if (!inline.length || onRecord.sheet || onRecord.notices?.length || onRecord.detail) {
        if (!printedHeading || !generatedActive) {
          sectionHeading(section);
          if (section.id === 'plots') {
            lines(wrap('Verified register extract, not the original allocation request sheet.', minor.size), margin, minor);
            y += 3;
          }
          printedHeading = true;
        }
        renderRecord(onRecord);
      }
      for (const name of inline) {
        if (!files.has(name) || referenced.has(name)) {
          throw new DossierReadError('A source document could not be matched to its exact dossier section. No PDF was saved.');
        }
        referenced.add(name);
        flow.push({ type: 'source', name, section, block });
        generatedActive = false;
      }
    }
  }
  if (referenced.size !== files.size) throw new DossierReadError('A saved file could not be matched to the client document order. No PDF was saved.');
  return { doc, flow, print, wrap, rule };
}

const mm = (points: number) => points * 25.4 / 72;
const proofNotice = 'A separate payment-proof upload is recorded but unavailable in this export.';

/** Interleave readable source pages and preserve the unchanged files as
 * attachments. Source annotations aren't rendered in the reading copies;
 * use the attached original for signature verification. */
export async function renderPipelineClientDossier(dossier: ClientDossier, font: string, signal: AbortSignal): Promise<Blob> {
  signal.throwIfAborted();
  const { doc, flow, print, wrap, rule } = layoutDossier(dossier, font);
  const originals = new Map(dossier.originals.map((file) => [file.filename, file]));
  const { PDFDocument, PDFName, degrees, rgb } = await import('pdf-lib');
  try {
    const bundle = await PDFDocument.create();
    bundle.setTitle('Palmstead | Client dossier');
    bundle.setSubject('Confidential internal client record');
    bundle.setAuthor('Palmstead');
    const sources = new Map<string, Awaited<ReturnType<typeof PDFDocument.load>>>();
    const pageCounts = new Map<string, number>();
    let originalPages = 0;
    for (const file of originals.values()) {
      signal.throwIfAborted();
      let count = 1;
      if (file.mediaType === 'application/pdf') {
        const pdf = await PDFDocument.load(file.bytes, { updateMetadata: false, throwOnInvalidObject: true });
        count = pdf.getPageCount();
        sources.set(file.filename, pdf);
      } else if (file.mediaType !== 'image/jpeg' && file.mediaType !== 'image/png') {
        throw new DossierReadError('A saved original has an unsupported file type. No PDF was saved.');
      }
      if (count < 1 || count > 100 || (originalPages += count) > 250) {
        throw new DossierReadError('Saved documents exceed the page limit or contain no pages. No PDF was saved. Choose fewer sections.');
      }
      pageCounts.set(file.filename, count);
    }
    const total = flow.filter((item) => item.type === 'recordPage').length + originalPages;
    type Planned = { pageIndex: number; item?: Extract<FlowItem, {type: 'source'}>; sourceIndex?: number };
    const plan: Planned[] = [];

    function pageNumber() {
      print(`${plan.length} / ${total}`, 193, 288, 7, gray, 'right');
    }

    function sourceFrame(item: Extract<FlowItem, {type: 'source'}>, sourceIndex: number, count: number) {
      doc.addPage();
      plan.push({ pageIndex: doc.getNumberOfPages() - 1, item, sourceIndex });
      const file = originals.get(item.name)!;
      doc.setFillColor(navy).rect(0, 0, 210, mm(86), 'F');
      print(`PALMSTEAD  /  ${item.section.number}  ${item.section.title.toUpperCase()}`, 10, 9.5, 7.8, gold);
      const title = file.kind === 'quotation' && item.block.title === 'Saved Mixed quotation proposal' ? 'Mixed quotation proposal' : file.kind === 'receipt' ? item.block.title : file.kind === 'allocationProof' ? 'Saved authorization scan' : ARCHIVE_LABEL[file.kind];
      print(title, 10, 19.5, 16.5, '#FFFFFF');
      const payment = item.block.fields?.filter(({ label, value }) =>
        ['Payment date', 'Amount', 'Method'].includes(label) && value !== 'Not recorded').map(({ value }) => value);
      const detail = [...(payment ?? []), ...(file.recordedAt ? [`Saved ${file.recordedAt}`] : []), `Source page ${sourceIndex + 1} of ${count}`].join('  |  ');
      // Long archival metadata cannot invade the document viewport; all
      // archive content remains accessible in the original itself.
      for (const [i, line] of wrap(detail, 7.5, 190).slice(0, 2).entries()) print(line, 10, 24.1 + i * 3.5, 7.5, '#FFFFFF');
      doc.setFillColor(paper).rect(mm(13), mm(99), 210 - mm(26), mm(712), 'F');
      rule(282);
      print(file.kind === 'receipt' && item.block.notices?.includes(proofNotice)
        ? 'READING COPY  /  ATTACHED ORIGINAL  /  SEPARATE PAYMENT PROOF UNAVAILABLE'
        : 'CONFIDENTIAL  /  READING COPY  /  UNCHANGED SOURCE IN ATTACHMENTS', margin, 288, 6.9, gray);
      pageNumber();
    }

    // A single embedded-font template keeps typography identical across
    // the authored sheets and source frames, without per-page font copies.
    for (const item of flow) {
      if (item.type === 'recordPage') {
        plan.push({ pageIndex: item.index });
        doc.setPage(item.index + 1);
        pageNumber();
      } else {
        const count = pageCounts.get(item.name)!;
        for (let index = 0; index < count; index++) sourceFrame(item, index, count);
      }
    }

    const template = await PDFDocument.load(doc.output('arraybuffer'), { updateMetadata: false, throwOnInvalidObject: true });
    const frames = await bundle.copyPages(template, template.getPageIndices());
    const imageSources = new Map<string, Awaited<ReturnType<typeof bundle.embedPng>>>();
    const [frameX, frameY, availableW, availableH] = [17, 35, 561.28, 704];
    for (const { pageIndex, item, sourceIndex } of plan) {
      signal.throwIfAborted();
      const frame = bundle.addPage(frames[pageIndex]);
      if (!item || sourceIndex === undefined) continue;
      const file = originals.get(item.name)!;
      if (file.mediaType === 'image/jpeg' || file.mediaType === 'image/png') {
        const image = imageSources.get(item.name) ?? (file.mediaType === 'image/jpeg' ? await bundle.embedJpg(file.bytes) : await bundle.embedPng(file.bytes));
        imageSources.set(item.name, image);
        const scale = Math.min(availableW / image.width, availableH / image.height);
        const w = image.width * scale, h = image.height * scale;
        const x = frameX + (availableW - w) / 2, y = frameY + (availableH - h) / 2;
        frame.drawRectangle({ x, y, width: w, height: h, color: rgb(1, 1, 1) });
        frame.drawImage(image, { x, y, width: w, height: h });
      } else {
        const sourcePage = sources.get(file.filename)!.getPage(sourceIndex);
        const crop = sourcePage.getCropBox();
        const { x, y, width: srcW, height: srcH } = crop;
        if (![x, y, srcW, srcH].every(Number.isFinite) || srcW <= 0 || srcH <= 0) {
          throw new DossierReadError('A saved PDF has invalid page dimensions. No dossier was saved.');
        }
        const rotation = ((sourcePage.getRotation().angle % 360) + 360) % 360;
        if (![0, 90, 180, 270].includes(rotation)) {
          throw new DossierReadError('A saved PDF has unsupported page rotation. No dossier was saved.');
        }
        const swapped = rotation === 90 || rotation === 270;
        const scale = Math.min(availableW / (swapped ? srcH : srcW), availableH / (swapped ? srcW : srcH));
        const w = srcW * scale, h = srcH * scale;
        const baseX = frameX + (availableW - (swapped ? h : w)) / 2;
        const baseY = frameY + (availableH - (swapped ? w : h)) / 2;
        frame.drawRectangle({ x: baseX, y: baseY, width: swapped ? h : w, height: swapped ? w : h, color: rgb(1, 1, 1) });
        // A blank archived page still appears in its original order.
        if (sourcePage.node.get(PDFName.of('Contents'))) {
          const image = await bundle.embedPage(sourcePage, { left: x, bottom: y, right: x + srcW, top: y + srcH });
          frame.drawPage(image, {
            x: baseX + (rotation === 180 ? w : rotation === 270 ? h : 0),
            y: baseY + (rotation === 180 ? h : rotation === 90 ? w : 0),
            width: w, height: h, rotate: degrees(-rotation),
          });
        }
      }
      if (sourceIndex + 1 === pageCounts.get(item.name)) {
        await bundle.attach(file.bytes, file.filename, {
          mimeType: file.mediaType,
          description: `Unchanged saved file: ${ARCHIVE_LABEL[file.kind]}`,
        });
      }
    }
    const bytes = await bundle.save();
    signal.throwIfAborted();
    return new Blob([new Uint8Array(bytes)], { type: 'application/pdf' });
  } catch (err) {
    signal.throwIfAborted();
    if (err instanceof DossierReadError) throw err;
    throw new DossierReadError('A saved original could not be included safely. No PDF was saved. Try again or choose fewer sections.');
  }
}
