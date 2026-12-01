import type { SupabaseClient } from '@supabase/supabase-js';

import { mapConfigRow, mapLeadRow, mapPaymentRow } from '../../../data/mappers';
import { isPaymentPlan } from '../../../types/domain';
import { computeDepositStatus, computeMonthlySchedule } from './pipelineLogic';

export const DOSSIER_SECTIONS = [
  { id: 'identity', label: 'Identity and address', help: 'Client name, contact and recorded address' },
  { id: 'plots', label: 'Plots and allocations', help: 'Plot requirements and records linked to this lead' },
  { id: 'quotations', label: 'Quotation terms', help: 'Current saved terms, not issued quotation PDFs' },
  { id: 'contracts', label: 'Contract of sale records', help: 'Issue and generation history, not signed documents' },
  { id: 'conversations', label: 'Conversations and service dates', help: 'Shared discussion text, contact activity and visit dates; no personal notes' },
  { id: 'schedule', label: 'Follow-up and payment schedule', help: 'Recorded follow-up, visits and an installment estimate where supported' },
  { id: 'payments', label: 'Payments and receipt references', help: 'Payment ledger and existing approved receipt numbers; no receipt PDFs' },
] as const;

export type DossierSectionId = (typeof DOSSIER_SECTIONS)[number]['id'];
export type DossierBlock = { title: string; detail?: string };
export type DossierSection = { id: DossierSectionId; blocks: DossierBlock[] };
export type ClientDossier = { leadId: string; clientName?: string; generatedAt: Date; sections: DossierSection[] };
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
const GENERATIONS: TableSpec = { table: 'contract_generations', fields: 'generated_at,generated_by_name,version_number_snapshot,voided_at', detail: 'Contract generation records' };
const CONVERSATIONS: TableSpec = { table: 'lead_conversations', fields: 'created_at,channel,body,next_action,next_action_date', detail: 'Shared conversations' };
const ACTIVITIES: TableSpec = { table: 'activity_log', fields: 'created_at,action,method,outcome,follow', detail: 'Contact activities' };
const VISITS: TableSpec = { table: 'site_visits', fields: 'visit_date,visit_time,site,plot,status,attended,deleted_at', detail: 'Site visits' };
const SCHEDULE_PAYMENTS: TableSpec = { table: 'payments', fields: 'payment_date,amount,status', detail: 'Schedule payments' };
const PAYMENTS: TableSpec = { table: 'payments', fields: 'payment_date,amount,status,payment_method,receipt_number', detail: 'Payment ledger' };

const CURRENT_TERMS = ['plot_type', 'no_plots', 'unit_price', 'discount', 'net_total', 'grand_total', 'payment_plan', 'deposit_target'];
const CONFIG_FIELDS = ['full_price', 'half_price', 'full_discount', 'half_discount', 'int_3', 'int_6', 'int_9', 'int_12', 'allocation_threshold_pct'];

function unavailable(detail: string): DossierReadError {
  return new DossierReadError(`${detail} could not be read completely. No PDF was saved. Try again or choose fewer sections.`);
}

export async function readAllDossierRows(
  leadId: string,
  detail: string,
  fetchPage: (from: number, to: number) => PromiseLike<Page>,
  signal: AbortSignal,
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
      if (row.lead_id !== leadId || typeof row.id !== 'string' || seen.has(row.id)) throw unavailable(detail);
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
  const { data, error } = await db.from('profiles').select('id,role,active').eq('id', auth.user.id).abortSignal(signal).maybeSingle();
  if (error || !data || data.id !== auth.user.id || data.active !== true || !['manager', 'agent'].includes(data.role)) {
    throw new DossierReadError('An active staff account is required to export a client record.');
  }
  return { id: auth.user.id, role: data.role as 'agent' | 'manager' };
}

