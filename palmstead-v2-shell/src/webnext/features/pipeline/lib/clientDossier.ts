import type { SupabaseClient } from '@supabase/supabase-js';
import { readDossierArchives, type ArchiveCandidate, type ArchiveResult, type DossierOriginal } from './clientDossierArchive';

export const DOSSIER_SECTIONS = [
  { id: 'identity', label: 'Identity and address', help: 'Client name, contact and recorded address' },
  { id: 'kyc', label: 'KYC details (sensitive)', help: 'Recorded due-diligence fields. Government ID number is masked.' },
  { id: 'plots', label: 'Plots and allocations', help: 'Plot requirements and records linked to this lead' },
  { id: 'quotations', label: 'Quotations', help: 'Current terms and any exact archived quotation accessible to Management' },
  { id: 'contracts', label: 'Contracts of sale', help: 'Generation history and accessible saved contract PDFs from this record' },
  { id: 'conversations', label: 'Conversations and service dates', help: 'Shared discussion text, contact activity and visit dates; no personal notes' },
  { id: 'schedule', label: 'Follow-ups and scheduled visits', help: 'Recorded follow-up and visit dates; no payment forecasts' },
  { id: 'payments', label: 'Payments and receipts', help: 'Payment ledger and exact archived approved receipts accessible to Management' },
] as const;

export type DossierSectionId = (typeof DOSSIER_SECTIONS)[number]['id'];
export type DossierBlock = { title: string; detail?: string };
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
const ALLOCATIONS: TableSpec = { table: 'allocation_requests', fields: 'status,plot_number,created_at,resolved_at', detail: 'Allocation records' };
const CONTRACTS: TableSpec = { table: 'contracts', fields: 'created_at,created_by_name,voided_at', detail: 'Contract issue records' };
const GENERATIONS: TableSpec = { table: 'contract_generations', fields: 'generated_at,generated_by_name,template_version_id,version_number_snapshot,voided_at,pdf_storage_path', detail: 'Contract generation records' };
const QUOTATIONS: TableSpec = { table: 'quotation_share_links', fields: 'created_at,storage_path', detail: 'Archived quotation records' };
const CONVERSATIONS: TableSpec = { table: 'lead_conversations', fields: 'created_at,channel,body,next_action,next_action_date', detail: 'Shared conversations' };
const ACTIVITIES: TableSpec = { table: 'activity_log', fields: 'created_at,action,method,outcome,follow,call_started_at,call_ended_at', detail: 'Contact activities' };
const VISITS: TableSpec = { table: 'site_visits', fields: 'visit_date,visit_time,site,plot,status,attended,deleted_at', detail: 'Site visits' };
const PAYMENTS: TableSpec = { table: 'payments', fields: 'payment_date,amount,status,payment_method,receipt_number', detail: 'Payment ledger' };

const CURRENT_TERMS = ['plot_type', 'no_plots', 'unit_price', 'discount', 'net_total', 'grand_total', 'payment_plan', 'deposit_target'];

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

