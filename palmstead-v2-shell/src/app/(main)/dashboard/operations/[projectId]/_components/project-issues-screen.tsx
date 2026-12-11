"use client";

import { useEffect, useState } from "react";
import { PortalBackLink, PortalForwardLink, usePortalTab } from "../../../_components/portal-navigation";
import { observer } from "mobx-react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageHeader } from "@/components/page-header";
import { SubmitButton } from "@/components/submit-button";
import { store } from "@openplane-web/lib/store-context";
import { ensureCurrentPlaneUser } from "@openplane-web/lib/palmstead-adapters";
import { requireSupabase } from "@/lib/supabase.client";
import { useAuthStore } from "@/stores/auth/auth-store";
import { ALL_ISSUES } from "@plane/constants";
import { IssueKanbanBoard } from "./issue-kanban-board";
import { CyclesPanel } from "./cycles-panel";
import { ModulesPanel } from "./modules-panel";
import { ProjectSettingsPanel } from "./project-settings-panel";
import { ViewsPanel, type IssueFilters } from "./views-panel";
import { loadOperationsProjectTab } from "./project-tab-loading";

// Phase 6 issues slice: a real list + a real kanban board for one project,
// against the real op_issues/op_states rows rewired in issue.service.ts /
// project-state.service.ts. Detail, cycles/modules are later slices per
// docs/plans/03-operations-tracker-plane-port.md.
const WORKSPACE_SLUG = "palmstead";

const PRIORITY_VARIANT: Record<string, "outline" | "default" | "destructive"> = {
  urgent: "destructive",
  high: "destructive",
  medium: "default",
  low: "outline",
  none: "outline",
};

export function ProjectIssuesScreen({ projectId }: { projectId: string }) {
  const profile = useAuthStore((state) => state.profile);
  if (!profile?.active || !profile.key) return null;
  return <ScopedProjectIssues key={JSON.stringify([profile.key, profile.role, projectId])} projectId={projectId} />;
}

