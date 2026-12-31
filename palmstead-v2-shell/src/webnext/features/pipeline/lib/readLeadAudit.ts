import type { SupabaseClient } from '@supabase/supabase-js';
import { readForLeadIds } from '../../../shared/lib/scopedEngagementRead.ts';

export const AUDIT_WINDOW = 200;
export const AUDIT_SUMMARY_COLUMNS = 'id,created_at,summary,entity_type,entity_id';
export type AuditEntity = 'lead' | 'payment';
export type LeadAuditSummary = { id: number; createdAt: string; summary: string; entityType: AuditEntity; entityId: string };

function eventTime(value: string): number {
  // Postgres timestamptz includes up to six fractional digits. A millisecond
  // Date comparison alone would incorrectly break ties across shards.
  const parts = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,6}))?(Z|[+-]\d\d:\d\d)$/.exec(value);
  if (!parts) return NaN;
  return Date.parse(parts[1] + parts[3]) * 1000 + Number((parts[2] ?? '').padEnd(6, '0'));
}

function compareAudit(a: LeadAuditSummary, b: LeadAuditSummary): number {
  return eventTime(b.createdAt) - eventTime(a.createdAt) || a.id - b.id;
}

const incomplete = () => new Error('Could not verify the recent audit history. Please retry.');

export async function readAuditWindow(
  client: Pick<SupabaseClient, 'from'>,
  entityType: AuditEntity,
  entityIds: string[],
  signal: AbortSignal,
): Promise<LeadAuditSummary[]> {
  signal.throwIfAborted();
  if (!entityIds.length) return [];
  if (entityIds.length > 75 || entityIds.some(id => !id)) throw incomplete();
  const scope = new Set(entityIds);
  const result: LeadAuditSummary[] = [];
  const seen = new Set<number>();
  let total: number | undefined;
  do {
    signal.throwIfAborted();
    // Count the matching records, but retrieve at most the latest 200.
    // Advance by the returned size in case the provider caps the page.
    const query = client.from('audit_events').select(AUDIT_SUMMARY_COLUMNS, { count: 'exact' })
      .eq('entity_type', entityType).in('entity_id', entityIds)
      .order('created_at', { ascending: false }).order('id', { ascending: true })
      .range(result.length, AUDIT_WINDOW - 1).abortSignal(signal);
    const { data, count, error } = await query;
    signal.throwIfAborted();
    if (error || !Array.isArray(data) || count === null || !Number.isSafeInteger(count) || count < 0 ||
        (total !== undefined && count !== total)) throw incomplete();
    total = count;
    const target = Math.min(total, AUDIT_WINDOW);
    if (data.length > target - result.length || (!data.length && result.length < target)) throw incomplete();
    for (const row of data) {
      if (!Number.isSafeInteger(row.id) || row.id <= 0 || seen.has(row.id) ||
          typeof row.created_at !== 'string' || !Number.isSafeInteger(eventTime(row.created_at)) ||
          typeof row.summary !== 'string' || row.entity_type !== entityType ||
          typeof row.entity_id !== 'string' || !scope.has(row.entity_id)) throw incomplete();
      const event = { id: row.id, createdAt: row.created_at, summary: row.summary, entityType, entityId: row.entity_id };
      if (result.length && compareAudit(result[result.length - 1], event) >= 0) throw incomplete();
      seen.add(event.id);
      result.push(event);
    }
  } while (result.length < Math.min(total!, AUDIT_WINDOW));
  return result;
}

export async function readLeadAudit(
  leadId: string,
  paymentIds: string[],
  read: (type: AuditEntity, ids: string[], signal: AbortSignal) => Promise<LeadAuditSummary[]>,
  signal: AbortSignal,
): Promise<LeadAuditSummary[]> {
  signal.throwIfAborted();
  const controller = new AbortController();
  const cancel = () => controller.abort(signal.reason);
  signal.addEventListener('abort', cancel, { once: true });
  try {
    const [leadEvents, paymentEvents] = await Promise.all([
      read('lead', [leadId], controller.signal),
      readForLeadIds(paymentIds, chunk => {
        controller.signal.throwIfAborted();
        return read('payment', chunk, controller.signal);
      }),
    ]);
    controller.signal.throwIfAborted();
    // Each shard's top 200 is sufficient to find the global top 200.
    // Never count each shard as a separate visible payment window.
    const seen = new Set<number>();
    for (const event of [...leadEvents, ...paymentEvents]) {
      if (seen.has(event.id)) throw incomplete();
      seen.add(event.id);
    }
    return [...leadEvents, ...paymentEvents.sort(compareAudit).slice(0, AUDIT_WINDOW)].sort(compareAudit);
  } catch (error) {
    controller.abort();
    throw error;
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}
