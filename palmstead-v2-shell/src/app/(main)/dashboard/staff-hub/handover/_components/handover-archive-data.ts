import { readCompleteRows } from "@/webnext/shared/lib/scopedEngagementRead";

export type ArchivedLead = {
  id: string;
  agent_key: string;
  name: string;
  deleted_at: string;
  deleted_by_name: string | null;
};

export function readHandoverArchive(
  agentKey: string,
  readPage: (agentKey: string, offset: number, limit: number) => Promise<{ rows: ArchivedLead[]; total: number | null }>,
) {
  if (!agentKey || agentKey === "company") throw new Error("Select a staff pipeline.");
  return readCompleteRows(
    (offset, limit) => readPage(agentKey, offset, limit),
    row => row.agent_key === agentKey && typeof row.name === "string" &&
      typeof row.deleted_at === "string" && Number.isFinite(Date.parse(row.deleted_at)) &&
      (row.deleted_by_name === null || typeof row.deleted_by_name === "string"),
  );
}
