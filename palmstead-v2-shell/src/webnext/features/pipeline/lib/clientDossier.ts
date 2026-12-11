import { mixedQuoteRelease } from '../../quotation/lib/mixedQuoteRelease';
import { verifyMixedQuoteOriginal } from '../../quotation/lib/mixedQuoteOriginal';
import { describePaymentStatus } from '../../payments/lib/paymentStatus';
import type { SupabaseClient } from '@supabase/supabase-js';
import { readDossierArchives, type ArchiveCandidate, type ArchiveResult, type DossierOriginal } from './clientDossierArchive';
import { privateQuotationArchiveEnabled, canUsePrivateQuotationPilot, listArchivedLeadQuotations, readArchivedLeadQuotation } from '../../quotation/lib/privateQuotationArchive';

export const DOSSIER_SECTIONS = [
  { id: 'identity', label: 'Identity and address', help: 'Client name, contact and recorded address' },
  { id: 'kyc', label: 'KYC details (sensitive)', help: 'Recorded due-diligence fields. Government ID number is masked.' },
  { id: 'plots', label: 'Plots and allocations', help: 'Plot requirements and records linked to this lead' },
  { id: 'quotations', label: 'Quotations', help: 'Exact archived quotation and Mixed proposal PDFs accessible to Management' },
  { id: 'contracts', label: 'Contracts of sale', help: 'Generation history and accessible saved contract PDFs from this record' },
  { id: 'conversations', label: 'Conversations and service dates', help: 'Shared discussion text, contact activity and visit dates; no personal notes' },
  { id: 'schedule', label: 'Follow-ups and scheduled visits', help: 'Recorded follow-up and visit dates; no payment forecasts' },
  { id: 'payments', label: 'Payments and receipts', help: 'Payment ledger and exact archived approved receipts accessible to Management' },
] as const;

export type DossierSectionId = (typeof DOSSIER_SECTIONS)[number]['id'];
export type DossierField = { label: string; value: string };
export type DossierBlock = {
  title: string;
  detail?: string;
  fields?: DossierField[];
  /** Names refer only to files verified in this dossier, never guessed paths. */
  documents?: string[];
  notices?: string[];
  sheet?: 'request' | 'plot';
};
export type DossierSection = { id: DossierSectionId; blocks: DossierBlock[] };
export type ClientDossier = { leadId: string; clientName?: string; generatedAt: Date; sections: DossierSection[]; originals: DossierOriginal[] };
type DataRow = Record<string, unknown>;
type TableSpec = { table: string; fields: string; detail: string };
type Page = { data: DataRow[] | null; count: number | null; error: unknown };

export class DossierReadError extends Error {
  constructor(message: string) { super(message); this.name = 'DossierReadError'; }
}

const MAX_ROWS = 2_500;
const PAGE_SIZE = 200;
const MAX_TEXT = 400_000;

const PLOTS: TableSpec = { table: 'plots', fields: 'site,plot_number,plot_type,status', detail: 'Plot records' };
const ALLOCATIONS: TableSpec = { table: 'allocation_requests', fields: 'status,plot_number,created_at,resolved_at,allocated_by,auth_doc_photo_path,auth_doc_uploaded_by,auth_doc_uploaded_at', detail: 'Allocation records' };
const CONTRACTS: TableSpec = { table: 'contracts', fields: 'created_at,created_by_name,voided_at', detail: 'Contract issue records' };
const GENERATIONS: TableSpec = { table: 'contract_generations', fields: 'generated_at,generated_by_name,template_version_id,version_number_snapshot,voided_at,pdf_storage_path', detail: 'Contract generation records' };
const QUOTATIONS: TableSpec = { table: 'quotation_share_links', fields: 'created_at,storage_path', detail: 'Archived quotation records' };
const MIXED_QUOTES: TableSpec = { table: 'pipeline_quotation_proposals', fields: 'created_at,original_sha256', detail: 'Mixed quotation archive' };
const CONVERSATIONS: TableSpec = { table: 'lead_conversations', fields: 'created_at,channel,body,next_action,next_action_date', detail: 'Shared conversations' };
const ACTIVITIES: TableSpec = { table: 'activity_log', fields: 'created_at,action,method,outcome,follow,call_started_at,call_ended_at', detail: 'Contact activities' };
const VISITS: TableSpec = { table: 'site_visits', fields: 'visit_date,visit_time,site,plot,status,attended,deleted_at', detail: 'Site visits' };
const PAYMENTS: TableSpec = { table: 'payments', fields: 'payment_date,amount,status,payment_method,receipt_number,reference_number,receipt_proof_path,proof_review_status', detail: 'Payment ledger' };

