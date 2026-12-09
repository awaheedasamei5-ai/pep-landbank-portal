"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { observer } from "mobx-react";
import { PortalForwardLink } from "../../../_components/portal-navigation";
import { CollisionPriority } from "@dnd-kit/abstract";
import { move } from "@dnd-kit/helpers";
import { DragDropProvider, type DragEndEvent, type DragOverEvent, type DragStartEvent, useDroppable } from "@dnd-kit/react";
import { useSortable } from "@dnd-kit/react/sortable";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { store } from "@openplane-web/lib/store-context";
import type { IState } from "@plane/types";
import { createBoardMoveRunner, findIssueColumn, type IssueBoard as Board } from "./board-move";

// Phase 6 kanban slice: real columns from op_states, real cards from
// op_issues grouped by state_id (getIssuesFromServer's group_by:"state"
// path). Drag-and-drop uses the shell's own real @dnd-kit/react pattern
// (src/app/(main)/dashboard/kanban/_components/kanban.tsx is the reference
// -- AGENTS.md: inspect the closest existing screen first). Cross-column
// drag writes a real state_id patch; same-column reorder is cosmetic only
// (resets to server sort_order on the next fetch) -- persisting a custom
// drag order is out of this slice's scope.
const PRIORITY_VARIANT: Record<string, "outline" | "default" | "destructive"> = {
  urgent: "destructive",
  high: "destructive",
  medium: "default",
  low: "outline",
  none: "outline",
};

function buildBoard(states: IState[], groupedIssueIds: Record<string, unknown> | undefined): Board {
  const board: Board = {};
  states.forEach((s) => {
    board[s.id] = ((groupedIssueIds?.[s.id] as string[] | undefined) ?? []).slice();
  });
  return board;
}

function IssueCard({ id, index, stateId, projectId, projectIdentifier, disabled }: { id: string; index: number; stateId: string; projectId: string; projectIdentifier?: string; disabled: boolean }) {
  const issueRoot = store.issue;
  const issue = issueRoot.issues.getIssueById(id);
  const { isDragging, ref, handleRef } = useSortable({
    id,
    index,
    type: "issue",
    accept: "issue",
    group: stateId,
    disabled,
    data: { type: "issue", issueId: id, stateId },
  });
  if (!issue || issue.project_id !== projectId) return null;
  return (
    <div ref={ref} className={cn("touch-none", isDragging && "opacity-30")}>
      <Card ref={handleRef} className={disabled ? "cursor-wait" : "cursor-grab active:cursor-grabbing"}>
        <CardContent className="grid gap-2 p-3">
          <div className="flex items-center justify-between gap-2">
            <PortalForwardLink
              href={`/dashboard/operations/${projectId}/issues/${id}`}
              className="font-mono text-xs text-muted-foreground hover:underline"
              onClick={(e) => e.stopPropagation()}
            >
              {projectIdentifier}-{issue.sequence_id}
            </PortalForwardLink>
            <Badge variant={PRIORITY_VARIANT[issue.priority ?? "none"]} className="h-5 px-1.5 text-[10px] capitalize">
              {issue.priority ?? "none"}
            </Badge>
          </div>
          <PortalForwardLink href={`/dashboard/operations/${projectId}/issues/${id}`} className="text-sm hover:underline" onClick={(e) => e.stopPropagation()}>
            {issue.name}
          </PortalForwardLink>
        </CardContent>
      </Card>
    </div>
  );
}

function KanbanColumn({ state, issueIds, projectId, projectIdentifier, disabled }: { state: IState; issueIds: string[]; projectId: string; projectIdentifier?: string; disabled: boolean }) {
  const dropTarget = useDroppable({
    id: state.id,
    type: "issue-container",
    accept: "issue",
    collisionPriority: CollisionPriority.Low,
    disabled,
    data: { type: "issue-container", stateId: state.id },
  });
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2 px-1">
        <span className="size-2.5 rounded-full" style={{ backgroundColor: state.color }} />
        <span className="text-sm font-medium">{state.name}</span>
        <span className="text-xs text-muted-foreground">{issueIds.length}</span>
      </div>
      <div
        ref={dropTarget.ref}
        className={cn("flex min-h-16 flex-col gap-2 rounded-md p-1 transition-colors", dropTarget.isDropTarget && "bg-muted")}
      >
        {issueIds.map((id, index) => (
          <IssueCard key={id} id={id} index={index} stateId={state.id} projectId={projectId} projectIdentifier={projectIdentifier} disabled={disabled} />
        ))}
        {issueIds.length === 0 && <p className="px-1 py-2 text-xs text-muted-foreground">No issues.</p>}
      </div>
    </div>
  );
}

