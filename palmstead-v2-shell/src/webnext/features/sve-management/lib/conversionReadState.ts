type RequiredRead = {
  status: 'pending' | 'success' | 'error';
  fetchStatus: 'idle' | 'fetching' | 'paused';
  data: unknown;
};

/** A failed or interrupted source is not an empty report. */
export function conversionReadState(reads: readonly RequiredRead[]) {
  if (reads.some((source) => source.status === 'error' || source.fetchStatus === 'paused')) return 'error';
  if (reads.some((source) => source.status !== 'success' || source.data === undefined)) return 'loading';
  return 'ready';
}
