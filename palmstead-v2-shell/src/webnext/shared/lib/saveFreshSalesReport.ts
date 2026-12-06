import type { QueryState } from "@tanstack/react-query";

type ReportRevision<TData> = Pick<
  QueryState<TData>,
  "data" | "dataUpdatedAt" | "dataUpdateCount" | "fetchStatus" | "isInvalidated" | "status"
>;

function isCurrent<TData>(state: ReportRevision<TData> | undefined, displayed: TData) {
  return !!state && state.status === "success" && state.fetchStatus === "idle" &&
    !state.isInvalidated && state.data === displayed;
}

/**
 * Export the report the user actually selected, only if its source data is
 * still current. A realtime invalidation can arrive during asynchronous PDF
 * generation, so check the live query cache again immediately before saving.
 */
export async function saveFreshSalesReport<TData, TPdf>({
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
  const before = read();
  if (!before || !isCurrent(before, displayed)) {
    throw new Error("The report is updating or unavailable. Wait for the latest totals, then try again.");
  }
  const pdf = await build();
  const after = read();
  if (!after || !isCurrent(after, displayed) || after.dataUpdateCount !== before.dataUpdateCount ||
      after.dataUpdatedAt !== before.dataUpdatedAt) {
    throw new Error("The report changed while the PDF was preparing. Download it again to include the latest totals.");
  }
  save(pdf);
}
