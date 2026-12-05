type PermissionResult = { data: unknown; error: unknown };
type ProjectAccess = { view: boolean; manage: boolean };

export type OperationsProjectBootstrap = {
  getPermission: (key: "operations.projects.view" | "operations.projects.manage") => PromiseLike<PermissionResult>;
  ensureUser: () => Promise<unknown>;
  loadWorkspaces: () => Promise<unknown>;
  loadProjects: () => Promise<unknown>;
  setAccess: (access: ProjectAccess) => void;
  isCurrent: () => boolean;
};

/** Run only the visible Overview's project bootstrap, stopping between network stages if it closes. */
export async function bootstrapOperationsProjects(view: string, deps: OperationsProjectBootstrap): Promise<void> {
  if (view !== "overview" || !deps.isCurrent()) return;

  const [viewGrant, manageGrant] = await Promise.all([
    deps.getPermission("operations.projects.view"),
    deps.getPermission("operations.projects.manage"),
  ]);
  if (!deps.isCurrent()) return;
  if (viewGrant.error || manageGrant.error) throw new Error("Project access could not be checked.");

  const permitted = viewGrant.data === true;
  deps.setAccess({ view: permitted, manage: permitted && manageGrant.data === true });
  if (!permitted) return;

  await deps.ensureUser();
  if (!deps.isCurrent()) return;
  await deps.loadWorkspaces();
  if (!deps.isCurrent()) return;
  await deps.loadProjects();
}
