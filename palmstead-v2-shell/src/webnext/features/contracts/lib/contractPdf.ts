import { CASH_PLOT_SIZES, catalogSalesSize } from '../../../shared/lib/plotSizeCatalog';
import { assertStandaloneCatalogContract } from './standaloneCatalogContract';
import { jsPDF } from 'jspdf';
import { fmtLongDate } from '../../../shared/lib/format';
import { loadImageAsDataUri } from '../../../shared/lib/image';
import { computeLeadQuotationTotals, pricingFor } from '../../quotation/lib/quotationLogic';
import type { Config, Lead } from '../../../types/domain';
import { applyContractClauseOverrides, listContractClauseOptions, type ContractClauseOverrides, type ContractLegalText } from './contractClauseOverrides';
import { novaRoyalClauses, novaRoyalClauseTemplate, type NovaRoyalLandRecord } from './novaRoyalLegal';
import { drawNovaRoyalCoverBenefits } from './novaRoyalCover';
import { SAMPLE_VENDOR_CEO, standardSampleContractText, type SampleEstateRecord } from './standardSampleContractText';
import { loadNovaRoyalContractRecord } from './readNovaRoyalContractRecord';
import { groupRepresentative, validateGroupPurchase, type GroupPurchase, type GroupPurchaseInput } from './contractGroupPurchase';
import { CONTRACT_REGISTRATION_PAYMENT_CHECKBOXES, GROUP_REGISTRATION_PAYMENT_CHECKBOXES, contractPaymentPdfFields, contractRegistrationPdfFields, type ContractPdfRenderOptions } from './contractPaymentPdfOptions';

// Faithful port of index.html's Contract of Sale document (index.html:
// 17794-18136) -- a long, multi-page legal contract, not just a summary:
// cover photo, title page, KYC pages III-VI (a fillable customer-details
// form), the Contract of Sale text itself (opening/WHEREAS/definitions/
// the transaction/warranties/payments&defaults/governing law/notices, all
// CONFIG-editable legal text so Management can amend wording without a
// code change), and a signature page. Deliberately does NOT stamp a
// signature image -- same reasoning as the payment receipt PDF: no staff
// digital-signature capture UI exists yet, and the real code already
// guards every signature stamp with `if(sig)`, so omitting it here matches
// an already-valid real state rather than cutting a corner.

export const CONTRACT_INK: [number, number, number] = [31, 56, 99];
const CONTRACT_GOUDY_FONT = 'SortsMillGoudy';
const contractGoudyDocuments = new WeakSet<jsPDF>();
const publicDraftDocuments = new WeakSet<jsPDF>();

function drawContractDraftMark(doc: jsPDF, cover = false) {
  doc.saveGraphicsState();
  doc.setGState(doc.GState({ opacity: cover ? 0.30 : 0.13 }));
  doc.setTextColor(cover ? 202 : 85);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(89);
  doc.text('DRAFT', doc.internal.pageSize.getWidth() / 2 + 10, doc.internal.pageSize.getHeight() / 2 + 12,
    { align: 'center', angle: 36 });
  doc.restoreGraphicsState();
}

let contractFontPromise: Promise<string> | null = null;

// Sorts Mill Goudy is the OFL-licensed revival of the reference PDF's
// embedded Goudy Old Style. Keep the font file and OFL notice together in
// public/fonts. Loading the exact same bytes for the save preflight and
// issued PDF prevents a font-width mismatch from changing page breaks.
export function loadContractFontBase64(): Promise<string> {
  if (!contractFontPromise) {
    contractFontPromise = fetch('/fonts/SortsMillGoudy-Regular.ttf')
      .then(async (response) => {
        if (!response.ok) throw new Error('The contract font could not be loaded. Please try again.');
        const bytes = new Uint8Array(await response.arrayBuffer());
        let binary = '';
        for (let i = 0; i < bytes.length; i += 8192) {
          binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
        }
        return btoa(binary);
      })
      .catch((error: unknown) => {
        contractFontPromise = null;
        throw error;
      });
  }
  return contractFontPromise;
}

function setContractFont(doc: jsPDF, style: 'normal' | 'bold'): void {
  doc.setFont(style === 'normal' && contractGoudyDocuments.has(doc) ? CONTRACT_GOUDY_FONT : 'times', style);
}
const CONTRACT_MONTH_WORDS: Record<number, string> = { 3: 'Three', 6: 'Six', 9: 'Nine', 12: 'Twelve' };
const CONTRACT_CHECKBOX_SIZE = 4.8;

