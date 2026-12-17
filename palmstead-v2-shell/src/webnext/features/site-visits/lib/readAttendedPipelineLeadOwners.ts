import { isWorkspaceEnabled, readCompleteRows, readForLeadIds, workspaceMatchesLead, type EngagementViewer } from '../../../shared/lib/scopedEngagementRead.ts';

type LeadOwner = { id: string; agent_key: string; deleted_at: string | null };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function readAttendedPipelineLeadOwners(
  db: ReturnType<typeof import('@/lib/supabase.client').requireSupabase>,
  leadIds: readonly string[],
  viewer: EngagementViewer,
  managerStaff: string | null,
  signal: AbortSignal,
): Promise<Record<string, string>> {
  const workspace = viewer.role === 'manager' ? 'master' : 'staff';
  if (!isWorkspaceEnabled(workspace, viewer)) throw new Error('The Pipeline is unavailable.');
  if (leadIds.some((id) => !uuid.test(id))) throw new Error('The linked Pipeline records could not be verified.');
  const owner = workspace === 'staff' ? viewer.key : managerStaff;
  const rows = await readForLeadIds(leadIds, (batch) => {
    const requested = new Set(batch);
    return readCompleteRows<LeadOwner>(async (offset, limit) => {
      let request = db.from('leads').select('id,agent_key,deleted_at', { count: 'exact' })
        .in('id', batch).is('deleted_at', null);
      if (owner) request = request.eq('agent_key', owner);
      const { data, count, error } = await request.order('id').range(offset, offset + limit - 1).abortSignal(signal);
      if (error || !Array.isArray(data) || count === null || count > batch.length) {
        throw new Error('The linked Pipeline records could not be verified.');
      }
      return { rows: data as LeadOwner[], total: count };
    }, (row) => requested.has(row.id) && row.deleted_at === null && typeof row.agent_key === 'string' &&
      workspaceMatchesLead(workspace, viewer, row.agent_key) && (!owner || row.agent_key === owner), batch.length);
  });
  return Object.fromEntries(rows.map((row) => [row.id, row.agent_key]));
}
