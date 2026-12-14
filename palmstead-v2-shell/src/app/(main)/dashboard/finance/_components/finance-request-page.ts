export const REQUEST_PAGE_SIZE = 25;

export function completeRequestPage<T>(
  result: { data: unknown; count: number | null; error: unknown },
  page: number,
): { rows: T[]; count: number; pages: number } {
  if (
    result.error ||
    !Number.isSafeInteger(page) ||
    page < 0 ||
    typeof result.count !== "number" ||
    !Number.isSafeInteger(result.count) ||
    result.count < 0 ||
    !Array.isArray(result.data)
  ) {
    throw new Error("The request register could not verify its page and total.");
  }
  const expected = Math.max(0, Math.min(REQUEST_PAGE_SIZE, result.count - page * REQUEST_PAGE_SIZE));
  if (result.data.length !== expected || (page > 0 && expected === 0)) {
    throw new Error("The request register returned an incomplete page. Refresh and try again.");
  }
  return {
    rows: result.data as T[],
    count: result.count,
    pages: Math.max(1, Math.ceil(result.count / REQUEST_PAGE_SIZE)),
  };
}