function archiveInventory(result: ArchiveResult): string {
  return result.kind === 'included'
    ? `Original included as ${result.file.filename}; page copy follows the summary.`
    : `Access unavailable. ${result.explanation}`;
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

function fields(entries: Array<[string, unknown]>): string {
  return entries.map(([label, raw]) => `${label}: ${value(raw) ?? 'Not recorded'}`).join('\n');
}

const noRows = (what: string): DossierBlock => ({ title: `No ${what} visible for this account and client record` });
const ascending = (rows: DataRow[], key: string) => [...rows].sort((a, b) =>
  String(a[key] ?? '').localeCompare(String(b[key] ?? '')) || String(a.id).localeCompare(String(b.id)));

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
  if (sections.has('identity')) addColumns(['name', 'contact', 'address', 'client_no', 'date_added']);
  if (sections.has('kyc')) addColumns(['kyc']);
  if (sections.has('plots')) addColumns(['plot_type', 'no_plots']);
  if (sections.has('quotations')) addColumns(CURRENT_TERMS);
  if (sections.has('payments')) addColumns(['grand_total', 'amt_paid']);
  if (sections.has('schedule')) addColumns(['next_action', 'next_action_date']);
  const projection = [...columns].join(',');
  const lead = await readLead(db, leadId, projection, staff, signal);
  requireLeadScope(lead, staff);

  const [plots, allocations, contracts, generations, conversations, activity, visits, payments, archivedQuotes] = await Promise.all([
    sections.has('plots') ? readLinked(db, leadId, PLOTS, signal) : [],
    sections.has('plots') ? readLinked(db, leadId, ALLOCATIONS, signal) : [],
    sections.has('contracts') ? readLinked(db, leadId, CONTRACTS, signal) : [],
    sections.has('contracts') ? readLinked(db, leadId, GENERATIONS, signal) : [],
    sections.has('conversations') ? readLinked(db, leadId, CONVERSATIONS, signal) : [],
    sections.has('conversations') ? readLinked(db, leadId, ACTIVITIES, signal) : [],
    sections.has('conversations') || sections.has('schedule') ? readLinked(db, leadId, VISITS, signal) : [],
    sections.has('payments') ? readLinked(db, leadId, PAYMENTS, signal) : [],
    sections.has('quotations') && staff.role === 'manager' ? readLinked(db, leadId, QUOTATIONS, signal) : [],
  ]);
  const numberedPayments = staff.role === 'manager' ? ascending(payments.filter(approvedReceipt), 'payment_date') : [];
  const rowCount = [plots, allocations, contracts, generations, conversations, activity, visits, payments, archivedQuotes]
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
  for (const payment of numberedPayments) {
    for (const receipt of ascending(receiptLinks.get(String(payment.id)) ?? [], 'created_at')) {
      if (receiptIndexes.has(String(receipt.id))) throw new DossierReadError('An archived receipt has conflicting records. No PDF was saved.');
      receiptIndexes.set(String(receipt.id), candidates.length);
      candidates.push({ kind: 'receipt', parentId: String(payment.id), path: receipt.storage_path,
        receiptNumber: value(payment.receipt_number), identifier: value(payment.receipt_number)!, recordedAt: date(receipt.created_at) });
    }
  }
  const archive = await readDossierArchives(db, candidates, signal);
  const status = (indexes: Map<string, number>, id: unknown) => {
    const index = indexes.get(String(id));
    return index === undefined ? undefined : archiveInventory(archive.results[index]);
  };
  const build: Record<DossierSectionId, () => DossierBlock[]> = {
    identity: () => [{ title: 'Recorded client information', detail: fields([['Name', lead.name], ['Contact', lead.contact], ['Address', lead.address],
      ['Client number', lead.client_no], ['Added', date(lead.date_added)]]) }],
    kyc: () => {
      const kyc = recordedKyc(lead.kyc);
      return [{ title: 'Recorded due-diligence details', detail: [
        'Sensitive internal information. Government ID numbers are masked; identity-document images are excluded.',
        fields([...KYC_FIELDS.map(([label, key]): [string, unknown] => [label, kyc[key]]), ['ID number', safeKycId(kyc.idNumber)]]),
      ].join('\n') }];
    },
    plots: () => [
      { title: 'Recorded plot requirements', detail: fields([['Type', lead.plot_type], ['Full-plot equivalents', lead.no_plots]]) },
      ...(plots.length ? plots.map((row) => ({ title: `Linked plot | ${value(row.plot_number) ?? 'Number not recorded'}`,
        detail: fields([['Site', row.site], ['Type', row.plot_type], ['Status', row.status]]) })) : [noRows('linked plots')]),
      ...(allocations.length ? ascending(allocations, 'created_at').map((row) => ({ title: `Allocation request | ${value(row.status) ?? 'Status not recorded'}`,
        detail: fields([['Plot numbers', row.plot_number], ['Requested', date(row.created_at)], ['Resolved', date(row.resolved_at)]]) })) : [noRows('allocation requests')]),
    ],
    quotations: () => [{ title: 'Current saved commercial terms', detail: [
      fields([['Plan', lead.payment_plan], ['Full-plot equivalents', lead.no_plots], ['Recorded unit price', money(lead.unit_price)],
        ['Discount', money(lead.discount)], ['Net total', money(lead.net_total)], ['Grand total', money(lead.grand_total)], ['Deposit target', money(lead.deposit_target)]]),
      'These values are not a historical quotation or a new price offer.',
    ].join('\n') },
    ...(staff.role !== 'manager' ? [{ title: 'Access unavailable', detail: 'Only Management can retrieve archived quotation PDFs in this export.' }]
      : archivedQuotes.length ? ascending(archivedQuotes, 'created_at').map((row) => ({
        title: `Quotation archive | ${date(row.created_at) ?? 'Date not recorded'}`,
        detail: status(quoteIndexes, row.id),
      })) : [{ title: 'No exact quotation archive found', detail: 'Only saved PDF files linked to this exact record can be included. A downloaded or walk-in quotation is not matched by name.' }]),
    ],
    contracts: () => [
      { title: 'Issue history and saved PDFs', detail: 'Issue and generation records may refer to the same document. Saved files do not establish whether an agreement was signed. Voided files are excluded.' },
      ...(contracts.length ? ascending(contracts, 'created_at').map((row) => ({ title: row.voided_at ? 'Contract issue record | Voided' : 'Contract issue record',
        detail: fields([['Recorded', date(row.created_at)], ['Recorded by', row.created_by_name],
          ...(row.voided_at ? [['Voided', date(row.voided_at)]] as Array<[string, unknown]> : [])]) })) : [noRows('issue records')]),
      ...(generations.length ? ascending(generations, 'generated_at').map((row) => ({ title: row.voided_at ? 'Generation record | Voided' : 'Generation record',
        detail: [
          fields([['Generated', date(row.generated_at)], ['Generated by', row.generated_by_name], ['Template version', row.version_number_snapshot],
            ...(row.voided_at ? [['Voided', date(row.voided_at)]] as Array<[string, unknown]> : [])]),
          row.voided_at ? 'Not included: voided generation.' : status(generationIndexes, row.id) ?? 'No PDF archive is linked to this generation.',
        ].join('\n') })) : [noRows('generation records')]),
    ],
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
    payments: () => [
      { title: 'Payment ledger and existing receipt references',
        detail: [fields([['Recorded lead total', money(lead.grand_total)], ['Recorded paid amount', money(lead.amt_paid)]]),
          'Shown entries are limited to your access. Only approved payments with a recorded receipt number can have a receipt attached. A saved PDF does not prove delivery.'].join('\n') },
      ...(payments.length ? ascending(payments, 'payment_date').map((row) => {
        const links = ascending(receiptLinks.get(String(row.id)) ?? [], 'created_at');
        return { title: `${money(row.amount) ?? 'Amount not recorded'} | ${value(row.status) ?? 'Status not recorded'}`,
          detail: [
            fields([['Payment date', date(row.payment_date)], ['Method', row.payment_method],
              ...(row.status === 'approved' ? [['Existing receipt number', row.receipt_number]] as Array<[string, unknown]> : [])]),
            ...(approvedReceipt(row) ? staff.role !== 'manager' ? ['Access unavailable: only Management can retrieve archived receipt PDFs.']
              : links.length ? links.map((link) => `Saved ${date(link.created_at) ?? 'at an unknown date'} | ${status(receiptIndexes, link.id)}`)
                : ['No exact receipt archive found for this payment. The receipt number alone is not an original document.'] : []),
          ].join('\n') };
        }) : [noRows('payments')]),
    ],
  };

  const dossier: ClientDossier = {
    leadId,
    clientName: sections.has('identity') ? value(lead.name) : undefined,
    generatedAt: new Date(),
    sections: DOSSIER_SECTIONS.filter(({ id }) => sections.has(id)).map(({ id }) => ({ id, blocks: build[id]() })),
    originals: archive.results.flatMap((item) => item.kind === 'included' ? [item.file] : []),
  };
  if (dossier.sections.flatMap((section) => section.blocks).reduce((sum, block) => sum + block.title.length + (block.detail?.length ?? 0), 0) > MAX_TEXT) {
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
      const currentQuotes = sections.has('quotations') && staff.role === 'manager' ? await readLinked(db, leadId, QUOTATIONS, signal) : [];
      const currentPayments = sections.has('payments') && staff.role === 'manager' ? await readLinked(db, leadId, PAYMENTS, signal) : [];
      const latestLinks = new Map<string, DataRow[]>();
      const same = (oldRows: DataRow[], newRows: DataRow[], keys: string[]) =>
        oldRows.length === newRows.length && oldRows.every((row, i) => keys.every((key) => row[key] === newRows[i][key]));
      if (!same(generations, currentGenerations, ['id', 'voided_at', 'pdf_storage_path', 'template_version_id', 'version_number_snapshot'])
        || !same(archivedQuotes, currentQuotes, ['id', 'created_at', 'storage_path'])
        || (sections.has('payments') && staff.role === 'manager' &&
          !same(payments, currentPayments, ['id', 'payment_date', 'amount', 'status', 'receipt_number']))) {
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