function unavailable(detail: string): DossierReadError {
  return new DossierReadError(`${detail} could not be read completely. No PDF was saved. Try again or choose fewer sections.`);
}

export async function readAllDossierRows(
  leadId: string,
  detail: string,
  fetchPage: (from: number, to: number) => PromiseLike<Page>,
  signal: AbortSignal,
  linkField = 'lead_id',
): Promise<DataRow[]> {
  const rows: DataRow[] = [];
  const seen = new Set<string>();
  let total: number | undefined;
  for (;;) {
    signal.throwIfAborted();
    const page = await fetchPage(rows.length, rows.length + PAGE_SIZE - 1);
    if (page.error || !Array.isArray(page.data) || typeof page.count !== 'number' || !Number.isSafeInteger(page.count) || page.count < 0) {
      throw unavailable(detail);
    }
    if (total !== undefined && total !== page.count) throw unavailable(detail);
    total = page.count;
    if (total > MAX_ROWS) {
      throw new DossierReadError(`${detail} exceeds the ${MAX_ROWS.toLocaleString('en-GB')}-record export limit. No partial PDF was saved.`);
    }
    if (rows.length + page.data.length > total) throw unavailable(detail);
    for (const row of page.data) {
      if (row[linkField] !== leadId || typeof row.id !== 'string' || seen.has(row.id)) throw unavailable(detail);
      seen.add(row.id);
      rows.push(row);
    }
    if (rows.length === total) return rows;
    // An API row cap may return less than PAGE_SIZE, but not an empty page
    // when the independently reported visible count is still higher.
    if (!page.data.length) throw unavailable(detail);
  }
}

function readLinked(db: SupabaseClient, leadId: string, spec: TableSpec, signal: AbortSignal) {
  return readAllDossierRows(leadId, spec.detail, async (from, to) => {
    const page = await db.from(spec.table).select(`id,lead_id,${spec.fields}`, { count: 'exact' })
      .eq('lead_id', leadId).order('id', { ascending: true }).range(from, to).abortSignal(signal);
    return { ...page, data: page.data as unknown as DataRow[] | null };
  }, signal);
}

async function activeStaffId(db: SupabaseClient, signal: AbortSignal) {
  signal.throwIfAborted();
  const { data: auth, error: authError } = await db.auth.getUser();
  if (authError || !auth.user) throw new DossierReadError('Sign in again before exporting a client record.');
  const { data, error } = await db.from('profiles').select('id,agent_key,role,active').eq('id', auth.user.id).abortSignal(signal).maybeSingle();
  if (error || !data || data.id !== auth.user.id || data.active !== true || !['manager', 'agent'].includes(data.role)
    || typeof data.agent_key !== 'string' || !data.agent_key || data.agent_key === 'company') {
    throw new DossierReadError('An active staff account is required to export a client record.');
  }
  return { id: auth.user.id, key: data.agent_key as string, role: data.role as 'agent' | 'manager' };
}

async function readLead(
  db: SupabaseClient, leadId: string, fields: string, staff: Awaited<ReturnType<typeof activeStaffId>>, signal: AbortSignal,
): Promise<DataRow> {
  let query = db.from('leads').select(fields).eq('id', leadId).is('deleted_at', null);
  if (staff.role !== 'manager') query = query.eq('agent_key', staff.key);
  const { data, error } = await query.abortSignal(signal).maybeSingle();
  const row = data as unknown as DataRow | null;
  if (error || row?.id !== leadId) throw new DossierReadError('This client record is no longer available to your account.');
  return row;
}


function requireLeadScope(lead: DataRow, staff: Awaited<ReturnType<typeof activeStaffId>>) {
  if (typeof lead.agent_key !== 'string' || !lead.agent_key) {
    throw new DossierReadError('This client record has no confirmed workspace. No PDF was saved.');
  }
  if (staff.role !== 'manager' && lead.agent_key !== staff.key) {
    throw new DossierReadError(lead.agent_key === 'company'
      ? 'Management controls PDF exports of shared company leads.'
      : 'This client record is not in your own Pipeline. No PDF was saved.');
  }
}

function readReceiptLinks(db: SupabaseClient, paymentId: string, signal: AbortSignal) {
  return readAllDossierRows(paymentId, 'Archived receipt records', async (from, to) => {
    const page = await db.from('receipt_share_links').select('id,payment_id,created_at,storage_path', { count: 'exact' })
      .eq('payment_id', paymentId).order('id', { ascending: true }).range(from, to).abortSignal(signal);
    return { ...page, data: page.data as unknown as DataRow[] | null };
  }, signal, 'payment_id');
}

