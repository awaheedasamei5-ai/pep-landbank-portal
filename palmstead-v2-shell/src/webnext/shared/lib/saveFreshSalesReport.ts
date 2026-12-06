import type { QueryState } from "@tanstack/react-query";

type ReportRevision<TData> = Pick<
  QueryState<TData>,
  "data" | "dataUpdatedAt" | "dataUpdateCount" | "fetchStatus" | "isInvalidated" | "status"
>;

function isCurrent<TData>(state: ReportRevision<TData> | undefined, displayed: TData) {
  return !!state && state.status === "success" && state.fetchStatus === "idle" &&
    !state.isInvalidated && state.data === displayed;
}

type ReportSource = {
  displayed: unknown;
  read: () => ReportRevision<unknown> | undefined;
};

/**
 * Export only the exact report source revisions that are currently readable.
 * A realtime invalidation can arrive while generating the file, so recheck
 * every source before the synchronous save. This never refetches by itself.
 */
export async function saveFreshReport<TPdf>({ sources, build, save }: {
  sources: readonly ReportSource[];
  build: () => Promise<TPdf>;
  save: (pdf: TPdf) => void;
}): Promise<void> {
  if (!sources.length) throw new Error("No report data is available to download.");
  const before = sources.map(({ displayed, read }) => {
    const state = read();
    if (!state || !isCurrent(state, displayed)) {
      throw new Error("The report is updating or unavailable. Wait for the latest totals, then try again.");
    }
    return state;
  });
  const pdf = await build();
  for (const [i, { displayed, read }] of sources.entries()) {
    const after = read();
    if (!after || !isCurrent(after, displayed) || after.dataUpdateCount !== before[i].dataUpdateCount ||
        after.dataUpdatedAt !== before[i].dataUpdatedAt) {
      throw new Error("The report changed while the PDF was preparing. Download it again to include the latest totals.");
    }
  }
  save(pdf);
}

export function saveFreshSalesReport<TData, TPdf>({
  displayed,
  read,
  build,
  save,
}: {
  displayed: TData;
  read: () => ReportRevision<TData> | undefined;
  build: () => Promise<TPdf>;
  save: (pdf: TPdf) => void;
}): Promise<void> {
  return saveFreshReport({ sources: [{ displayed, read }], build, save });
}