function contractMoney(amount: number): string {
  if (!Number.isFinite(amount)) throw new Error('Contract amount must be a valid number.');
  return 'GHS ' + amount.toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function contractAddress(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function centeredAddress(doc: jsPDF, address: string, y: number, maxLines: number, maxWidth: number): void {
  const clean = contractAddress(address);
  for (let fontSize = 11; fontSize >= 8.5; fontSize -= 0.5) {
    doc.setFontSize(fontSize);
    const lines: string[] = doc.splitTextToSize(clean, maxWidth);
    if (lines.length <= maxLines) {
      doc.text(lines, doc.internal.pageSize.getWidth() / 2, y, { align: 'center', lineHeightFactor: 1.15 });
      return;
    }
  }
  throw new Error('The address is too long for the contract title page. Shorten it before generating the PDF.');
}

function assertReferencePage(actual: number, expected: number, section: string): void {
  if (actual !== expected) throw new Error(`${section} no longer fits its reference page. Shorten the wording or address before generating the ten-page contract.`);
}

function fitContractName(doc: jsPDF, name: string, maxWidth: number): number {
  for (let size = 11; size >= 8.5; size -= 0.5) {
    doc.setFontSize(size);
    if (doc.getTextWidth(name) <= maxWidth) return size;
  }
  throw new Error('The client name is too long for the reference contract layout. Shorten it before generating the PDF.');
}

function drawContractPartyName(doc: jsPDF, name: string, x: number, y: number, maxWidth: number): void {
  doc.setFontSize(11);
  let lines: string[] = doc.splitTextToSize(name, maxWidth);
  if (lines.length > 2) {
    doc.setFontSize(9.5);
    lines = doc.splitTextToSize(name, maxWidth);
  }
  if (lines.length > 2) {
    throw new Error('The client name needs more than two signature lines. Shorten it before generating the PDF.');
  }
  doc.text(lines, x, y, { lineHeightFactor: 1.2 });
}

// CONTRACT_OF_SALE_BLUEPRINT.md §6.3/§8 -- exported so contractSectionsPdf.ts
// (the new structured-content renderer for Preview + real generation)
// reuses these exact primitives rather than re-deriving the page border/
// pagination/clause-numbering conventions from scratch.
export function contractBorder(doc: jsPDF, pageW: number, pageH: number) {
  doc.setDrawColor(51, 51, 51);
  doc.setLineWidth(0.5);
  doc.rect(6, 6, pageW - 12, pageH - 12);
  doc.setLineWidth(0.3);
  doc.rect(7.5, 7.5, pageW - 15, pageH - 15);
}

export function contractNewPage(doc: jsPDF, n: number): number {
  doc.addPage();
  if (publicDraftDocuments.has(doc)) drawContractDraftMark(doc);
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  contractBorder(doc, pageW, pageH);
  setContractFont(doc, 'normal');
  doc.setFontSize(9);
  doc.setTextColor(90, 110, 150);
  doc.text('pg. ' + n, 14, pageH - 14);
  doc.setTextColor(...CONTRACT_INK);
  return 26;
}

function contractField(doc: jsPDF, x: number, y: number, w: number, label: string, value: string) {
  setContractFont(doc, 'normal');
  doc.setFontSize(10.5);
  doc.setTextColor(...CONTRACT_INK);
  const lab = label ? label + ': ' : '';
  const labW = lab ? doc.getTextWidth(lab) : 0;
  if (lab) doc.text(lab, x, y);
  let wrappedAddress = false;
  if (value) {
    const fieldValue = String(value).replace(/\s+/g, ' ').trim();
    const available = w - labW - 3;
    if (available <= 0) throw new Error(`The ${label || 'contract'} field has no room for its value.`);
    let size = 10.5;
    while (size > 8 && doc.getTextWidth(fieldValue) > available) {
      size -= 0.5;
      doc.setFontSize(size);
    }
    if (doc.getTextWidth(fieldValue) > available && label === 'ADDRESS') {
      doc.setFontSize(8);
      const lines: string[] = doc.splitTextToSize(fieldValue, available);
      if (lines.length > 2) throw new Error('The client address needs more than two form lines. Shorten it before generating the PDF.');
      doc.text(lines, x + labW + 1, y, { lineHeightFactor: 1.15 });
      wrappedAddress = true;
    } else {
      if (doc.getTextWidth(fieldValue) > available) {
        throw new Error(`The ${label || 'contract'} entry is too long for the reference form. Shorten it before generating the PDF.`);
      }
      doc.text(fieldValue, x + labW + 1, y);
    }
    doc.setFontSize(10.5);
  }
  doc.setDrawColor(...CONTRACT_INK);
  doc.setLineDashPattern([0.6, 0.6], 0);
  doc.line(x + labW, y + (wrappedAddress ? 4.4 : 0.8), x + w, y + (wrappedAddress ? 4.4 : 0.8));
  doc.setLineDashPattern([], 0);
}

function contractCheckbox(doc: jsPDF, x: number, y: number, label: string, checked: boolean): number {
  const s = CONTRACT_CHECKBOX_SIZE;
  setContractFont(doc, 'normal');
  doc.setFontSize(10.5);
  if (label) doc.text(label, x, y);
  const boxX = x + (label ? doc.getTextWidth(label) + 2 : 0);
  doc.setDrawColor(...CONTRACT_INK);
  doc.setLineWidth(0.4);
  doc.rect(boxX, y - 4.2, s, s);
  if (checked) {
    setContractFont(doc, 'bold');
    doc.setFontSize(9);
    doc.text('X', boxX + 1.2, y - 0.3);
  }
  setContractFont(doc, 'normal');
  doc.setFontSize(10.5);
  return boxX + s + 7;
}

function contractCheckRow(doc: jsPDF, x: number, y: number, pageW: number, options: string[], selected: string): number {
  setContractFont(doc, 'normal');
  doc.setFontSize(10.5);
  let cx = x;
  options.forEach((opt) => {
    const w = CONTRACT_CHECKBOX_SIZE + 2 + doc.getTextWidth(opt) + 7;
    if (cx + w > pageW - 14) {
      cx = x;
      y += 8;
    }
    cx = contractCheckbox(doc, cx, y, opt, !!selected && selected.toLowerCase() === opt.toLowerCase());
  });
  return y + 8;
}

// Renders CONFIG-editable legal text using the reference form's own
// clause numbering: bare "N. HEADING" paragraphs become section headings,
// "N.N ..." become bold sub-headings, and "N.N.N" / roman-numeral /
// lettered paragraphs become hanging-indent list items -- so Management's
// edits keep typesetting correctly without a code change.
//
// The reference document itself is NOT uniformly dense (pages 5-8 sit at
// a roomier fill, pages 9's Section 3-6 is visibly denser to fit before
// the signature page) -- both spacing tiers were tuned against the real
// reference page-by-page, not guessed.
const CONTRACT_SPACING_ROOMY = { lineH: 5.2, itemGap: 2.4, headLineH: 6.6, headLead: 3, headGap: 3, subheadGap: 6.5, paraGap: 3.2 };
const CONTRACT_SPACING_TIGHT = { lineH: 4.4, itemGap: 0.8, headLineH: 5.4, headLead: 1.2, headGap: 1.8, subheadGap: 4.5, paraGap: 1.8 };

export function contractBody(doc: jsPDF, y: number, n: number, text: string, dense?: boolean): { y: number; n: number } {
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const marginR = pageW - 14;
  const sp = dense ? CONTRACT_SPACING_TIGHT : CONTRACT_SPACING_ROOMY;
  function ensure(need: number) {
    if (y + need > pageH - 20) {
      n++;
      y = contractNewPage(doc, n);
    }
  }
  function listItem(markerX: number, bodyX: number, marker: string, body: string, boldMarker: boolean) {
    const w = marginR - bodyX;
    // Measure with the same face and size used to draw the body. The
    // preceding heading or marker may have left a wider bold font active.
    setContractFont(doc, 'normal');
    doc.setFontSize(10);
    const lines: string[] = doc.splitTextToSize(body, w);
    const h = Math.max(lines.length * sp.lineH, sp.lineH);
    ensure(h + sp.itemGap);
    setContractFont(doc, boldMarker ? 'bold' : 'normal');
    doc.setFontSize(10);
    doc.setTextColor(...CONTRACT_INK);
    doc.text(marker, markerX, y);
    setContractFont(doc, 'normal');
    doc.setFontSize(10);
    doc.text(body, bodyX, y, { maxWidth: w, align: 'justify' });
    y += h + sp.itemGap;
  }
  String(text || '')
    .split(/\n\s*\n/)
    .forEach((raw) => {
      const para = raw.trim();
      if (!para) return;
      doc.setTextColor(...CONTRACT_INK);
      const isSectionHeading = /^\d+\.\s+[A-Z]/.test(para) && para === para.toUpperCase();
      const threeLevel = !isSectionHeading && para.match(/^(\d+(?:\.\d+){2,})\s+([\s\S]+)$/);
      const romanOrLetter = !isSectionHeading && !threeLevel && para.match(/^((?:[ivx]+|[a-z]))\.\s+([\s\S]+)$/i);
      const twoLevel = !isSectionHeading && !threeLevel && !romanOrLetter && para.match(/^(\d+\.\d+)\s+([\s\S]+)$/);
      if (isSectionHeading) {
        setContractFont(doc, 'bold');
        doc.setFontSize(12.5);
        const hLines: string[] = doc.splitTextToSize(para, marginR - 14);
        ensure(hLines.length * sp.headLineH + sp.headLead * 2);
        y += sp.headLead;
        doc.text(hLines, 14, y);
        y += hLines.length * sp.headLineH + sp.headGap;
      } else if (threeLevel) {
        listItem(20, 38, threeLevel[1], threeLevel[2], false);
      } else if (romanOrLetter) {
        listItem(20, 38, romanOrLetter[1] + '.', romanOrLetter[2], false);
      } else if (twoLevel) {
        const bodyIsHeading = twoLevel[2] === twoLevel[2].toUpperCase() && twoLevel[2].length < 40;
        if (bodyIsHeading) {
          ensure(sp.subheadGap);
          setContractFont(doc, 'bold');
          doc.setFontSize(11);
          doc.text(twoLevel[1] + '  ' + twoLevel[2], 14, y);
          y += sp.subheadGap;
        } else {
          listItem(14, 30, twoLevel[1], twoLevel[2], true);
        }
      } else {
        const w = marginR - 14;
        setContractFont(doc, 'normal');
        doc.setFontSize(10);
        const lines: string[] = doc.splitTextToSize(para, w);
        const h = lines.length * sp.lineH;
        ensure(h + sp.paraGap);
        setContractFont(doc, 'normal');
        doc.setFontSize(10);
        doc.text(para, 14, y, { maxWidth: w, align: 'justify' });
        y += h + sp.paraGap;
      }
    });
  return { y, n };
}

// A "full plot" is 70x100ft (7,000 sqft = 0.1607 acres); a "half plot" is
// half that -- matches the reference contract's own math (2 full plots =
// 0.32 acres exactly). lead.noPlots is a full-plot-equivalent count (0.5
// = one Half Plot, see previewGrandTotal's own comment in
// pipelineLogic.ts), so the Full Plot acreage constant alone converts it
// regardless of which plot type is selected -- no separate Half Plot
// constant needed any more.
function contractAcres(lead: Lead): number {
  return Math.round(0.1607 * (lead.noPlots || 1) * 100) / 100;
}

// The reference document underlines the Purchaser's name+address
// specifically ("NAME of ADDRESS herein called...") -- jsPDF has no
// per-substring rich-text within a single text() call, so this renders
// the paragraph left-aligned (not justified, unlike the surrounding body
// text) specifically so the underlined portion's width can be measured
// accurately and drawn beneath it, line by line if it wraps.
function contractUnderlinedPara(doc: jsPDF, y: number, n: number, underlinedText: string, restText: string): { y: number; n: number } {
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const w = pageW - 28;
  const lineH = CONTRACT_SPACING_ROOMY.lineH;
  const fullText = underlinedText + restText;
  setContractFont(doc, 'normal');
  doc.setFontSize(10);
  doc.setTextColor(...CONTRACT_INK);
  const lines: string[] = doc.splitTextToSize(fullText, w);
  if (y + lines.length * lineH + CONTRACT_SPACING_ROOMY.paraGap > pageH - 20) {
    n++;
    y = contractNewPage(doc, n);
  }
  let remaining = underlinedText.length;
  lines.forEach((line, i) => {
    doc.text(line, 14, y + i * lineH);
    if (remaining > 0) {
      const take = Math.min(remaining, line.length);
      const uw = doc.getTextWidth(line.slice(0, take));
      doc.setDrawColor(...CONTRACT_INK);
      doc.setLineWidth(0.25);
      doc.line(14, y + i * lineH + 1, 14 + uw, y + i * lineH + 1);
      remaining -= take;
    }
  });
  return { y: y + lines.length * lineH + CONTRACT_SPACING_ROOMY.paraGap, n };
}

// A handful of paragraphs in the reference have a bold lead-in phrase
// followed by normal-weight text, or are bold in full -- same
// left-aligned, width-measured approach as contractUnderlinedPara so the
// bold/normal split lands correctly.
function contractLeadBoldPara(doc: jsPDF, y: number, n: number, boldLead: string, rest: string, dense?: boolean): { y: number; n: number } {
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const w = pageW - 28;
  const sp = dense ? CONTRACT_SPACING_TIGHT : CONTRACT_SPACING_ROOMY;
  const fullText = boldLead + rest;
  setContractFont(doc, 'normal');
  doc.setFontSize(10);
  doc.setTextColor(...CONTRACT_INK);
  const lines: string[] = doc.splitTextToSize(fullText, w);
  if (y + lines.length * sp.lineH + sp.paraGap > pageH - 20) {
    n++;
    y = contractNewPage(doc, n);
  }
  let remaining = boldLead.length;
  lines.forEach((line, i) => {
    if (remaining > 0) {
      const take = Math.min(remaining, line.length);
      const boldPart = line.slice(0, take);
      const restPart = line.slice(take);
      setContractFont(doc, 'bold');
      doc.text(boldPart, 14, y + i * sp.lineH);
      const bw = doc.getTextWidth(boldPart);
      setContractFont(doc, 'normal');
      doc.text(restPart, 14 + bw, y + i * sp.lineH);
      remaining -= take;
    } else {
      setContractFont(doc, 'normal');
      doc.text(line, 14, y + i * sp.lineH);
    }
  });
  return { y: y + lines.length * sp.lineH + sp.paraGap, n };
}

function splitContractClauses(text: string): string[] {
  return String(text || '')
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
}

// Splits a clause-text block into chunks, starting a new chunk right
// before any clause whose text begins with one of the given marker
// prefixes (e.g. '2.2 ', '3. ') -- used to force the PDF's page breaks
// onto the exact same clauses the reference document itself breaks on,
// without hardcoding page numbers that would drift if wording changes.
function splitClausesBeforeMarkers(text: string, markers: string[]): string[] {
  const clauses = splitContractClauses(text);
  const chunks: string[][] = [[]];
  clauses.forEach((c) => {
    if (markers.some((m) => c.startsWith(m))) chunks.push([]);
    chunks[chunks.length - 1].push(c);
  });
  return chunks.map((arr) => arr.join('\n\n'));
}

export type ContractSite = 'royal-palm' | 'nova-royal';

export const CONTRACT_SITES: Record<ContractSite, string> = {
  'royal-palm': 'Royal Palm Enclave',
  'nova-royal': 'Nova Royale Enclave',
};

export function contractClauseOptions(site: ContractSite, config: ContractLegalText, group = false) {
  return listContractClauseOptions(site === 'nova-royal' ? novaRoyalClauseTemplate(group) : config);
}

export async function prepareStandardContractPdf(lead: Lead, config: Config, acresOverride?: number, site: ContractSite = 'royal-palm', clauseOverrides?: ContractClauseOverrides, renderOptions?: ContractPdfRenderOptions): Promise<jsPDF> {
  let cover: string | null = null;
  try {
    cover = site === 'nova-royal'
      ? await loadImageAsDataUri('/contract-cover-nova.jpg')
      : config.contractCoverImage || (await loadImageAsDataUri('/contract-cover.jpg'));
  } catch {
    if (site === 'nova-royal') throw new Error('The Nova Royale Enclave cover could not be loaded. Please try again.');
  }
  // Client-facing contracts must carry the approved company mark.
  const wordmark = config.contractWordmarkImage || (await loadImageAsDataUri('/trulander-wordmark.png'));
  const fontBase64 = await loadContractFontBase64();
  const novaRecord = site === 'nova-royal' ? await loadNovaRoyalContractRecord() : undefined;
  return buildContractOfSalePdf(lead, config, cover, wordmark, acresOverride, fontBase64, novaRecord, undefined, clauseOverrides, renderOptions);
}

export async function prepareGroupContractPdf(input: GroupPurchaseInput, config: Config, clauseOverrides?: ContractClauseOverrides): Promise<jsPDF> {
  const group = validateGroupPurchase(input);
  const person = groupRepresentative(group);
  const lead: Lead = {
    id: '', agent: '', name: person.name, address: person.address, contact: group.contactPhone,
    date: '', plotType: 'Full Plot', noPlots: group.groups.length, unitPrice: group.agreedPrice / group.groups.length,
    paymentPlan: 'Full Payment', amtPaid: 0, grandTotal: group.agreedPrice, netTotal: group.agreedPrice,
    discount: 0, stage: '2A',
  };
  const [cover, wordmark, font, novaRecord] = await Promise.all([
    loadImageAsDataUri('/contract-cover-nova.jpg'),
    config.contractWordmarkImage || loadImageAsDataUri('/trulander-wordmark.png'),
    loadContractFontBase64(),
    loadNovaRoyalContractRecord(),
  ]);
  return buildContractOfSalePdf(lead, config, cover, wordmark, group.totalAcres, font, novaRecord, group, clauseOverrides);
}

// Public rendering takes bundled artwork and a validated estate record, never a client record.
export function buildStandardContractReadingCopy(site: ContractSite, cover: string, wordmark: string, fontBase64: string, estateRecord: SampleEstateRecord): jsPDF {
  if (!cover || !wordmark || !fontBase64) throw new Error('The standard contract artwork is unavailable.');
  const lead: Lead = {
    id: '', agent: '', name: '', address: '', contact: '', date: '',
    plotType: 'Full Plot', noPlots: 1, unitPrice: 0, grandTotal: 0, paymentPlan: 'Full Payment', amtPaid: 0, stage: '2A',
  };
  const branding = {
    quoteCompanyName: 'Trulander JSF Limited',
    contractCompanyAddress: 'Post Office Box CO 3644\nTema',
    contractCeoName: SAMPLE_VENDOR_CEO,
    ...standardSampleContractText(site, estateRecord),
  } as Config;
  return renderContractOfSalePdf(lead, branding, cover, wordmark, undefined, fontBase64, undefined, undefined, undefined, undefined, site);
}

export function buildContractOfSalePdf(lead: Lead, config: Config, coverDataUri: string | null, wordmarkDataUri: string | null, acresOverride?: number, fontBase64?: string, novaRecord?: NovaRoyalLandRecord, group?: GroupPurchase, clauseOverrides?: ContractClauseOverrides, renderOptions?: ContractPdfRenderOptions): jsPDF {
  return renderContractOfSalePdf(lead, config, coverDataUri, wordmarkDataUri, acresOverride, fontBase64, novaRecord, group, clauseOverrides, renderOptions);
}

function renderContractOfSalePdf(lead: Lead, config: Config, coverDataUri: string | null, wordmarkDataUri: string | null, acresOverride?: number, fontBase64?: string, novaRecord?: NovaRoyalLandRecord, group?: GroupPurchase, clauseOverrides?: ContractClauseOverrides, renderOptions?: ContractPdfRenderOptions, readingCopySite?: ContractSite): jsPDF {
  const readingCopy = readingCopySite !== undefined;
  const novaCover = Boolean(novaRecord) || readingCopySite === 'nova-royal';
  if (group && !novaRecord) throw new Error('Group purchase currently requires the Nova Royale legal record.');
  if ((novaCover || readingCopy) && !coverDataUri) throw new Error('The Nova Royale contract cover is required.');
  const groupPurchase = Boolean(group);
  const size = renderOptions?.standalonePlotSize;
  assertStandaloneCatalogContract({ standalonePlotSize: size, isWalkIn: !group, acres: acresOverride,
    quantity: lead.noPlots, agreedPrice: lead.grandTotal, plan: lead.paymentPlan, payment: renderOptions?.payment });

  const template = applyContractClauseOverrides(novaRecord ? novaRoyalClauseTemplate(groupPurchase) : config, clauseOverrides);
  const legal = novaRecord ? novaRoyalClauses(novaRecord, groupPurchase, group?.surveyPlanNumber, template, renderOptions?.registration?.plotId) : template;
  // Company defaults must still match the reference. Per-client edits can
  // run longer than a reference page; contractBody supplies numbered pages.
  const hasClauseEdits = Boolean(clauseOverrides && Object.keys(clauseOverrides).length);
  const doc = new jsPDF({ unit: 'mm', format: 'a4', ...(readingCopy ? { compress: true } : {}) });
  if (readingCopy) {
    publicDraftDocuments.add(doc);
    doc.setProperties({ title: 'DRAFT - ' + CONTRACT_SITES[readingCopySite] + ' Contract of Sale' });
  }
  if (fontBase64) {
    doc.addFileToVFS('SortsMillGoudy-Regular.ttf', fontBase64);
    doc.addFont('SortsMillGoudy-Regular.ttf', CONTRACT_GOUDY_FONT, 'normal');
    contractGoudyDocuments.add(doc);
  }
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const t = readingCopy ? { net: 0, grand: 0, deposit: 0, discountTotal: 0, planMonths: 0, monthlyDue: 0 } : computeLeadQuotationTotals(config, lead);
  const depositPct = t.net ? Math.round((t.deposit / t.net) * 1000) / 10 : 0;
  const planLabel = lead.paymentPlan === 'Full Payment' ? 'Outright' : lead.paymentPlan;
  if (group && (renderOptions?.payment || renderOptions?.registration)) throw new Error('The approved group contract uses a separate registration and payment layout.');
  const paymentFields = renderOptions?.payment ? contractPaymentPdfFields({ payment: renderOptions.payment }, t.grand, planLabel === 'Outright') : undefined;
  const registration = contractRegistrationPdfFields(renderOptions?.registration);
  const vendorName = (config.quoteCompanyName || 'Trulander JSF Limited').toUpperCase();
  const vendorAddress = contractAddress(config.contractCompanyAddress || 'Post Office Box CO 3644 Tema');
  const purchaserAddress = contractAddress(lead.kyc?.address || lead.address || lead.kyc?.location || '');
  const ceo = (config.contractCeoName || 'FRANK ADU PEPRAH').toUpperCase();
  const catalogPlot = catalogSalesSize(lead.plotType);
  if (catalogPlot && (!acresOverride || !Number.isFinite(acresOverride) || acresOverride <= 0 || !Number.isSafeInteger(lead.noPlots) || lead.noPlots < 1)) {
    throw new Error('Enter the verified survey acreage and whole-plot quantity before preparing the contract.');
  }
  const acres = acresOverride ?? contractAcres(lead);
  if (!Number.isFinite(acres) || acres <= 0 || (novaRecord && acres > 40.21)) {
    throw new Error(novaRecord ? 'Enter a Nova Royale contract area between zero and 40.21 acres.' : 'Contract land size must be greater than zero acres.');
  }
  // lead.noPlots is a full-plot-equivalent count -- a signed legal
  // contract needs to read "1 x Half Plot" for one half plot, not the
  // confusing "0.5 x Half Plot" (see previewGrandTotal's own comment in
  // pipelineLogic.ts).
  const qtyOfType = readingCopy ? 0 : (lead.noPlots || 1) / pricingFor(config, lead.plotType).eq;
  let n = 1;
  let extraKycPages = 0;
  let y: number;

  // ---- Page 1: cover -- the real marketing photo, unchanged ----
  if (coverDataUri) {
    try {
      doc.addImage(coverDataUri, 'JPEG', 0, 0, pageW, pageH);
      if (novaCover) drawNovaRoyalCoverBenefits(doc);
      if (readingCopy) drawContractDraftMark(doc, true);
    } catch {
      if (readingCopy) throw new Error('The standard contract cover could not be rendered.');
      if (novaRecord) throw new Error('The Nova Royale contract cover could not be rendered.');
      // Royal Palm retains its existing fallback.
    }
  }

  // ---- Page 2: title page ----
  n = 2;
  y = contractNewPage(doc, n);
  setContractFont(doc, 'bold');
  doc.setFontSize(11);
  // Match the reference title leaf's five distinct baselines. The vendor
  // address is part of the party block, not the letterhead at the foot.
  doc.text('CONTRACT OF SALES', pageW / 2, 55, { align: 'center' });
  doc.text('BETWEEN', pageW / 2, 73.6, { align: 'center' });
  doc.text(vendorName, pageW / 2, 92.2, { align: 'center' });
  centeredAddress(doc, '(' + vendorAddress + ')', 96.9, 2, pageW - 28);
  setContractFont(doc, 'normal');
  doc.text('AND', pageW / 2, 115.5, { align: 'center' });
  setContractFont(doc, 'bold');
  const purchaserName = readingCopy ? '____________________________' : String(lead.name || '').trim().toUpperCase();
  if (!purchaserName) throw new Error('Add the client name before generating the Contract of Sale.');
  let purchaserAddressY = 139;
  if (group) {
    doc.setFontSize(10.5);
    const lines = doc.splitTextToSize(purchaserName, pageW - 28) as string[];
    lines.forEach((line, index) => doc.text(line, pageW / 2, 130 + index * 4.2, { align: 'center' }));
    purchaserAddressY = Math.max(purchaserAddressY, 130 + lines.length * 4.2 + 1);
  } else {
    fitContractName(doc, purchaserName, pageW - 28);
    doc.text(purchaserName, pageW / 2, 134.1, { align: 'center' });
  }
  if (purchaserAddress || readingCopy) {
    setContractFont(doc, 'normal');
    centeredAddress(doc, '(' + (readingCopy ? '____________________________' : purchaserAddress) + ')', purchaserAddressY, 2, pageW - 28);
  }
  if (group) {
    setContractFont(doc, 'normal');
    doc.setFontSize(10.5);
    doc.text('Representing the purchasers named in the Schedule.', pageW / 2, 152, { align: 'center' });
    setContractFont(doc, 'bold');
    doc.text('THE PURCHASERS', pageW / 2, 163, { align: 'center' });
  }
  if (!wordmarkDataUri) throw new Error('The company logo is required on the Contract of Sale title page.');
  try {
    // Respect PNG or JPEG uploads and position the mark near the foot of the title page.
    const imageFormat = doc.getImageProperties(wordmarkDataUri).fileType;
    doc.addImage(wordmarkDataUri, imageFormat, pageW / 2 - 35, 229, 70, 25);
  } catch {
    throw new Error('The company logo could not be added to the contract. Upload a PNG or JPEG in Contract settings.');
  }
  setContractFont(doc, 'normal');
  doc.setFontSize(11);
  centeredAddress(doc, vendorAddress, 266, 2, pageW - 28);

  // ---- Page 3: KYC I-III ----
  n = 3;
  y = contractNewPage(doc, n);
  setContractFont(doc, 'bold');
  doc.setFontSize(11);
  doc.text('KNOW YOUR CUSTOMER AND TRANSACTION DETAILS', pageW / 2, y, { align: 'center' });
  y += 6;
  doc.setFontSize(9.5);
  doc.text('PLEASE READ CAREFULLY AND COMPLETE ALL RELEVANT SECTIONS.', pageW / 2, y, { align: 'center' });
  y += 11;
  setContractFont(doc, 'bold');
  doc.setFontSize(11);
  doc.text('I. PERSONAL DETAILS', 14, y);
  y += 9;
  setContractFont(doc, 'normal');
  doc.setFontSize(10.5);
  const k = lead.kyc || {};
  if (group) {
    function groupTableHeader() {
      setContractFont(doc, 'bold');
      doc.setFontSize(9);
      doc.text('PURCHASER NAME', 14, y);
      doc.text('GHANA CARD NUMBER', 117, y);
      y += 8;
    }
    function continueKyc() {
      extraKycPages++;
      y = contractNewPage(doc, ++n);
      setContractFont(doc, 'bold'); doc.setFontSize(11);
      doc.text('KNOW YOUR CUSTOMER (CONTINUED)', pageW / 2, y, { align: 'center' });
      y += 13;
    }
    groupTableHeader();
    for (const entry of group.groups) {
      for (const person of entry.members) {
        setContractFont(doc, 'normal'); doc.setFontSize(10);
        const lines = doc.splitTextToSize(person.name, 95) as string[];
        const rowHeight = Math.max(5.4, lines.length * 4.25 + 1.15);
        if (y + rowHeight > pageH - 26) {
          continueKyc();
          groupTableHeader();
          setContractFont(doc, 'normal'); doc.setFontSize(10);
        }
        doc.text(lines, 14, y, { lineHeightFactor: 1.2 });
        doc.setFont('helvetica', 'normal'); doc.setFontSize(10);
        doc.text(person.ghanaCard, 117, y);
        y += rowHeight;
      }
    }
    setContractFont(doc, 'normal'); doc.setFontSize(10.5);
    // The contact block and land-use controls belong together; don't leave
    // either below the border or drop fields when names wrap in the table.
    const wrapped = [
      ...(group.contactPhone ? ['Contact phone: ' + group.contactPhone] : []),
      ...(group.contactEmail ? ['Contact email: ' + group.contactEmail] : []),
      'Representative address: ' + purchaserAddress,
    ].map(value => doc.splitTextToSize(value, pageW - 28) as string[]);
    const contactHeight = wrapped.reduce((height, lines) => height + lines.length * 4.5 + 3.5, 0);
    if (y + contactHeight + 78 > pageH - 30) continueKyc();
    else y += 8;
    setContractFont(doc, 'bold'); doc.setFontSize(11);
    doc.text('II. REPRESENTATIVE CONTACT', 14, y);
    y += 8;
    setContractFont(doc, 'normal'); doc.setFontSize(10.5);
    for (const lines of wrapped) {
      lines.forEach((line, index) => doc.text(line, 14, y + 4.5 * index));
      y += lines.length * 4.5 + 3.5;
    }
    y += 6;
  } else {
    const nameLabel = 'NAME OF CLIENT: ';
    doc.text(nameLabel, 14, y);
    const nameValueX = 14 + doc.getTextWidth(nameLabel) + 1;
    fitContractName(doc, purchaserName, pageW - nameValueX - 14);
    doc.text(purchaserName, nameValueX, y);
    doc.setFontSize(10.5);
    y += 10;
    contractField(doc, 14, y, 86, 'NATIONALITY', k.nationality || '');
    contractField(doc, 108, y, 86, 'OCCUPATION', k.occupation || '');
    y += 10;
    contractField(doc, 14, y, 86, 'DATE OF BIRTH', k.dob ? fmtLongDate(k.dob) : '');
    contractField(doc, 108, y, 86, 'PHONE', lead.contact || '');
    y += 12;
    doc.text('ID TYPE:', 14, y);
    contractCheckRow(doc, 34, y, pageW, ['Voters', 'Passport', 'Ghana Card', "Driver's License"], /^(voter.?s? id|voter.?s?)$/i.test(k.idType || '') ? 'Voters' : k.idType || '');
    y += 9;
    contractField(doc, 14, y, pageW - 28, 'ID NO.', k.idNumber || '');
    y += 9;
    contractField(doc, 14, y, pageW - 28, 'ADDRESS', purchaserAddress);
    y += 9;
    contractField(doc, 14, y, 86, 'EMAIL', k.email || '');
    contractField(doc, 108, y, 86, 'LOCATION', k.location || '');
    y += 10;

    setContractFont(doc, 'bold');
    doc.setFontSize(11);
    doc.text('II. CONTACT PERSON', 14, y);
    y += 9;
    setContractFont(doc, 'normal');
    doc.setFontSize(10.5);
    contractField(doc, 14, y, pageW - 28, 'NAME', k.contactName || '');
    y += 9;
    contractField(doc, 14, y, 86, 'PHONE', k.contactPhone || '');
    contractField(doc, 108, y, 86, 'EMAIL', k.contactEmail || '');
    y += 9;
    contractField(doc, 14, y, pageW - 28, 'ADDRESS', k.contactAddress || '');
    y += 9;
    contractField(doc, 14, y, pageW - 28, 'RELATION TO CLIENT', k.contactRelation || '');
    y += 11;

  }

  setContractFont(doc, 'bold');
  doc.setFontSize(11);
  doc.text('III. LAND USAGE AND DEVELOPMENT', 14, y);
  y += 11;
  setContractFont(doc, 'normal');
  doc.setFontSize(10.5);
  contractCheckRow(doc, 14, y, pageW, ['Residential', 'Commercial'], group ? 'Residential' : k.landUsage || '');
  y += 11;
  contractField(doc, 14, y, pageW - 28, 'If commercial indicate exact usage', k.landUsageDetail || '');
  y += 19;
  doc.text('PREFERRED PACKAGE: Carefully select a package that best suits your financial plan.', 14, y);
  y += 10;
  const pkgMap: Record<string, string> = { 'Full Payment': '1. OUTRIGHT', '3 Months': '2. Three (3) Months', '6 Months': '3. Six (6) Months', '9 Months': '4. Nine (9) Months', '12 Months': '5. Twelve (12) Months' };
  contractCheckRow(doc, 14, y, pageW, ['1. OUTRIGHT', '2. Three (3) Months', '3. Six (6) Months', '4. Nine (9) Months', '5. Twelve (12) Months'], readingCopy ? '' : pkgMap[lead.paymentPlan] || '');
  doc.setFontSize(10);
  doc.text("Note: Be reminded that without any payment we can't reserve your plots", 14, pageH - 30);

  // ---- Page 4: KYC IV-VI ----
  n = 4 + extraKycPages;
  y = contractNewPage(doc, n);
  setContractFont(doc, 'bold');
  doc.setFontSize(11);
  doc.text('IV. MODE OF PAYMENT:', 14, y);
  y += 10;
  setContractFont(doc, 'normal');
  doc.setFontSize(10.5);
  y = contractCheckRow(doc, 14, y, pageW, group ? GROUP_REGISTRATION_PAYMENT_CHECKBOXES : CONTRACT_REGISTRATION_PAYMENT_CHECKBOXES, registration.paymentCheckbox) + 2;
  doc.text('All cheques should be written in the name of "' + vendorName + '"', 14, y);
  y += 10;

  setContractFont(doc, 'bold');
  doc.setFontSize(11);
  const hdLines: string[] = doc.splitTextToSize('V. HOW DID YOU HEAR ABOUT US? Please help us appreciate how you heard about ' + (config.quoteCompanyName || 'Trulander JSF Limited') + '.', pageW - 28);
  doc.text(hdLines, 14, y);
  y += hdLines.length * 5.5 + 6;
  setContractFont(doc, 'normal');
  doc.setFontSize(10.5);
  y = contractCheckRow(doc, 14, y, pageW, ['1.Facebook', '2. Instagram', '3. LinkedIn', '4. Google', '5. TikTok', '6. Website'], registration.referralCheckbox) + 2;
  y = contractCheckRow(doc, 14, y, pageW, ['7.Friends and Relatives', '8. Sales Executive'], registration.referralCheckbox) + 2;
  contractField(doc, 14, y, pageW - 28, 'Name of Sales Executive', registration.salesExecutive);
  y += 14;

  setContractFont(doc, 'bold');
  doc.setFontSize(11);
  doc.text('VI. OFFICIAL USE ONLY', 14, y);
  y += 10;
  setContractFont(doc, 'normal');
  doc.setFontSize(10.5);
  doc.text('Payment Terms: Cash', 14, y);
  contractCheckbox(doc, 52, y, '', Boolean(group));
  doc.text('Credit', 60, y);
  contractCheckbox(doc, 73, y, '', false);
  contractField(doc, 81, y, pageW - 14 - 81, 'Number of plots', readingCopy ? '' : group ? String(group.groups.length) : qtyOfType + ' x ' + (size ? CASH_PLOT_SIZES[size].pdfLabel : (catalogPlot?.pdfLabel ?? (lead.plotType || 'Full Plot'))));
  y += 10;
  contractField(doc, 14, y, 86, 'Agreed price GHS', readingCopy ? '' : contractMoney(t.grand).replace('GHS ', ''));
  contractField(doc, 108, y, 86, 'Amount paid GHS', readingCopy || group ? '' : paymentFields?.amountPaidField ?? contractMoney(lead.amtPaid).replace('GHS ', ''));
  y += 10;
  contractField(doc, 14, y, pageW - 28, 'Amount in words', '');
  y += 10;
  contractField(doc, 14, y, pageW - 28, '', paymentFields?.statusAndBalance ?? '');
  y += 10;
  const showDefaultInstallmentFields = paymentFields?.showDefaultInstallmentFields ?? true;
  contractField(doc, 14, y, 86, 'Final payment date', planLabel === 'Outright' || !showDefaultInstallmentFields ? '' : 'within ' + t.planMonths + ' months of deposit');
  contractField(doc, 108, y, 86, 'Amount due monthly: GHS', showDefaultInstallmentFields && t.monthlyDue ? contractMoney(t.monthlyDue).replace('GHS ', '') : '');
  y += 15;

  setContractFont(doc, 'bold');
  doc.setFontSize(10.5);
  doc.text('MANAGER', 14, y);
  y += 10;
  setContractFont(doc, 'normal');
  contractField(doc, 14, y, pageW - 28, 'Name', '');
  y += 10;
  contractField(doc, 14, y, pageW - 28, 'Sign.', '');
  y += 10;
  contractField(doc, 14, y, pageW - 28, 'Tel.', '');
  y += 14;
  doc.setFontSize(9.5);
  doc.text('Note: The above details shall be read of part of the terms of the Contract of Sale Document', 14, pageH - 41);

  // ---- Page 5: Contract of Sale opening + WHEREAS ----
  n = 5 + extraKycPages;
  y = contractNewPage(doc, n);
  setContractFont(doc, 'normal');
  doc.setFontSize(12);
  doc.text('CONTRACT OF SALE', pageW / 2, y, { align: 'center' });
  doc.setLineWidth(0.3);
  doc.setDrawColor(...CONTRACT_INK);
  const tw = doc.getTextWidth('CONTRACT OF SALE');
  doc.line(pageW / 2 - tw / 2, y + 1.2, pageW / 2 + tw / 2, y + 1.2);
  y += 10;
  // Party identification -- kept as four SEPARATE blocks (opening line,
  // BETWEEN, Vendor paragraph, AND, Purchaser paragraph) exactly as the
  // reference lays them out, not merged into one run-on sentence.
  ({ y, n } = contractBody(doc, y, n, 'THIS CONTRACT OF SALE (The Agreement) is made on this day of ………………………………..'));
  ({ y, n } = contractBody(doc, y, n, 'BETWEEN'));
  ({ y, n } = contractBody(doc, y, n, vendorName + ' of ' + vendorAddress + ' represented by its CEO, ' + ceo + ' (herein called "the Vendor" which expression shall where the context so requires, include its successors or assigns) on one part.'));
  ({ y, n } = contractBody(doc, y, n, 'AND'));
  ({ y, n } = contractUnderlinedPara(
    doc,
    y,
    n,
    (readingCopy ? '____________________' : String(lead.name || '').toUpperCase()) + ' of ' + (purchaserAddress || '…………………………………………..'),
    group
      ? ', acting personally and on behalf of the other purchasers named in the Schedule, herein called the Purchasers, which expression shall where the context so requires include their legal heirs, successors, successors-in-interest, executors, legal representatives and/or assigns, of the other part.'
      : ' herein called "the Purchaser", which expression shall, where the context so requires, include his legal heirs, successors, successors-in-interest, executors, legal representatives, and/or assigns) of the other part.',
  ));
  ({ y, n } = contractLeadBoldPara(doc, y, n, group ? 'The Purchasers and the Vendor are together referred to as the Parties and individually as a party.' : 'The Purchaser and the Vendor shall where the context so require be referred as "the Parties" and individually as "a party"', ''));
  setContractFont(doc, 'normal');
  doc.setFontSize(10.5);
  doc.setTextColor(...CONTRACT_INK);
  doc.text('WHEREAS;', 14, y);
  y += 8;
  ({ y, n } = contractBody(doc, y, n, (legal.contractPreamble || '').replace('{ACRES}', readingCopy ? '__________' : String(acres))));
  ({ y, n } = contractLeadBoldPara(doc, y, n, 'NOW THEREFORE,', ' in consideration of the foregoing and the terms set forth in this Agreement, the receipt and sufficiency of which is hereby acknowledged, and intending to be legally bound hereby, the Parties agree as follows:'));
  if (!hasClauseEdits) assertReferencePage(n, 5 + extraKycPages, 'The opening clauses');

  // ---- 1. Definitions and Interpretation (editable, static) ----
  // Reference document starts Section 1 on its own fresh page (page 6)
  // even though page 5 has room left -- a deliberate break in the
  // original, not natural overflow. Forced explicitly rather than relying
  // on height math, so it can never drift.
  n++;
  y = contractNewPage(doc, n);
  ({ y, n } = contractBody(doc, y, n, legal.contractDefinitions || ''));
  if (!hasClauseEdits) assertReferencePage(n, 6 + extraKycPages, 'Definitions');

  // ---- 1.3 The Transaction (dynamic, computed from this lead) ----
  // Reference also force-breaks here -- "IT IS NOW MUTUALLY agreed..." opens page 7.
  n++;
  y = contractNewPage(doc, n);
  ({ y, n } = contractBody(doc, y, n, 'IT IS NOW MUTUALLY agreed as follows:'));
  // Number clauses after selecting the payment-plan terms. An outright
  // contract has no monthly installment or monthly due date, and must not
  // leave a numbering gap where the installment clause was removed.
  const transactionClauses = group ? [
    `The consideration for the ${group.groups.length} ${group.groups.length === 1 ? "plot" : "plots"} listed in the Schedule, totaling ${acres} acres, more or less, is ${contractMoney(group.agreedPrice)}.`,
    `The Purchasers agree to pay ${contractMoney(group.agreedPrice)} as full outright payment upon execution of this Agreement.`,
    `All payments shall be made through the designated payment platforms in the name of ${vendorName} and shall be duly receipted.`,
    'Upon receipt of the full consideration, the Vendor shall allocate the plots listed in the Schedule to the Purchasers.',
    'Indentures shall be released to the Purchasers after final payment unless explicitly agreed.',
   ] : readingCopy ? [
    'The consideration for __________ Acres of land (more or less) is hereby agreed at __________.',
    'The Purchaser agrees to pay the full consideration of __________ on the execution of this contract.',
    'All Payments shall be made via the Companies designated payment platforms and shall be in the name ' + vendorName + '. All Payment shall be duly receipted.',
    'Upon receipt of the full consideration of __________, ' + (config.quoteCompanyName || 'Trulander JSF Limited') + ' shall allocate the said Land with reference above to the Purchaser.',
    'Indentures shall be released to Purchaser after final payment unless explicitly agreed.',
  ] : [
    'The consideration for ' + acres + ' Acres of land (more or less) is hereby agreed at ' + (t.discountTotal > 0 ? 'a discounted amount of ' : '') + contractMoney(t.grand) + '.',
    paymentFields?.transactionPaymentClause ?? (planLabel === 'Outright'
      ? 'The Purchaser agrees to pay the full consideration of ' + contractMoney(t.grand) + ' on the execution of this contract.'
      : 'The Purchaser agrees to pay on the execution of this contract a deposit of ' + contractMoney(t.deposit) + ' which constitutes approximately ' + depositPct + '% of the net price. The remaining balance shall be spread over ' + (CONTRACT_MONTH_WORDS[t.planMonths] || t.planMonths) + ' (' + t.planMonths + ') monthly installments.'),
    ...(planLabel === 'Outright' || !showDefaultInstallmentFields ? [] : ['Monthly installment payments of ' + contractMoney(t.monthlyDue) + ' shall be made over ' + (CONTRACT_MONTH_WORDS[t.planMonths] || t.planMonths) + ' (' + t.planMonths + ') months. The final installment shall be adjusted to settle any rounding balance.']),
    'All Payments shall be made via the Companies designated payment platforms and shall be in the name ' + vendorName + '. All Payment shall be duly receipted.',
    'Upon ' + (planLabel === 'Outright' ? 'receipt of the full consideration of ' + contractMoney(t.grand) : 'receipt of the agreed initial deposit of ' + contractMoney(t.deposit)) + ', ' + (config.quoteCompanyName || 'Trulander JSF Limited') + ' shall allocate the said Land with reference above to the Purchaser.',
    'Indentures shall be released to Purchaser after final payment unless explicitly agreed.',
    ...((paymentFields?.hasRemainingInstallments ?? (planLabel !== 'Outright')) ? ['All monthly installments shall be due on the fifth (5th) day of each month.'] : []),
  ];
  const transactionItems = ['1.3 THE TRANSACTION', ...transactionClauses.map((clause, index) => `1.3.${index + 1} ${clause}`)].join('\n\n');
  ({ y, n } = contractBody(doc, y, n, transactionItems));

  // ---- 2-6: Representations, payments/defaults/refund, governing law,
  // notices (editable, static) ----
  // Reference document's own page breaks: 2.1 (Vendor warranties)
  // continues right after 1.3 on page 7; 2.2 (Purchaser warranties)
  // force-breaks onto page 8; Section 3 onward force-breaks onto page 9.
  // Split on the clause markers themselves so this stays correct even
  // after Management edits clause wording.
  const termsChunks = splitClausesBeforeMarkers(legal.contractTerms || '', ['2.2 ', '3. ']);
  ({ y, n } = contractBody(doc, y, n, termsChunks[0] || ''));
  if (!hasClauseEdits) assertReferencePage(n, 7 + extraKycPages, 'The transaction and vendor warranties');
  if (termsChunks[1]) {
    n++;
    y = contractNewPage(doc, n);
    ({ y, n } = contractBody(doc, y, n, termsChunks[1]));
    if (!hasClauseEdits) assertReferencePage(n, 8 + extraKycPages, 'Purchaser warranties');
  }
  if (termsChunks[2]) {
    n++;
    y = contractNewPage(doc, n);
    ({ y, n } = contractBody(doc, y, n, termsChunks[2], true));
    if (!hasClauseEdits) assertReferencePage(n, 9 + extraKycPages, 'Final terms');
    y += 8;
    if (y > pageH - 24) {
      n++;
      y = contractNewPage(doc, n);
    }
    setContractFont(doc, 'bold');
    doc.setFontSize(11);
    doc.setTextColor(...CONTRACT_INK);
    doc.text(group ? '{SCHEDULE AND SIGNATURES TO FOLLOW}' : '{SIGNATURE PAGE TO FOLLOW}', pageW / 2, y, { align: 'center' });
  }
  if (group) n = drawGroupSchedule(doc, n, group);

  // ---- Signature page ----
  n++;
  y = contractNewPage(doc, n);
  const vendorX = 12.7;
  const purchaserX = 111.3;
  const witnessX = 25.4;
  const colW = 86;
  setContractFont(doc, 'bold');
  doc.setFontSize(11);
  doc.setTextColor(...CONTRACT_INK);
  const vLines: string[] = doc.splitTextToSize('SIGNED AND DELIVERED ON BEHALF OF THE VENDOR:', colW);
  const pLines: string[] = doc.splitTextToSize(group ? 'SIGNED AND DELIVERED BY OR ON BEHALF OF THE PURCHASERS:' : 'SIGNED AND DELIVERED ON BEHALF OF THE PURCHASER:', colW);
  doc.text(vLines, vendorX, 25.5);
  doc.text(pLines, purchaserX, 25.5);
  drawContractPartyName(doc, vendorName, vendorX, 39.5, colW);
  let purchaserSignatureShift = 0;
  if (group) {
    doc.setFontSize(9);
    const lines = doc.splitTextToSize(purchaserName, colW) as string[];
    lines.forEach((line, index) => doc.text(line, purchaserX, 39.5 + index * 3.85));
    setContractFont(doc, 'normal');
    doc.setFontSize(9);
    const capacity = doc.splitTextToSize('Signing personally and on behalf of the other Purchasers named in this Agreement.', colW) as string[];
    const capacityY = 41.5 + lines.length * 3.85;
    capacity.forEach((line, index) => doc.text(line, purchaserX, capacityY + index * 3.8));
    purchaserSignatureShift = Math.max(0, capacityY + (capacity.length - 1) * 3.8 + 5.5 - 58.2);
  } else {
    drawContractPartyName(doc, purchaserName, purchaserX, 39.5, colW);
  }
  setContractFont(doc, 'normal');
  doc.setFontSize(11);
  const sigRows: [string, string][] = [
    ['Sign', '............................................'],
    ['Name:', '............................................'],
    ['Designation:', '....................................'],
  ];
  sigRows.forEach(([lab, dots], index) => {
    const rowY = [58.2, 72.1, 86][index];
    doc.text(lab + ' ' + dots, vendorX, rowY);
    doc.text(lab + ' ' + dots, purchaserX, rowY + purchaserSignatureShift);
  });
  if (group) doc.setFontSize(9);
  setContractFont(doc, 'bold');
  doc.text('WITNESS:', witnessX, 109.3);
  doc.text('WITNESS:', purchaserX, 109.3);
  setContractFont(doc, 'normal');
  doc.text('In the presence of:', witnessX, 123.2);
  doc.text('In the presence of:', purchaserX, 123.2);
  sigRows.forEach(([lab, dots], index) => {
    const rowY = [132.5, 141.9, 155.8][index];
    doc.text(lab + ' ' + dots, witnessX, rowY);
    doc.text(lab + ' ' + dots, purchaserX, rowY);
  });
  if (group) {
    for (const [label, offset] of [['WITNESS 2:', 55.74], ['WITNESS 3:', 111.48]] as const) {
      setContractFont(doc, 'bold');
      doc.text(label, purchaserX, 109.3 + offset);
      setContractFont(doc, 'normal');
      doc.text('In the presence of:', purchaserX, 123.2 + offset);
      sigRows.forEach(([lab, dots], index) => doc.text(lab + ' ' + dots, purchaserX, [132.5, 141.9, 155.8][index] + offset));
    }
  }

  if ((!group && doc.getNumberOfPages() !== 10) || (group && (n < 11 || n > 14 + extraKycPages || doc.getNumberOfPages() !== n))) {
    throw new Error('The contract text no longer fits the required ten-page layout. Review the contract wording before generating it.');
  }

  return doc;
}

function drawGroupSchedule(doc: jsPDF, page: number, group: GroupPurchase): number {
  const w = doc.internal.pageSize.getWidth();
  const bottom = doc.internal.pageSize.getHeight() - 32;
  let y = 0;
  function start() {
    y = contractNewPage(doc, ++page);
    setContractFont(doc, 'bold'); doc.setFontSize(13);
    doc.text('SCHEDULE: PURCHASERS AND PLOT NUMBERS', w / 2, y, { align: 'center' });
    setContractFont(doc, 'normal'); doc.setFontSize(10);
    doc.text(`${group.groups.length} ${group.groups.length === 1 ? "plot" : "plots"}; total area ${group.totalAcres} acres, more or less`, w / 2, y + 8, { align: 'center' });
    y += 19;
    doc.setFillColor(235, 240, 247); doc.rect(14, y, w - 28, 10, 'F');
    setContractFont(doc, 'bold'); doc.setFontSize(9.5);
    doc.text('PURCHASERS / ADDRESS', 18, y + 6);
    doc.text('GHANA CARD NUMBER', 111, y + 6);
    doc.text('PLOT NUMBERS', 167, y + 6);
    y += 10;
  }
  start();
  for (const [i, row] of group.groups.entries()) {
    setContractFont(doc, 'normal'); doc.setFontSize(10);
    const names = row.members.map(member => doc.splitTextToSize(member.name, 88) as string[]);
    doc.setFontSize(9);
    const address = doc.splitTextToSize(row.address, 88) as string[];
    doc.setFont('helvetica', 'normal'); doc.setFontSize(10);
    const plotLines = doc.splitTextToSize(row.catalogSize ? row.plot + '\n' + CASH_PLOT_SIZES[row.catalogSize].pdfLabel : row.plot, 26) as string[];
    const nameHeight = names.reduce((sum, lines) => sum + 4.3 * lines.length + 1, 0);
    const height = Math.max(10 + nameHeight + 4 * address.length, 10 + 4.3 * plotLines.length);
    if (y + height > bottom) start();
    if (i % 2) { doc.setFillColor(248, 250, 253); doc.rect(14, y, w - 28, height, 'F'); }
    let inner = y + 6;
    for (const [j, lines] of names.entries()) {
      setContractFont(doc, 'normal'); doc.setFontSize(10);
      lines.forEach((line, k) => doc.text(line, 18, inner + k * 4.3));
      doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5);
      doc.text(row.members[j].ghanaCard, 111, inner);
      inner += 4.3 * lines.length + 1;
    }
    setContractFont(doc, 'normal'); doc.setFontSize(9);
    address.forEach((line, k) => doc.text(line, 18, inner + 3 + 4 * k));
    doc.setFont('helvetica', 'normal'); doc.setFontSize(10);
    plotLines.forEach((line, index) => doc.text(line, 167, y + 6 + index * 4.3));
    doc.setDrawColor(197, 207, 224); doc.setLineWidth(0.22); doc.line(14, y + height, w - 14, y + height);
    y += height;
  }
  return page;
}

export function contractFilename(clientName: string, site: ContractSite = 'royal-palm'): string {
  const sitePart = site === 'nova-royal' ? 'NovaRoyaleEnclave_' : '';
  return `ContractOfSale_${sitePart}${(clientName || 'client').replace(/\s+/g, '_')}.pdf`;
}

