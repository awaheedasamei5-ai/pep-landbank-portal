import type { SupabaseClient } from '@supabase/supabase-js';
import { mapActivityLogRow, mapContractGenerationRow, mapContractRequestRow, mapContractRow } from '../../../data/mappers';
import { readCompleteRows, readForLeadIds } from '../../../shared/lib/scopedEngagementRead';
import type { ContractGeneration } from '../../../types/domain';
import { LEAD_ACTIVITY_COLUMNS } from '../../pipeline/lib/readLeadActivity';

type Row = Record<string, unknown> & { id: string };
type Table = 'activity_log' | 'contract_requests' | 'contracts' | 'contract_generations';

// Customer 360 deals with issued documents by metadata and protected PDF path.
// It does not need copies of the full contract content or buyer field snapshots.
export type ClientContractGeneration = Omit<ContractGeneration, 'contentSnapshot' | 'fieldValuesSnapshot'>;
export const CLIENT_CONTRACT_REQUEST_COLUMNS = 'id,lead_id,client_name,requested_by,requested_by_name,note,status,created_at,fulfilled_at,contract_generation_id,generated_at';
export const CLIENT_CONTRACT_COLUMNS = 'id,lead_id,client_name,agent_key,created_by,created_by_name,created_at,voided_at,voided_by,void_reason';
export const CLIENT_GENERATION_COLUMNS = 'id,contract_request_id,lead_id,client_name,template_id,template_version_id,version_number_snapshot,pdf_storage_path,generated_by,generated_by_name,generated_at,voided_at,voided_by,void_reason';

async function readClientHistoryRows(
  db: SupabaseClient, table: Table, columns: string, dateColumn: 'created_at' | 'generated_at',
  leadIds: readonly string[], signal: AbortSignal,
): Promise<Row[]> {
  signal.throwIfAborted();
  const rows = await readForLeadIds(leadIds, (ids) => {
    const scope = new Set(ids);
    return readCompleteRows<Row>(async (offset, limit) => {
      signal.throwIfAborted();
      let request = db.from(table).select(columns, { count: 'exact' }).in('lead_id', ids);
      // Preserve ascending lead grouping for the former per-lead activity list.
      if (table === 'activity_log') request = request.order('lead_id');
      const { data, error, count } = await request.order(dateColumn, { ascending: false }).order('id')
        .range(offset, offset + limit - 1).abortSignal(signal);
      signal.throwIfAborted();
      if (error || !Array.isArray(data)) throw new Error('The complete client history could not be verified. Please retry.');
      return { rows: data as unknown as Row[], total: count };
    }, row => typeof row.id === 'string' && typeof row.lead_id === 'string' && scope.has(row.lead_id));
  });
  signal.throwIfAborted();
  if (new Set(rows.map(row => row.id)).size !== rows.length) throw new Error('The complete client history could not be verified. Please retry.');
  // Multiple ID shards must still produce the same global newest-first order
  // for documents; activity retains the old per-lead order for the dossier.
  if (table !== 'activity_log') rows.sort((a, b) =>
    Date.parse(String(b[dateColumn])) - Date.parse(String(a[dateColumn])) || a.id.localeCompare(b.id));
  return rows;
}

export async function readClientActivity(db: SupabaseClient, leadIds: readonly string[], signal: AbortSignal) {
  return (await readClientHistoryRows(db, 'activity_log', LEAD_ACTIVITY_COLUMNS, 'created_at', leadIds, signal)).map(mapActivityLogRow);
}

export async function readClientContractRequests(db: SupabaseClient, leadIds: readonly string[], signal: AbortSignal) {
  return (await readClientHistoryRows(db, 'contract_requests', CLIENT_CONTRACT_REQUEST_COLUMNS, 'created_at', leadIds, signal)).map(mapContractRequestRow);
}

export async function readClientContracts(db: SupabaseClient, leadIds: readonly string[], signal: AbortSignal) {
  return (await readClientHistoryRows(db, 'contracts', CLIENT_CONTRACT_COLUMNS, 'created_at', leadIds, signal)).map(mapContractRow);
}

export async function readClientContractGenerations(db: SupabaseClient, leadIds: readonly string[], signal: AbortSignal): Promise<ClientContractGeneration[]> {
  return (await readClientHistoryRows(db, 'contract_generations', CLIENT_GENERATION_COLUMNS, 'generated_at', leadIds, signal)).map(row => {
    const { contentSnapshot: _content, fieldValuesSnapshot: _fields, ...metadata } = mapContractGenerationRow(row);
    return metadata;
  });
}
