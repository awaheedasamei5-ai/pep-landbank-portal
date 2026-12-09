"use client";

import { IssueArchiveService } from "@openplane-web/services/issue";
import { ProjectArchiveService } from "@openplane-web/services/project";
import { Archive, ArchiveRestore, Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireSupabase } from "@/lib/supabase.client";
import { useAuthStore } from "@/stores/auth/auth-store";
import { isArchived, paginateArchive, readArchiveLabels, readArchivePages } from "./operations-archive-data";

const WORKSPACE_SLUG = "palmstead";
const archiveService = new IssueArchiveService();
const projectArchiveService = new ProjectArchiveService();

type ArchivedProjectRow = {
  id: string;
  name: string;
  identifier: string;
  description: string | null;
  archived_at: string;
};

type ArchiveRow = {
  id: string;
  name: string;
  sequence_id: number;
  project_id: string;
  state_id: string | null;
  archived_at: string;
  project_name: string;
  project_identifier: string;
  state_name: string;
};

export function OperationsArchive() {
  const managementKey = useAuthStore((state) => state.profile?.role === "manager" && state.profile.active ? state.profile.key : null);
  if (!managementKey) {
    return (
      <Card>
        <CardContent className="flex gap-3 pt-6">
          <Archive className="mt-0.5 size-5 text-muted-foreground" />
          <div>
            <h2 className="font-semibold">Management access required</h2>
            <p className="mt-1 text-sm text-muted-foreground">Only Management can review and restore deleted work items.</p>
          </div>
        </CardContent>
      </Card>
    );
  }
  return <ManagementArchive key={managementKey} />;
}

