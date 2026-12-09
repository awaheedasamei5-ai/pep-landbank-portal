export type OperationsProjectTab = "list" | "board" | "cycles" | "modules" | "views" | "settings";

type ProjectTabReads = {
  states: () => PromiseLike<unknown>;
  labels: () => PromiseLike<unknown>;
  views: () => PromiseLike<unknown>;
  issues: (groupByState: boolean) => PromiseLike<unknown>;
};

export async function loadOperationsProjectTab(
  tab: OperationsProjectTab,
  canManage: boolean,
  reads: ProjectTabReads,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  if (tab === "list" || (tab === "board" && canManage)) {
    await Promise.all([reads.states(), reads.issues(tab === "board")]);
  } else if (canManage && tab === "views") {
    await reads.views();
  } else if (canManage && tab === "settings") {
    await Promise.all([reads.states(), reads.labels()]);
  }
  signal.throwIfAborted();
}
