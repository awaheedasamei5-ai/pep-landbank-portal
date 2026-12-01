export const PENDING_APPROVAL_PAGE_SIZE = 25;

export type PendingApprovalCursor = {
  createdAt: string | null;
  id: string;
  expectedRemaining: number;
};

type OrderedRow = { id: string; created_at: string | null; status: string; agent_key: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TIMESTAMP = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}:\d{2})$/;

function orderKey(createdAt: string | null, id: string) {
  if (!UUID.test(id)) throw new Error("The approval queue response was inconsistent.");
  if (createdAt === null) return { microseconds: null, id };
  const match = TIMESTAMP.exec(createdAt);
  if (!match) throw new Error("The approval queue response was inconsistent.");
  const milliseconds = Date.parse(match[1] + match[3]);
  if (!Number.isFinite(milliseconds)) throw new Error("The approval queue response was inconsistent.");
  const microseconds = BigInt(milliseconds) * BigInt(1000) + BigInt((match[2] ?? "").padEnd(6, "0"));
  return { microseconds, id };
}

function compareOrder(left: ReturnType<typeof orderKey>, right: ReturnType<typeof orderKey>): number {
  if (left.microseconds !== right.microseconds) {
    if (left.microseconds === null) return 1;
    if (right.microseconds === null) return -1;
    return left.microseconds < right.microseconds ? -1 : 1;
  }
  return left.id < right.id ? -1 : Number(left.id !== right.id);
}

export function validatePendingApprovalPage(
  rows: readonly OrderedRow[],
  count: number | null,
  after: PendingApprovalCursor | null,
  ownerKey: string | null,
): PendingApprovalCursor | undefined {
  if (
    count === null || !Number.isSafeInteger(count) || count < 0 ||
    rows.length !== Math.min(count, PENDING_APPROVAL_PAGE_SIZE) ||
    (after !== null && count !== after.expectedRemaining)
  ) {
    throw new Error("The approval queue changed or did not return a full page.");
  }

  let previous = after ? orderKey(after.createdAt, after.id) : null;
  const seen = new Set<string>();
  for (const row of rows) {
    if (row.status !== "pending" || (ownerKey !== null && row.agent_key !== ownerKey) || seen.has(row.id)) {
      throw new Error("The approval queue response was inconsistent.");
    }
    const key = orderKey(row.created_at, row.id);
    if (previous && compareOrder(key, previous) <= 0) {
      throw new Error("The approval queue response was inconsistent.");
    }
    previous = key;
    seen.add(row.id);
  }

  if (rows.length >= count) return undefined;
  const last = rows[rows.length - 1];
  return { createdAt: last.created_at, id: last.id, expectedRemaining: count - rows.length };
}

export function uniquePendingApprovalRows(rows: readonly { id: string }[]): boolean {
  return new Set(rows.map((row) => row.id)).size === rows.length;
}