async function readLead(db: SupabaseClient, leadId: string, fields: string, signal: AbortSignal): Promise<DataRow> {
  const { data, error } = await db.from('leads').select(fields).eq('id', leadId).is('deleted_at', null).abortSignal(signal).maybeSingle();
  const row = data as unknown as DataRow | null;
  if (error || row?.id !== leadId) throw new DossierReadError('This client record is no longer available to your account.');
  return row;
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

function scheduleBlocks(lead: DataRow, payments: DataRow[], config: DataRow | null): DossierBlock[] {
  const plan = value(lead.payment_plan);
  if (!isPaymentPlan(plan)) return [{ title: 'Installment estimate unavailable', detail: 'No recognized payment plan is recorded.' }];
  if (plan === 'Full Payment') return [{ title: 'Full payment', detail: 'No installment plan is recorded.' }];
  const approved = payments.filter((row) => row.status === 'approved');
  const total = amount(lead.grand_total);
  const paid = amount(lead.amt_paid);
  const net = amount(lead.net_total);
  const target = amount(lead.deposit_target);
  const approvedTotal = approved.reduce((sum, row) => sum + (amount(row.amount) ?? NaN), 0);
  if (!config || total === undefined || total <= 0 || paid === undefined || !Number.isFinite(approvedTotal) ||
      !approved.every((row) => date(row.payment_date) === row.payment_date && row.payment_date !== undefined) ||
      Math.round(paid * 100) !== Math.round(approvedTotal * 100) ||
      payments.some((row) => !value(row.status)) ||
      (target === undefined && (net === undefined || amount(config.allocation_threshold_pct) === undefined))) {
    return [{ title: 'Installment estimate unavailable', detail: 'Recorded terms or approved payment history could not be reconciled. Check the billing record before relying on a due date.' }];
  }
  const mLead = mapLeadRow(lead);
  const mConfig = mapConfigRow(config);
  const mPayments = approved.map(mapPaymentRow);
  const deposit = computeDepositStatus(mConfig, mLead, mPayments);
  const schedule = computeMonthlySchedule(mConfig, mLead, mPayments);
  let scheduleNotice = 'No installment due date was calculated.';
  if (schedule && paid >= total) scheduleNotice = 'The recorded total is fully paid; no upcoming due date is shown.';
  if (schedule && paid < total) scheduleNotice = 'Confirm the due date against the signed agreement.';
  return [{
    title: 'Installment estimate from the recorded terms',
    detail: [
      fields([['Plan', plan], ['Deposit target', money(deposit.target)], ['Deposit remaining', money(deposit.remaining)],
        ...(schedule && paid < total ? [['Estimated next due', schedule.nextDueDate], ['Estimated monthly installment', money(schedule.monthlyInstallment)],
          ['Estimated arrears', money(schedule.arrears)]] as Array<[string, unknown]> : [])]),
      scheduleNotice,
    ].join('\n'),
  }];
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
  if (sections.has('plots')) addColumns(['plot_type', 'no_plots']);
  if (sections.has('quotations') || sections.has('schedule')) addColumns(CURRENT_TERMS);
  if (sections.has('schedule') || sections.has('payments')) addColumns(['grand_total', 'amt_paid']);
  if (sections.has('schedule')) addColumns(['next_action', 'next_action_date']);
  const projection = [...columns].join(',');
  const lead = await readLead(db, leadId, projection, signal);
  if (lead.agent_key === 'company' && staff.role !== 'manager') {
    throw new DossierReadError('Management controls PDF exports of shared company leads.');
  }

  const [plots, allocations, contracts, generations, conversations, activity, visits, payments, config] = await Promise.all([
    sections.has('plots') ? readLinked(db, leadId, PLOTS, signal) : [],
    sections.has('plots') ? readLinked(db, leadId, ALLOCATIONS, signal) : [],
    sections.has('contracts') ? readLinked(db, leadId, CONTRACTS, signal) : [],
    sections.has('contracts') ? readLinked(db, leadId, GENERATIONS, signal) : [],
    sections.has('conversations') ? readLinked(db, leadId, CONVERSATIONS, signal) : [],
    sections.has('conversations') ? readLinked(db, leadId, ACTIVITIES, signal) : [],
    sections.has('conversations') || sections.has('schedule') ? readLinked(db, leadId, VISITS, signal) : [],
    sections.has('payments') || (sections.has('schedule') && isPaymentPlan(value(lead.payment_plan)) && lead.payment_plan !== 'Full Payment')
      ? readLinked(db, leadId, sections.has('payments') ? PAYMENTS : SCHEDULE_PAYMENTS, signal) : [],
    sections.has('schedule') && isPaymentPlan(value(lead.payment_plan)) && lead.payment_plan !== 'Full Payment'
      ? db.from('app_config').select(CONFIG_FIELDS.join(',')).eq('id', 1).abortSignal(signal).maybeSingle().then(({ data, error }) => {
        if (error) throw unavailable('Payment schedule settings');
        return data as unknown as DataRow | null;
      }) : null,
  ]);
  if ([plots, allocations, contracts, generations, conversations, activity, visits, payments].reduce((sum, list) => sum + list.length, 0) > MAX_ROWS) {
    throw new DossierReadError('The selected record is too large for one export. No partial PDF was saved. Choose fewer sections.');
  }
  const build: Record<DossierSectionId, () => DossierBlock[]> = {
    identity: () => [{ title: 'Recorded client information', detail: fields([['Name', lead.name], ['Contact', lead.contact], ['Address', lead.address],
      ['Client number', lead.client_no], ['Added', date(lead.date_added)]]) }],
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
      'These values are not a historical quotation or a new price offer. Issued quotation files are not attached.',
    ].join('\n') }],
    contracts: () => [
      { title: 'Document record only', detail: 'Issue and generation records may refer to the same document. This export does not establish signing or include original contract files.' },
      ...(contracts.length ? ascending(contracts, 'created_at').map((row) => ({ title: row.voided_at ? 'Contract issue record | Voided' : 'Contract issue record',
        detail: fields([['Recorded', date(row.created_at)], ['Recorded by', row.created_by_name],
          ...(row.voided_at ? [['Voided', date(row.voided_at)]] as Array<[string, unknown]> : [])]) })) : [noRows('issue records')]),
      ...(generations.length ? ascending(generations, 'generated_at').map((row) => ({ title: row.voided_at ? 'Generation record | Voided' : 'Generation record',
        detail: fields([['Generated', date(row.generated_at)], ['Generated by', row.generated_by_name], ['Template version', row.version_number_snapshot],
          ...(row.voided_at ? [['Voided', date(row.voided_at)]] as Array<[string, unknown]> : [])]) })) : [noRows('generation records')]),
    ],
    conversations: () => [
      { title: 'Shared conversation history', detail: 'Dates are recording times; they do not independently verify that a call connected. Personal notes and earlier unstructured lead notes are excluded.' },
      ...(conversations.length ? ascending(conversations, 'created_at').map((row) => ({ title: `${value(row.channel) ?? 'Conversation'} | recorded ${date(row.created_at) ?? 'date not recorded'}`,
        detail: [value(row.body), value(row.next_action) ? `Follow-up: ${value(row.next_action)}` : '', date(row.next_action_date) ? `Follow-up due: ${date(row.next_action_date)}` : '']
          .filter(Boolean).join('\n') })) : [noRows('shared conversations')]),
      ...(activity.length ? ascending(activity, 'created_at').map((row) => ({ title: `Activity | ${date(row.created_at) ?? 'Date not recorded'}`,
        detail: fields([['Action', row.action], ['Method', row.method], ['Recorded outcome', row.outcome], ['Follow-up', date(row.follow)]]) })) : [noRows('structured activity records')]),
      ...(visits.length ? visitBlocks(visits) : [noRows('site visits')]),
    ],
    schedule: () => [
      { title: 'Recorded follow-up', detail: fields([['Next action', lead.next_action], ['Due', date(lead.next_action_date)]]) },
      ...(visits.length ? visitBlocks(visits) : [noRows('site visits')]),
      ...scheduleBlocks(lead, payments, config),
    ],
    payments: () => [
      { title: 'Payment ledger and existing receipt references',
        detail: [fields([['Recorded lead total', money(lead.grand_total)], ['Recorded paid amount', money(lead.amt_paid)]]),
          'Shown entries are limited to your access. Pending or rejected payments are not approved receipts. Receipt PDFs, links and proof attachments are not included.'].join('\n') },
      ...(payments.length ? ascending(payments, 'payment_date').map((row) => ({ title: `${money(row.amount) ?? 'Amount not recorded'} | ${value(row.status) ?? 'Status not recorded'}`,
        detail: fields([['Payment date', date(row.payment_date)], ['Method', row.payment_method],
          ...(row.status === 'approved' ? [['Existing receipt number', row.receipt_number]] as Array<[string, unknown]> : [])]) })) : [noRows('payments')]),
    ],
  };

  const dossier: ClientDossier = {
    leadId,
    clientName: sections.has('identity') ? value(lead.name) : undefined,
    generatedAt: new Date(),
    sections: DOSSIER_SECTIONS.filter(({ id }) => sections.has(id)).map(({ id }) => ({ id, blocks: build[id]() })),
  };
  if (dossier.sections.flatMap((section) => section.blocks).reduce((sum, block) => sum + block.title.length + (block.detail?.length ?? 0), 0) > MAX_TEXT) {
    throw new DossierReadError('The selected text is too large for one export. No partial PDF was saved. Choose fewer sections.');
  }

  return {
    dossier,
    verifyBeforeDownload: async () => {
      const currentStaff = await activeStaffId(db, signal);
      if (currentStaff.id !== staff.id || currentStaff.role !== staff.role) {
        throw new DossierReadError('The signed-in account or its access changed. No PDF was saved.');
      }
      const latestLead = await readLead(db, leadId, projection, signal);
      if ([...columns].some((key) => lead[key] !== latestLead[key])) {
        throw new DossierReadError('The client record changed while preparing the PDF. Please try again.');
      }
      signal.throwIfAborted();
    },
  };
}