const KYC_FIELDS: Array<[string, string]> = [
  ['Address', 'address'], ['Email', 'email'], ['Location', 'location'], ['Nationality', 'nationality'],
  ['Occupation', 'occupation'], ['Date of birth', 'dob'], ['ID type', 'idType'], ['Land use', 'landUsage'],
  ['Land use details', 'landUsageDetail'], ['Contact person', 'contactName'], ['Contact relationship', 'contactRelation'],
  ['Contact phone', 'contactPhone'], ['Contact email', 'contactEmail'], ['Contact address', 'contactAddress'],
];

function recordedKyc(raw: unknown): DataRow {
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as DataRow : {};
}

function safeKycId(raw: unknown) {
  const text = value(raw)?.replace(/[^a-z0-9]/gi, '');
  return text ? (text.length > 4 ? `•••• ${text.slice(-4)}` : 'Recorded (hidden)') : undefined;
}

function kycSnapshot(raw: unknown) {
  const kyc = recordedKyc(raw);
  return JSON.stringify([...KYC_FIELDS.map(([, key]) => value(kyc[key]) ?? null), value(kyc.idNumber) ?? null]);
}

function approvedReceipt(row: DataRow) {
  return row.status === 'approved' && value(row.receipt_number) !== undefined;
}

function archived(result?: ArchiveResult): Pick<DossierBlock, 'documents' | 'notices'> {
  if (!result) return {};
  return result.kind === 'included'
    ? { documents: [result.file.filename] }
    : { notices: [`Access unavailable. ${result.explanation}`] };
}

function value(raw: unknown): string | undefined {
  if (typeof raw === 'number' && Number.isFinite(raw)) return String(raw);
  return typeof raw === 'string' && raw.trim() ? raw.trim() : undefined;
}

function amount(raw: unknown): number | undefined {
  const text = value(raw);
  if (!text || !/^[+-]?\d+(\.\d+)?$/.test(text)) return undefined;
  const n = Number(text);
  return Number.isFinite(n) ? n : undefined;
}