function ManagementArchive() {
  const [rows, setRows] = useState<ArchiveRow[]>([]);
  const [projects, setProjects] = useState<ArchivedProjectRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [projectPage, setProjectPage] = useState(0);
  const [rowPage, setRowPage] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;

    (async () => {
      try {
        const sb = requireSupabase();
        const [issues, archivedProjects] = await Promise.all([
          readArchivePages((from, to) => sb.from("op_issues")
            .select("id,name,sequence_id,project_id,state_id,archived_at", { count: "exact" })
            .not("archived_at", "is", null)
            .order("archived_at", { ascending: false }).order("id", { ascending: false })
            .range(from, to).abortSignal(signal), signal),
          readArchivePages((from, to) => sb.from("op_projects")
            .select("id,name,identifier,description,archived_at", { count: "exact" })
            .not("archived_at", "is", null)
            .order("archived_at", { ascending: false }).order("id", { ascending: false })
            .range(from, to).abortSignal(signal), signal),
        ]);
        const projectIds = [...new Set(issues.map((issue) => issue.project_id))];
        const stateIds = [...new Set(issues.flatMap((issue) => issue.state_id ? [issue.state_id] : []))];
        const [projectLabels, stateLabels] = await Promise.all([
          readArchiveLabels(projectIds, (keys, from, to) => sb.from("op_projects")
            .select("id,name,identifier", { count: "exact" }).in("id", keys)
            .order("id").range(from, to).abortSignal(signal), signal),
          readArchiveLabels(stateIds, (keys, from, to) => sb.from("op_states")
            .select("id,name", { count: "exact" }).in("id", keys)
            .order("id").range(from, to).abortSignal(signal), signal),
        ]);

        const projectById = new Map(projectLabels.map((project) => [project.id, project]));
        const stateById = new Map(stateLabels.map((state) => [state.id, state]));
        const nextRows = issues.filter(isArchived).map((issue) => {
          const project = projectById.get(issue.project_id);
          return {
            ...issue,
            project_name: project?.name ?? "Unknown project",
            project_identifier: project?.identifier ?? "OPS",
            state_name: issue.state_id ? stateById.get(issue.state_id)?.name ?? "Unknown" : "Unassigned",
          } satisfies ArchiveRow;
        });
        if (!signal.aborted) {
          setRows(nextRows);
          setProjects(archivedProjects.filter(isArchived));
        }
      } catch {
        if (!signal.aborted) setLoadFailed(true);
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    })();

    return () => controller.abort();
  }, [attempt]);

  const filteredRows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return rows;
    return rows.filter((row) =>
      `${row.project_identifier}-${row.sequence_id} ${row.name} ${row.project_name} ${row.state_name}`
        .toLowerCase()
        .includes(needle),
    );
  }, [query, rows]);

  const filteredProjects = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return projects;
    return projects.filter((project) =>
      `${project.identifier} ${project.name} ${project.description ?? ""}`.toLowerCase().includes(needle),
    );
  }, [projects, query]);

  async function restore(row: ArchiveRow) {
    setRestoringId(row.id);
    setError(null);
    try {
      await archiveService.restoreIssue(WORKSPACE_SLUG, row.project_id, row.id);
      setRows((current) => current.filter((item) => item.id !== row.id));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not restore this work item.");
      throw caught;
    } finally {
      setRestoringId(null);
    }
  }

  async function restoreProject(project: ArchivedProjectRow) {
    setRestoringId(project.id);
    setError(null);
    try {
      await projectArchiveService.restoreProject(WORKSPACE_SLUG, project.id);
      setProjects((current) => current.filter((item) => item.id !== project.id));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not restore this project.");
      throw caught;
    } finally {
      setRestoringId(null);
    }
  }

  const ready = !loading && !loadFailed;
  const visibleProjects = useMemo(() => paginateArchive(filteredProjects, projectPage), [filteredProjects, projectPage]);
  const visibleRows = useMemo(() => paginateArchive(filteredRows, rowPage), [filteredRows, rowPage]);

  return (
    <section aria-labelledby="operations-archive-heading" className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 id="operations-archive-heading" className="text-lg font-semibold">Deleted Operations data</h2>
          <p className="text-sm text-muted-foreground">Recover projects and work items removed by Management.</p>
        </div>
        <label className="relative block w-full sm:max-w-sm">
          <span className="sr-only">Search deleted work items</span>
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={query} onChange={(event) => { setQuery(event.target.value); setProjectPage(0); setRowPage(0); }} placeholder="Search reference, title, project or state" className="pl-9" />
        </label>
      </div>

      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {loadFailed && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
          The archive could not load.
          <Button type="button" variant="outline" size="sm" onClick={() => {
            setLoadFailed(false);
            setLoading(true);
            setAttempt((value) => value + 1);
          }}>Retry</Button>
        </div>
      )}
      {loading && <Skeleton className="h-36 w-full" />}
      {ready && filteredProjects.length === 0 && filteredRows.length === 0 && (
        <Card>
          <CardContent className="flex flex-col items-center py-12 text-center">
            <Archive className="mb-3 size-8 text-muted-foreground" />
            <h3 className="font-medium">{query ? "No matching deleted data" : "The archive is empty"}</h3>
            <p className="mt-1 max-w-md text-sm text-muted-foreground">
              {query ? "Try a different search." : "Projects and work items deleted by Management will remain recoverable here."}
            </p>
          </CardContent>
        </Card>
      )}

      {ready && filteredProjects.length > 0 && (
        <div className="grid gap-3">
          <div>
            <h3 className="font-semibold">Projects</h3>
            <p className="text-sm text-muted-foreground">Restoring a project returns its settings and work items to active Operations views.</p>
          </div>
          <ArchivePager label="Archived projects" view={visibleProjects} onPage={setProjectPage} />
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {visibleProjects.rows.map((project) => (
              <Card key={project.id}>
                <CardContent className="flex h-full flex-col gap-3 pt-5">
                  <div className="min-w-0 flex-1">
                    <p className="font-mono text-xs text-muted-foreground">{project.identifier}</p>
                    <p className="break-words font-medium">{project.name}</p>
                    {project.description && <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{project.description}</p>}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
                    <time className="text-xs text-muted-foreground" dateTime={project.archived_at}>
                      {new Date(project.archived_at).toLocaleString()}
                    </time>
                    <ProjectRestoreControl
                      project={project}
                      busy={restoringId === project.id}
                      onRestore={restoreProject}
                    />
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      )}

      {ready && filteredRows.length > 0 && (
        <>
          <div>
            <h3 className="font-semibold">Work items</h3>
            <p className="text-sm text-muted-foreground">Restore individual tasks to their previous project, state and assignments.</p>
          </div>
          <ArchivePager label="Archived work items" view={visibleRows} onPage={setRowPage} />
          <div className="grid gap-3 sm:hidden">
            {visibleRows.rows.map((row) => (
              <Card key={row.id}>
                <CardContent className="space-y-3 pt-5">
                  <div className="min-w-0">
                    <p className="font-mono text-xs text-muted-foreground">{row.project_identifier}-{row.sequence_id}</p>
                    <p className="break-words font-medium">{row.name}</p>
                    <p className="mt-1 text-sm text-muted-foreground">{row.project_name} · {row.state_name}</p>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
                    <time className="text-xs text-muted-foreground" dateTime={row.archived_at}>{new Date(row.archived_at).toLocaleString()}</time>
                    <RestoreControl row={row} busy={restoringId === row.id} onRestore={restore} />
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>

          <Card className="hidden overflow-hidden sm:block">
            <div className="overflow-x-auto">
              <Table className="min-w-[760px]">
                <TableHeader>
                  <TableRow>
                    <TableHead>Reference</TableHead>
                    <TableHead>Work item</TableHead>
                    <TableHead>Project</TableHead>
                    <TableHead>State</TableHead>
                    <TableHead>Deleted</TableHead>
                    <TableHead className="text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {visibleRows.rows.map((row) => (
                    <TableRow key={row.id}>
                      <TableCell className="font-mono text-xs">{row.project_identifier}-{row.sequence_id}</TableCell>
                      <TableCell className="max-w-80 whitespace-normal font-medium">{row.name}</TableCell>
                      <TableCell>{row.project_name}</TableCell>
                      <TableCell>{row.state_name}</TableCell>
                      <TableCell><time dateTime={row.archived_at}>{new Date(row.archived_at).toLocaleString()}</time></TableCell>
                      <TableCell className="text-right"><RestoreControl row={row} busy={restoringId === row.id} onRestore={restore} /></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </Card>
        </>
      )}
    </section>
  );
}

function ArchivePager({
  label,
  view,
  onPage,
}: {
  label: string;
  view: { page: number; pageCount: number; start: number; end: number; total: number };
  onPage: (page: number) => void;
}) {
  if (view.pageCount < 2) return null;
  return (
    <nav aria-label={label} className="flex flex-wrap items-center justify-between gap-2">
      <p aria-live="polite" className="text-xs text-muted-foreground">Showing {view.start}–{view.end} of {view.total}</p>
      <div className="flex items-center gap-2">
        <Button type="button" variant="outline" size="sm" disabled={view.page === 0} onClick={() => onPage(view.page - 1)}>Previous</Button>
        <Button type="button" variant="outline" size="sm" disabled={view.page + 1 >= view.pageCount} onClick={() => onPage(view.page + 1)}>Next</Button>
      </div>
    </nav>
  );
}

function ProjectRestoreControl({
  project,
  busy,
  onRestore,
}: {
  project: ArchivedProjectRow;
  busy: boolean;
  onRestore: (project: ArchivedProjectRow) => Promise<void>;
}) {
  return (
    <ConfirmDialog
      title={`Restore ${project.name}?`}
      description="The project and its work items will return to active Operations views."
      confirmLabel="Restore project"
      destructive={false}
      onConfirm={() => onRestore(project)}
      trigger={
        <Button type="button" size="sm" variant="outline" disabled={busy}>
          <ArchiveRestore />
          {busy ? "Restoring…" : "Restore"}
        </Button>
      }
    />
  );
}

function RestoreControl({ row, busy, onRestore }: { row: ArchiveRow; busy: boolean; onRestore: (row: ArchiveRow) => Promise<void> }) {
  return (
    <ConfirmDialog
      title={`Restore ${row.project_identifier}-${row.sequence_id}?`}
      description="The work item will return to its project with its previous state and assignments."
      confirmLabel="Restore work item"
      destructive={false}
      onConfirm={() => onRestore(row)}
      trigger={<Button type="button" size="sm" variant="outline" disabled={busy}><ArchiveRestore />{busy ? "Restoring…" : "Restore"}</Button>}
    />
  );
}

