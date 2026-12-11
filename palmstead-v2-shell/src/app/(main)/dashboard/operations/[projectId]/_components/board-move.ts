export type IssueBoard = Record<string, string[]>;

export function findIssueColumn(board: IssueBoard, issueId: string) {
  return Object.keys(board).find((column) => board[column].includes(issueId));
}

export function createBoardMoveRunner() {
  let busy = false;
  return {
    isBusy: () => busy,
    async run({
      isCurrent,
      save,
      refresh,
    }: {
      isCurrent: () => boolean;
      save: () => PromiseLike<unknown>;
      refresh: () => PromiseLike<unknown>;
    }): Promise<"confirmed" | "needs-refresh" | "busy" | "left-board"> {
      if (busy) return "busy";
      if (!isCurrent()) return "left-board";
      busy = true;
      try {
        await save();
        if (!isCurrent()) return "left-board";
        await refresh();
        return isCurrent() ? "confirmed" : "left-board";
      } catch {
        return isCurrent() ? "needs-refresh" : "left-board";
      } finally {
        busy = false;
      }
    },
  };
}
