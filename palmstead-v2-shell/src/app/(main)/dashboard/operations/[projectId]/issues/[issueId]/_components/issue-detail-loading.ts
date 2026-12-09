export async function readIssueAccessAfterRecord<T>(
  issue: PromiseLike<{ id: string; project_id: string | null }>,
  issueId: string,
  projectId: string,
  signal: AbortSignal,
  readAccess: () => PromiseLike<T>,
): Promise<T> {
  const record = await issue;
  signal.throwIfAborted();
  if (record.id !== issueId || record.project_id !== projectId) throw new Error("Work item did not match the route.");
  const access = await readAccess();
  signal.throwIfAborted();
  return access;
}

type IssueCapabilities = {
  can_edit: boolean;
  can_manage_assignments: boolean;
  can_archive: boolean;
  can_restore: boolean;
  actor_key: string;
  actor_role: string;
};

export function verifiedIssueCapabilities(value: unknown, actorKey: string, actorRole: string): IssueCapabilities {
  if (!value || typeof value !== "object") throw new Error("Edit access is unavailable.");
  const access = value as Partial<IssueCapabilities>;
  if (access.actor_key !== actorKey || access.actor_role !== actorRole ||
      typeof access.can_edit !== "boolean" || typeof access.can_manage_assignments !== "boolean" ||
      typeof access.can_archive !== "boolean" || typeof access.can_restore !== "boolean") {
    throw new Error("Edit access is unavailable.");
  }
  return access as IssueCapabilities;
}