export const IssueKanbanBoard = observer(function IssueKanbanBoard({
  workspaceSlug,
  projectId,
  projectIdentifier,
  onRefreshError,
}: {
  workspaceSlug: string;
  projectId: string;
  projectIdentifier?: string;
  onRefreshError?: () => void;
}) {
  const issueRoot = store.issue;
  const projectIssues = issueRoot.projectIssues;
  const stateStore = issueRoot.rootStore.state;

  const states = (stateStore.getProjectStates(projectId) ?? []).slice().sort((a: IState, b: IState) => a.sequence - b.sequence);
  const [board, setBoard] = useState<Board>(() => buildBoard(states, projectIssues.groupedIssueIds));
  const liveBoard = useRef(board);
  const drag = useRef<{ issueId: string; updatedAt: string; before: Board } | null>(null);
  const active = useRef(false);
  const [runner] = useState(createBoardMoveRunner);
  const [savingMove, setSavingMove] = useState(false);

  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  function showBoard(next: Board) {
    liveBoard.current = next;
    setBoard(next);
  }

  // A store refresh must not overwrite the live drag mirror mid-gesture.
  useEffect(() => {
    if (!drag.current && !runner.isBusy()) showBoard(buildBoard(states, projectIssues.groupedIssueIds));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [states.map((s) => s.id).join(","), states.map((s) => (projectIssues.groupedIssueIds?.[s.id] as string[] | undefined)?.join(",") ?? "").join("|")]);

  function handleDragStart(event: DragStartEvent) {
    const source = event.operation.source;
    if (!source || source.type !== "issue" || runner.isBusy()) return;
    const issueId = String(source.id);
    const issue = issueRoot.issues.getIssueById(issueId);
    if (!issue || issue.project_id !== projectId || !issue.updated_at) return;
    drag.current = { issueId, updatedAt: issue.updated_at, before: liveBoard.current };
  }

  function handleDragOver(event: DragOverEvent) {
    const source = event.operation.source;
    if (source?.type === "issue" && drag.current?.issueId === String(source.id) && !runner.isBusy()) {
      showBoard(move(liveBoard.current, event));
    }
  }

  async function handleDragEnd(event: DragEndEvent) {
    const { source } = event.operation;
    const snapshot = drag.current;
    if (!source || source.type !== "issue" || !snapshot || snapshot.issueId !== String(source.id) || runner.isBusy()) return;
    drag.current = null;
    if (event.canceled || !event.operation.target) {
      showBoard(snapshot.before);
      return;
    }
    const { issueId, updatedAt, before } = snapshot;
    const fromStateId = findIssueColumn(before, issueId);
    const toStateId = findIssueColumn(liveBoard.current, issueId);
    if (!toStateId || !fromStateId || toStateId === fromStateId) return;

    const issue = issueRoot.issues.getIssueById(issueId);
    if (issue?.project_id !== projectId || issue.updated_at !== updatedAt) {
      showBoard(before);
      onRefreshError?.();
      return;
    }
    setSavingMove(true);
    const result = await runner.run({
      isCurrent: () => active.current,
      save: () => projectIssues.updateIssue(workspaceSlug, projectId, issueId, { state_id: toStateId, updated_at: updatedAt }),
      // Reload even after a confirmed save so the Board uses server ordering and grouping.
      refresh: () => projectIssues.fetchIssues(workspaceSlug, projectId, "mutation", { canGroup: true, perPageCount: 100, groupedBy: "state" }),
    });
    if (!active.current) return;
    if (result === "confirmed") showBoard(buildBoard(states, projectIssues.groupedIssueIds));
    if (result === "needs-refresh") {
      showBoard(before);
      onRefreshError?.();
    }
    setSavingMove(false);
  }

  if (states.length === 0) {
    return <p className="text-sm text-muted-foreground">No states yet for this project.</p>;
  }

  return (
    <DragDropProvider onDragStart={handleDragStart} onDragOver={handleDragOver} onDragEnd={handleDragEnd}>
      {savingMove && <p role="status" className="mb-2 text-sm text-muted-foreground">Saving move…</p>}
      <div aria-busy={savingMove} className="grid grid-flow-col auto-cols-[280px] gap-4 overflow-x-auto pb-2">
        {states.map((state) => (
          <KanbanColumn key={state.id} state={state} issueIds={board[state.id] ?? []} projectId={projectId} projectIdentifier={projectIdentifier} disabled={savingMove} />
        ))}
      </div>
    </DragDropProvider>
  );
});
