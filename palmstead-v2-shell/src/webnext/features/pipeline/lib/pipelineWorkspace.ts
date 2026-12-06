export type LeadWorkspace = 'pipeline' | 'company' | 'authorized-record';
export type PipelineViewer = { key: string; role?: string };

export function workspaceOwner(workspace: LeadWorkspace, viewer: PipelineViewer): string | undefined {
  if (workspace === 'company') return 'company';
  if (workspace === 'pipeline' && viewer.role !== 'manager') return viewer.key;
  return undefined;
}

export async function readWorkspaceLead<T extends { id: string; agent: string }>(
  read: (id: string, owner?: string) => Promise<T | undefined>,
  id: string,
  workspace: LeadWorkspace,
  viewer: PipelineViewer,
): Promise<T | null> {
  if (!viewer.key || !id || (workspace === 'pipeline' && viewer.role !== 'manager' && viewer.key === 'company')) return null;
  const owner = workspaceOwner(workspace, viewer);
  const lead = await read(id, owner);
  return lead?.id === id && (owner === undefined || lead.agent === owner) ? lead : null;
}