function money(raw: unknown): string | undefined {
  const n = amount(raw);
  return n === undefined ? undefined : `GHS ${n.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function date(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || !raw) return undefined;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const time = new Date(raw);
  if (!Number.isFinite(time.getTime())) return undefined;
  return `${new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Accra', dateStyle: 'medium', timeStyle: 'short' }).format(time)} GMT`;
}

function fieldValues(entries: Array<[string, unknown]>, includeMissing = false): DossierField[] {
  return entries.flatMap(([label, raw]) => {
    const text = value(raw);
    return text === undefined && !includeMissing ? [] : [{ label, value: text ?? 'Not recorded' }];
  });
}

/** The register stores full-plot equivalents, not a count of half-plot units.
 * Missing/conflicting data stays unknown rather than silently assuming one plot. */
function plotQuantity(lead: DataRow) {
  const type = value(lead.plot_type);
  const recorded = amount(lead.no_plots);
  if (!type || recorded === undefined || recorded <= 0) return undefined;
  if (type !== 'Full Plot' && type !== 'Half Plot') return undefined;
  const count = recorded / (type === 'Half Plot' ? 0.5 : 1);
  if (!Number.isSafeInteger(count)) return undefined;
  return `${count} ${type.toLowerCase()}${count === 1 ? '' : 's'}`;
}

function fields(entries: Array<[string, unknown]>): string {
  return entries.map(([label, raw]) => `${label}: ${value(raw) ?? 'Not recorded'}`).join('\n');
}

const noRows = (what: string): DossierBlock => ({ title: `No ${what} visible for this account and client record` });
const ascending = (rows: DataRow[], key: string) => [...rows].sort((a, b) =>
  String(a[key] ?? '').localeCompare(String(b[key] ?? '')) || String(a.id).localeCompare(String(b.id)));

/** Confirmation writes comma-separated plot references and exact lead ownership.
 * Never present offered/suggested plots or an ambiguous match as approved. */
function confirmedPlots(row: DataRow, linkedPlots: DataRow[]): DataRow[] {
  const references = value(row.plot_number)?.split(',').map((ref) => ref.trim().toLowerCase()).filter(Boolean) ?? [];
  if (row.status !== 'Allocated' || !references.length || new Set(references).size !== references.length) return [];
  const confirmed: DataRow[] = [];
  for (const reference of references) {
    const matches = linkedPlots.filter((plot) => value(plot.plot_number)?.toLowerCase() === reference);
    if (matches.length !== 1 || matches[0].status !== 'Allocated') return [];
    confirmed.push(matches[0]);
  }
  return confirmed;
}

function visitStatus(row: DataRow): unknown {
  if (row.deleted_at) return 'Canceled';
  if (row.attended === true) return 'Attended';
  if (row.attended === false) return 'Did not attend';
  return row.status;
}

function visitBlocks(visits: DataRow[]): DossierBlock[] {
  return ascending(visits, 'visit_date').map((row) => ({
    title: `Site visit | ${date(row.visit_date) ?? 'Date not recorded'}${value(row.visit_time) ? ` at ${value(row.visit_time)}` : ''}`,
    detail: fields([['Site', row.site], ['Plot', row.plot],
      ['Status', visitStatus(row)]]),
  }));
}

export async function prepareClientDossier(db: SupabaseClient, leadId: string, selected: DossierSectionId[], signal: AbortSignal) {
  const sections = new Set(selected);
  if (!leadId || !sections.size || !selected.every((id) => DOSSIER_SECTIONS.some((section) => section.id === id))) {
    throw new DossierReadError('Select at least one section for this client record.');
  }
  const staff = await activeStaffId(db, signal);
  const columns = new Set(['id', 'agent_key']);
  const addColumns = (fields: string[]) => { for (const field of fields) columns.add(field); };
  if (sections.has('identity')) addColumns(['name', 'contact', 'address', 'client_no', 'date_added', 'plot_type', 'no_plots']);
  if (sections.has('kyc')) addColumns(['kyc']);
  if (sections.has('plots')) addColumns(['plot_type', 'no_plots']);
  if (sections.has('payments')) addColumns(['grand_total', 'amt_paid']);
  if (sections.has('schedule')) addColumns(['next_action', 'next_action_date']);
  const projection = [...columns].join(',');
  const lead = await readLead(db, leadId, projection, staff, signal);
  requireLeadScope(lead, staff);

  const mayReadQuotations = sections.has('quotations') && staff.role === 'manager';
  const readMixedInventory = () => mayReadQuotations && mixedQuoteRelease.visible
    ? readLinked(db, leadId, MIXED_QUOTES, signal) : Promise.resolve([]);
  const usePrivateQuotations = mayReadQuotations && privateQuotationArchiveEnabled
    && await canUsePrivateQuotationPilot(db, leadId, signal).catch(() => {
      signal.throwIfAborted();
      throw new DossierReadError('Quotation access could not be verified. No PDF was saved. Retry or deselect Quotations.');
    });
  const readPrivateQuoteInventory = () => listArchivedLeadQuotations(db, leadId, signal).catch(() => {
    signal.throwIfAborted();
    throw new DossierReadError('The quotation archive could not be verified. No PDF was saved. Retry or deselect Quotations.');
  });
  const [plots, allocations, contracts, generations, conversations, activity, visits, payments, archivedQuotes, privateQuotes, mixedQuotes] = await Promise.all([
    sections.has('plots') ? readLinked(db, leadId, PLOTS, signal) : [],
    sections.has('plots') ? readLinked(db, leadId, ALLOCATIONS, signal) : [],
    sections.has('contracts') ? readLinked(db, leadId, CONTRACTS, signal) : [],
    sections.has('contracts') ? readLinked(db, leadId, GENERATIONS, signal) : [],
    sections.has('conversations') ? readLinked(db, leadId, CONVERSATIONS, signal) : [],
    sections.has('conversations') ? readLinked(db, leadId, ACTIVITIES, signal) : [],
    sections.has('conversations') || sections.has('schedule') ? readLinked(db, leadId, VISITS, signal) : [],
    sections.has('payments') ? readLinked(db, leadId, PAYMENTS, signal) : [],
    mayReadQuotations && !usePrivateQuotations ? readLinked(db, leadId, QUOTATIONS, signal) : [],
    usePrivateQuotations ? readPrivateQuoteInventory() : [],
    readMixedInventory(),
  ]);
  const numberedPayments = staff.role === 'manager' ? ascending(payments.filter(approvedReceipt), 'payment_date') : [];
  const rowCount = [plots, allocations, contracts, generations, conversations, activity, visits, payments, archivedQuotes, privateQuotes, mixedQuotes]
    .reduce((total, rows) => total + rows.length, 0);
  if (rowCount > MAX_ROWS) throw new DossierReadError('The selected record exceeds the export limit. Choose fewer sections.');
  // Receipt queries are authorized only for Management in this export. No
  // relationship may be inferred from client name, phone or receipt number alone.
  if (staff.role === 'manager' && numberedPayments.length > 100) {
    throw new DossierReadError('The selected ledger has more than 100 numbered receipts. Uncheck Payments and receipts and retry.');
  }
  const receiptLinks = new Map<string, DataRow[]>();
  async function fillReceipts(target: Map<string, DataRow[]>, source: DataRow[]) {
    let archiveRows = 0;
    for (let i = 0; i < source.length; i += 4) {
      await Promise.all(source.slice(i, i + 4).map(async (row) => {
        const links = await readReceiptLinks(db, String(row.id), signal);
        archiveRows += links.length;
        if (archiveRows + rowCount > MAX_ROWS) throw new DossierReadError('The selected record exceeds the export limit. Choose fewer sections.');
        target.set(String(row.id), links);
      }));
    }
  }
  if (staff.role === 'manager') await fillReceipts(receiptLinks, numberedPayments);

  const candidates: ArchiveCandidate[] = [];
  const generationIndexes = new Map<string, number>();
  const quoteIndexes = new Map<string, number>();
  const receiptIndexes = new Map<string, number>();
  const allocationIndexes = new Map<string, number>();
  for (const generation of ascending(generations, 'generated_at')) {
    if (generation.voided_at || generation.pdf_storage_path == null) continue;
    generationIndexes.set(String(generation.id), candidates.length);
    candidates.push({ kind: 'contract', parentId: leadId, path: generation.pdf_storage_path,
      templateVersionId: generation.template_version_id, identifier: String(generation.id), recordedAt: date(generation.generated_at) });
  }
  for (const quotation of ascending(archivedQuotes, 'created_at')) {
    quoteIndexes.set(String(quotation.id), candidates.length);
    candidates.push({ kind: 'quotation', parentId: leadId, path: quotation.storage_path,
      identifier: String(quotation.id), recordedAt: date(quotation.created_at) });
  }
  for (const request of ascending(allocations, 'created_at')) {
    if (!confirmedPlots(request, plots).length || !value(request.auth_doc_photo_path)) continue;
    allocationIndexes.set(String(request.id), candidates.length);
    candidates.push({ kind: 'allocationProof', parentId: String(request.id), path: request.auth_doc_photo_path,
      archiveOwnerKey: request.auth_doc_uploaded_by, identifier: String(request.id), recordedAt: date(request.auth_doc_uploaded_at) });
  }
  for (const payment of numberedPayments) {
    for (const receipt of ascending(receiptLinks.get(String(payment.id)) ?? [], 'created_at')) {
      if (receiptIndexes.has(String(receipt.id))) throw new DossierReadError('An archived receipt has conflicting records. No PDF was saved.');
      receiptIndexes.set(String(receipt.id), candidates.length);
      candidates.push({ kind: 'receipt', parentId: String(payment.id), path: receipt.storage_path,
        receiptNumber: value(payment.receipt_number), identifier: value(payment.receipt_number)!, recordedAt: date(receipt.created_at) });
    }
  }
  const archive = await readDossierArchives(db, candidates, signal);
  const originals = archive.results.flatMap((item) => item.kind === 'included' ? [item.file] : []);
  if (originals.length + privateQuotes.length + mixedQuotes.length > 40
    || originals.reduce((sum, file) => sum + file.bytes.byteLength, 0)
      + privateQuotes.reduce((sum, entry) => sum + entry.byteLength, 0) > 24 * 1024 * 1024) {
    throw new DossierReadError('The selected original documents exceed the export limit. Choose fewer sections.');
  }
  const privateQuoteBlocks: DossierBlock[] = [];
  for (const entry of privateQuotes) {
    // Exact immutable lead + archive ID, digest and metadata are verified on read.
    const original = await readArchivedLeadQuotation(db, entry, signal).catch(() => {
      signal.throwIfAborted();
      throw new DossierReadError('An archived quotation version could not be verified. No PDF was saved. Retry or deselect Quotations.');
    });
    originals.push({ kind: 'quotation', identifier: String(entry.version), filename: original.filename,
      mediaType: 'application/pdf', bytes: original.bytes, recordedAt: date(entry.archivedAt) });
    privateQuoteBlocks.push({ title: `Saved quotation · version ${entry.version}`, documents: [original.filename] });
  }
  const mixedQuoteBlocks: DossierBlock[] = [];
  let originalBytes=originals.reduce((sum,file)=>sum+file.bytes.byteLength,0);
  for (const row of ascending(mixedQuotes,'created_at')) {
    signal.throwIfAborted();
    const id=String(row.id);
    if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id) ||
        typeof row.original_sha256!=='string' || !/^[0-9a-f]{64}$/.test(row.original_sha256)) throw unavailable(MIXED_QUOTES.detail);
    const {data,error}=await db.from(MIXED_QUOTES.table).select('id,lead_id,original_pdf,original_sha256')
      .eq('id',id).eq('lead_id',leadId).abortSignal(signal).maybeSingle();
    if(error||data?.id!==id||data.lead_id!==leadId||data.original_sha256!==row.original_sha256) throw unavailable(MIXED_QUOTES.detail);
    const bytes=new Uint8Array(await verifyMixedQuoteOriginal(data.original_pdf,row.original_sha256).catch(()=>{
      signal.throwIfAborted();
      throw unavailable(MIXED_QUOTES.detail);
    }));
    originalBytes+=bytes.byteLength;
    if(originalBytes>24*1024*1024)throw new DossierReadError('The selected original documents exceed the export limit. Choose fewer sections.');
    const filename='Mixed-Quotation-'+id+'.pdf';
    originals.push({kind:'quotation',identifier:id,filename,mediaType:'application/pdf',bytes,recordedAt:date(row.created_at)});
    mixedQuoteBlocks.push({title:'Saved Mixed quotation proposal',detail:'Proposal only; does not change the deal balance.',documents:[filename]});
  }
  const at = (indexes: Map<string, number>, id: unknown) => {
    const index = indexes.get(String(id));
    return index === undefined ? undefined : archive.results[index];
  };
  const build: Record<DossierSectionId, () => DossierBlock[]> = {
    identity: () => [{ title: 'Client profile', fields: [
      ...fieldValues([['Telephone', lead.contact], ['Plots requested', plotQuantity(lead)]], true),
      ...fieldValues([['Client number', lead.client_no], ['Address', lead.address], ['Client since', date(lead.date_added)],
        ...(!plotQuantity(lead) ? [['Recorded plot type', lead.plot_type], ['Recorded full-plot equivalents', lead.no_plots]] as Array<[string, unknown]> : [])]),
    ] }],
    kyc: () => {
      const kyc = recordedKyc(lead.kyc);
      return [{ title: 'Recorded due-diligence details',
        detail: 'Government ID numbers are masked; identity-document images are excluded.',
        fields: fieldValues([...KYC_FIELDS.map(([label, key]): [string, unknown] => [label, kyc[key]]), ['ID number', safeKycId(kyc.idNumber)]]) }];
    },
    plots: () => {
      const covered = new Set<string>();
      const requests = ascending(allocations, 'created_at').map((row): DossierBlock => {
        const confirmed = confirmedPlots(row, plots);
        confirmed.forEach((plot) => covered.add(String(plot.id)));
        const descriptor = (plot: DataRow) => [value(plot.plot_type), value(plot.site)].filter(Boolean).join(' / ');
        return {
          title: 'Allocation request', sheet: 'request',
          fields: [
            ...fieldValues([['Recorded status', row.status], [confirmed.length ? 'Approved plot' : 'Recorded plot reference', row.plot_number],
              ['Requested', date(row.created_at)], ['Resolved', date(row.resolved_at)], ['Allocated by', row.allocated_by]], true),
            ...fieldValues(confirmed.map((plot) => [`Plot ${value(plot.plot_number)} - details`, descriptor(plot)])),
          ],
          ...archived(at(allocationIndexes, row.id)),
          ...(!allocationIndexes.has(String(row.id)) && row.status === 'Allocated' ? {
            notices: [confirmed.length ? 'No exact authorization scan is linked.' : 'Current approved plot could not be corroborated against the linked register.'],
          } : {}),
        };
      });
      const otherPlots = ascending(plots, 'plot_number').filter((plot) => !covered.has(String(plot.id)));
      return [
        ...(requests.length ? requests : [noRows('allocation requests')]),
        ...otherPlots.map((row): DossierBlock => ({
          title: 'Linked plot register entry', sheet: 'plot',
          fields: fieldValues([['Plot number', row.plot_number], ['Site', row.site], ['Type', row.plot_type], ['Register status', row.status]], true),
        })),
        ...(!plots.length ? [noRows('linked plots')] : []),
      ];
    },
    quotations: () => {
      if(staff.role!=='manager')return [{ title:'Access unavailable', detail:'Only Management can retrieve archived quotation PDFs in this export.' }];
      const issued=privateQuoteBlocks.length?privateQuoteBlocks:ascending(archivedQuotes,'created_at').map(row=>({
        title:'Quotation original',...archived(at(quoteIndexes,row.id)),
      }));
      const quoted=[...issued,...mixedQuoteBlocks];
      return quoted.length?quoted:[{title:'No exact quotation archive found',detail:'No original quotation is linked to this client record.'}];
    },
    contracts: () => {
      const visible = ascending(generations, 'generated_at').filter((row) => !row.voided_at);
      return visible.length ? visible.map((row) => {
        const result = at(generationIndexes, row.id);
        return result ? { title: 'Contract original', ...archived(result) }
          : { title: 'Contract original unavailable', detail: 'No saved original is linked to this generation.' };
      }) : [{ title: 'No contract original available',
        detail: contracts.some((row) => !row.voided_at) ? 'An issue record exists, but no saved original is linked.' : undefined }];
    },
    conversations: () => [
      { title: 'Shared conversation history', detail: 'Dates are recording times; they do not independently verify that a call connected. Personal notes and earlier unstructured lead notes are excluded.' },
      ...(conversations.length ? ascending(conversations, 'created_at').map((row) => ({ title: `${value(row.channel) ?? 'Conversation'} | recorded ${date(row.created_at) ?? 'date not recorded'}`,
        detail: [value(row.body), value(row.next_action) ? `Follow-up: ${value(row.next_action)}` : '', date(row.next_action_date) ? `Follow-up due: ${date(row.next_action_date)}` : '']
          .filter(Boolean).join('\n') })) : [noRows('shared conversations')]),
      ...(activity.length ? ascending(activity, 'created_at').map((row) => ({ title: `Activity | ${date(row.created_at) ?? 'Date not recorded'}`,
        detail: fields([['Action', row.action], ['Method', row.method], ['Recorded outcome', row.outcome], ['Follow-up', date(row.follow)],
          ...(row.call_started_at && row.call_ended_at
            ? [['Staff-reported call start', date(row.call_started_at)], ['Staff-reported call end', date(row.call_ended_at)]] as Array<[string, unknown]>
            : [])]) })) : [noRows('structured activity records')]),
      ...(visits.length ? visitBlocks(visits) : [noRows('site visits')]),
    ],
    schedule: () => [
      { title: 'Recorded follow-up', detail: fields([['Next action', lead.next_action], ['Due', date(lead.next_action_date)]]) },
      ...(visits.length ? visitBlocks(visits) : [noRows('site visits')]),
      { title: 'Payment forecasts not included', detail: 'Refer to the signed agreement for payment terms.' },
    ],
    payments: () => payments.length ? ascending(payments, 'payment_date').map((row) => {
      const links = ascending(receiptLinks.get(String(row.id)) ?? [], 'created_at');
      const receipt = row.status === 'approved' ? value(row.receipt_number) : undefined;
      const results = links.map((link) => archived(at(receiptIndexes, link.id)));
      return {
        title: receipt ? `Receipt ${receipt}` : 'Payment record',
        fields: fieldValues([['Payment date', date(row.payment_date)], ['Amount', money(row.amount)],
          ['Method', row.payment_method], ['Status', describePaymentStatus(row.status).label], ['Transaction reference', row.reference_number],
          ['Original client proof', row.receipt_proof_path ? 'Attached in private client record' : 'Not attached (legacy or pending)'],
          ['Evidence review', row.proof_review_status]], true),
        documents: results.flatMap((item) => item.documents ?? []),
        notices: [
          ...results.flatMap((item) => item.notices ?? []),
          ...(value(row.receipt_proof_path) ? ['Open the original client proof separately from the client Payments page; private files are not embedded in this export.'] : []),
          ...(approvedReceipt(row) ? staff.role !== 'manager' ? ['Only Management can retrieve archived receipt PDFs.']
            : !links.length ? ['No exact receipt archive found for this payment.'] : [] : ['No issued receipt is recorded for this payment.']),
        ],
      };
    }) : [noRows('payments')],

  };

  const dossier: ClientDossier = {
    leadId,
    clientName: sections.has('identity') ? value(lead.name) : undefined,
    generatedAt: new Date(),
    sections: DOSSIER_SECTIONS.filter(({ id }) => sections.has(id)).map(({ id }) => ({ id, blocks: build[id]() })),
    originals,
  };
  if (dossier.sections.flatMap((section) => section.blocks).reduce((sum, block) => sum + block.title.length + (block.detail?.length ?? 0)
    + (block.fields ?? []).reduce((length, field) => length + field.label.length + field.value.length, 0)
    + (block.notices ?? []).reduce((length, notice) => length + notice.length, 0), dossier.clientName?.length ?? 0) > MAX_TEXT) {
    throw new DossierReadError('The selected text is too large for one export. No partial PDF was saved. Choose fewer sections.');
  }

  return {
    dossier,
    verifyBeforeDownload: async () => {
      const currentStaff = await activeStaffId(db, signal);
      if (currentStaff.id !== staff.id || currentStaff.role !== staff.role || currentStaff.key !== staff.key) {
        throw new DossierReadError('The signed-in account or its access changed. No PDF was saved.');
      }
      const latestLead = await readLead(db, leadId, projection, currentStaff, signal);
      requireLeadScope(latestLead, currentStaff);
      if ([...columns].some((key) => key === 'kyc' ? kycSnapshot(lead.kyc) !== kycSnapshot(latestLead.kyc) : lead[key] !== latestLead[key])) {
        throw new DossierReadError('The client record changed while preparing the PDF. Please try again.');
      }
      const currentGenerations = sections.has('contracts') ? await readLinked(db, leadId, GENERATIONS, signal) : [];
      const currentQuotes = mayReadQuotations && !usePrivateQuotations ? await readLinked(db, leadId, QUOTATIONS, signal) : [];
      if (usePrivateQuotations) {
        const currentVersions = await readPrivateQuoteInventory();
        if (currentVersions.length !== privateQuotes.length || currentVersions.some((entry, i) => {
          const before = privateQuotes[i];
          return entry.archiveId !== before.archiveId || entry.version !== before.version || entry.sha256 !== before.sha256
            || entry.archivedAt !== before.archivedAt || entry.leadVersion !== before.leadVersion || entry.byteLength !== before.byteLength;
        })) {
          throw new DossierReadError('The quotation archive changed while preparing the PDF. Please try again.');
        }
      }
      const currentPayments = sections.has('payments') ? await readLinked(db, leadId, PAYMENTS, signal) : [];
      const currentMixedQuotes=await readMixedInventory();
      const currentAllocations = sections.has('plots') ? await readLinked(db, leadId, ALLOCATIONS, signal) : [];
      const currentPlots = sections.has('plots') ? await readLinked(db, leadId, PLOTS, signal) : [];
      const latestLinks = new Map<string, DataRow[]>();
      const same = (oldRows: DataRow[], newRows: DataRow[], keys: string[]) =>
        oldRows.length === newRows.length && oldRows.every((row, i) => keys.every((key) => row[key] === newRows[i][key]));
      if (!same(generations, currentGenerations, ['id', 'voided_at', 'pdf_storage_path', 'template_version_id', 'version_number_snapshot'])
        || !same(archivedQuotes, currentQuotes, ['id', 'created_at', 'storage_path'])
        || !same(mixedQuotes,currentMixedQuotes,['id','lead_id','created_at','original_sha256'])
        || !same(payments, currentPayments, ['id', 'payment_date', 'amount', 'status', 'payment_method', 'receipt_number', 'receipt_proof_path'])
        || !same(allocations, currentAllocations, ['id', 'status', 'plot_number', 'created_at', 'resolved_at', 'allocated_by', 'auth_doc_photo_path', 'auth_doc_uploaded_by', 'auth_doc_uploaded_at'])
        || !same(plots, currentPlots, ['id', 'site', 'plot_number', 'plot_type', 'status'])) {
        throw new DossierReadError('The document or payment records changed while preparing the PDF. Please try again.');
      }
      if (staff.role === 'manager') await fillReceipts(latestLinks, numberedPayments);
      if ([...receiptLinks].some(([id, original]) => !same(original, latestLinks.get(id) ?? [], ['id', 'payment_id', 'storage_path', 'created_at']))) {
        throw new DossierReadError('The receipt archive changed while preparing the PDF. Please try again.');
      }
      await archive.verify();
      const finalStaff = await activeStaffId(db, signal);
      if (finalStaff.id !== staff.id || finalStaff.role !== staff.role || finalStaff.key !== staff.key) {
        throw new DossierReadError('The signed-in account or its access changed. No PDF was saved.');
      }
      const finalLead = await readLead(db, leadId, 'id,agent_key', finalStaff, signal);
      requireLeadScope(finalLead, finalStaff);
      if (finalLead.agent_key !== lead.agent_key) {
        throw new DossierReadError('The client record changed workspaces. No PDF was saved.');
      }
      signal.throwIfAborted();
    },
  };
}