const ScopedProjectIssues = observer(function ScopedProjectIssues({ projectId }: { projectId: string }) {
  const [view, setView] = usePortalTab("view", ["list", "board", "cycles", "modules", "views", "settings"] as const, "list");
  const [attempt, setAttempt] = useState(0);
  const [settledScope, setSettledScope] = useState("");
  const scope = `${projectId}:${view}:${attempt}`;
  const loading = settledScope !== scope;
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [newIssueName, setNewIssueName] = useState("");
  const [creating, setCreating] = useState(false);
  const [access, setAccess] = useState<{ view: boolean; manage: boolean } | null>(null);
  const [filters, setFilters] = useState<IssueFilters>({ priority: null, stateGroup: null });

  const issueRoot = store.issue;
  const projectIssues = issueRoot.projectIssues;
  const stateStore = issueRoot.rootStore.state;
  const labelStore = issueRoot.rootStore.label;
  const viewStore = store.projectView;
  const project = store.projectRoot.project.getProjectById(projectId);

  useEffect(() => {
    store.router.setQuery({ workspaceSlug: WORKSPACE_SLUG, projectId });
    const controller = new AbortController();
    const { signal } = controller;
    (async () => {
      setLoadError(null);
      setError(null);
      try {
        const client = requireSupabase();
        const [viewGrant, manageGrant] = await Promise.all([
          client.rpc("has_permission", { p_key: "operations.projects.view" }).abortSignal(signal),
          client.rpc("has_permission", { p_key: "operations.projects.manage" }).abortSignal(signal),
        ]);
        if (viewGrant.error || manageGrant.error) throw new Error("Project access could not be checked.");
        const nextAccess = { view: viewGrant.data === true, manage: viewGrant.data === true && manageGrant.data === true };
        if (signal.aborted) return;
        setAccess(nextAccess);
        if (!nextAccess.view) return;
        await ensureCurrentPlaneUser(client, store.user);
        signal.throwIfAborted();
        if (!project) await store.projectRoot.project.fetchProjectDetails(WORKSPACE_SLUG, projectId);
        await loadOperationsProjectTab(view, nextAccess.manage, {
          states: () => stateStore.fetchProjectStates(WORKSPACE_SLUG, projectId),
          labels: () => labelStore.fetchProjectLabels(WORKSPACE_SLUG, projectId),
          views: () => viewStore.fetchViews(WORKSPACE_SLUG, projectId),
          issues: (groupByState) => projectIssues.fetchIssues(WORKSPACE_SLUG, projectId, "init-loader", groupByState
            ? { canGroup: true, perPageCount: 100, groupedBy: "state" }
            : { canGroup: false, perPageCount: 100 }),
        }, signal);

      } catch (err) {
        if (!signal.aborted) setLoadError(err instanceof Error ? err.message : "Project work could not load.");
      } finally {
        if (!signal.aborted) setSettledScope(scope);
      }
    })();
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, view, scope]);

  const allIssueIds = (projectIssues.groupedIssueIds?.[ALL_ISSUES] as string[] | undefined) ?? [];
  const issueIds = allIssueIds.filter((id) => {
    const issue = issueRoot.issues.getIssueById(id);
    if (!issue || issue.project_id !== projectId) return false;
    if (filters.priority && (issue.priority ?? "none") !== filters.priority) return false;
    if (filters.stateGroup) {
      const state = issue.state_id ? stateStore.stateMap?.[issue.state_id] : undefined;
      if (state?.group !== filters.stateGroup) return false;
    }
    return true;
  });

  async function createIssue() {
    if (!access?.manage || loading || loadError || !newIssueName.trim()) return;
    setCreating(true);
    setError(null);
    try {
      await projectIssues.createIssue(WORKSPACE_SLUG, projectId, { name: newIssueName.trim() });
      setNewIssueName("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create issue.");
    } finally {
      setCreating(false);
    }
  }

  return (
    <div>
      <PortalBackLink fallback="/dashboard/operations" className="mb-2" />

      {loading && !access && <p role="status" className="text-sm text-muted-foreground">Loading project…</p>}

      {!loading && loadError && (
        <Card role="alert" className="mb-4">
          <CardContent className="flex flex-wrap items-center gap-3 pt-6 text-sm text-destructive">
            {loadError}
            <Button type="button" variant="outline" size="sm" onClick={() => setAttempt((value) => value + 1)}>Retry project</Button>
          </CardContent>
        </Card>
      )}

      {!loading && !loadError && access?.view === false && (
        <Card><CardContent className="pt-6 text-sm text-muted-foreground">Project access is restricted for this account.</CardContent></Card>
      )}

      {access?.view && (loading || !loadError) && <>

      <PageHeader
        title={project?.name ?? "Project"}
        description={project ? `${project.identifier} · real op_issues rows` : undefined}
        action={
          <Tabs value={view} onValueChange={setView} className="min-w-0 max-w-full overflow-x-auto pb-2">
            <TabsList aria-label="Project sections">
              <TabsTrigger value="list">List</TabsTrigger>
              {access.manage && <TabsTrigger value="board">Board</TabsTrigger>}
              {access.manage && <TabsTrigger value="cycles">Cycles</TabsTrigger>}
              {access.manage && <TabsTrigger value="modules">Modules</TabsTrigger>}
              {access.manage && <TabsTrigger value="views">Views</TabsTrigger>}
              {access.manage && <TabsTrigger value="settings">Settings</TabsTrigger>}
            </TabsList>
          </Tabs>
        }
      />

      {(view === "list" || view === "board") && (
        <Card className="mb-4">
          <CardContent className="flex flex-wrap gap-2 pt-6">
            {access.manage && <><Input
              placeholder="New issue name"
              value={newIssueName}
              onChange={(e) => setNewIssueName(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && createIssue()}
              className="max-w-md"
            />
            <SubmitButton type="button" loading={creating} disabled={loading} onClick={createIssue}>
              <Plus />
              Add
            </SubmitButton></>}
            {view === "list" && (
              <div className="ml-auto flex gap-2">
                <Select value={filters.stateGroup ?? "all"} onValueChange={(v) => setFilters((f) => ({ ...f, stateGroup: v === "all" ? null : v }))}>
                  <SelectTrigger className="w-36" size="sm">
                    <SelectValue placeholder="Status" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All statuses</SelectItem>
                    <SelectItem value="backlog">Backlog</SelectItem>
                    <SelectItem value="unstarted">Unstarted</SelectItem>
                    <SelectItem value="started">In progress</SelectItem>
                    <SelectItem value="completed">Completed</SelectItem>
                    <SelectItem value="cancelled">Cancelled</SelectItem>
                  </SelectContent>
                </Select>
                <Select value={filters.priority ?? "all"} onValueChange={(v) => setFilters((f) => ({ ...f, priority: v === "all" ? null : v }))}>
                  <SelectTrigger className="w-36" size="sm">
                    <SelectValue placeholder="Priority" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All priorities</SelectItem>
                    <SelectItem value="urgent">Urgent</SelectItem>
                    <SelectItem value="high">High</SelectItem>
                    <SelectItem value="medium">Medium</SelectItem>
                    <SelectItem value="low">Low</SelectItem>
                    <SelectItem value="none">None</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {error && <p className="mb-4 text-sm text-destructive">{error}</p>}

      {!access.manage && view !== "list" ? (
        <p className="text-sm text-muted-foreground">This project is read-only for your account. Open the List tab to view work items.</p>
      ) : loading && view !== "list" ? (
        <p role="status" className="text-sm text-muted-foreground">Loading project view…</p>
      ) : view === "cycles" ? (
        <CyclesPanel workspaceSlug={WORKSPACE_SLUG} projectId={projectId} />
      ) : view === "modules" ? (
        <ModulesPanel workspaceSlug={WORKSPACE_SLUG} projectId={projectId} />
      ) : view === "views" ? (
        <ViewsPanel
          workspaceSlug={WORKSPACE_SLUG}
          projectId={projectId}
          activeFilters={filters}
          onApply={(f) => {
            setFilters(f);
            setView("list");
          }}
        />
      ) : view === "settings" ? (
        <ProjectSettingsPanel workspaceSlug={WORKSPACE_SLUG} projectId={projectId} />
      ) : view === "list" ? (
        <Card>
          <CardContent className="grid gap-2 pt-6">
            {loading &&
              Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="flex items-center justify-between gap-3 border-b py-2 last:border-0">
                  <div className="flex items-center gap-2">
                    <Skeleton className="h-3 w-14" />
                    <Skeleton className="h-4 w-48" />
                  </div>
                  <div className="flex items-center gap-2">
                    <Skeleton className="h-5 w-16 rounded-full" />
                    <Skeleton className="h-5 w-14 rounded-full" />
                  </div>
                </div>
              ))}
            {!loading && !loadError && issueIds.length === 0 && allIssueIds.length === 0 && (
              <p className="text-sm text-muted-foreground">No issues yet in {project?.identifier ?? "this project"}.</p>
            )}
            {!loading && !loadError && issueIds.length === 0 && allIssueIds.length > 0 && (
              <p className="text-sm text-muted-foreground">No issues match the current filters.</p>
            )}
            {!loading &&
              issueIds.map((id) => {
                const issue = issueRoot.issues.getIssueById(id);
                if (!issue) return null;
                const state = issue.state_id ? stateStore.stateMap?.[issue.state_id] : undefined;
                return (
                  <PortalForwardLink
                    key={id}
                    href={`/dashboard/operations/${projectId}/issues/${id}`}
                    className="flex items-center justify-between gap-3 border-b py-2 last:border-0 hover:bg-muted/50"
                  >
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs text-muted-foreground">
                        {project?.identifier}-{issue.sequence_id}
                      </span>
                      <span className="text-sm">{issue.name}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      {state && (
                        <Badge variant="outline" style={{ borderColor: state.color, color: state.color }}>
                          {state.name}
                        </Badge>
                      )}
                      <Badge variant={PRIORITY_VARIANT[issue.priority ?? "none"]} className="capitalize">
                        {issue.priority ?? "none"}
                      </Badge>
                    </div>
                  </PortalForwardLink>
                );
              })}
          </CardContent>
        </Card>
      ) : (
        <IssueKanbanBoard workspaceSlug={WORKSPACE_SLUG} projectId={projectId} projectIdentifier={project?.identifier}
          onRefreshError={() => setLoadError("The board could not be refreshed. Retry to check the current state before making another move.")} />
      )}
      </>}
    </div>
  );
});

