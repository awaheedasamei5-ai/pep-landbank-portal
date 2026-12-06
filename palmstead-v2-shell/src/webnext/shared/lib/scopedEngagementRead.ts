export type EngagementWorkspace = "staff" | "master" | "company" | "related";
export type EngagementViewer = { key: string; role: string };
type Identified = { id: string };

export function sortedIds(ids: readonly string[]): string[] {
  return Array.from(new Set(ids.filter(Boolean))).sort();
}

export function isWorkspaceEnabled(workspace: EngagementWorkspace, viewer?: EngagementViewer | null): boolean {
  if (!viewer?.key) return false;
  if (workspace === "master") return viewer.role === "manager";
  if (workspace === "staff") return viewer.role === "agent" && viewer.key !== "company";
  return true;
}

export function workspaceMatchesLead(workspace: EngagementWorkspace, viewer: EngagementViewer, agent: string): boolean {
  if (!isWorkspaceEnabled(workspace, viewer)) return false;
  if (workspace === "company") return agent === "company";
  if (workspace === "staff") return agent === viewer.key;
  return true;
}

export function engagementKey(prefix: string, workspace: EngagementWorkspace, viewer?: EngagementViewer | null, ids?: readonly string[]) {
  return [prefix, "scoped-v2", workspace, viewer?.key ?? null, viewer?.role ?? null, ids ?? null] as const;
}

// Stable ordering plus exact totals prevent a default API row cap or an
// interrupted multi-page read from silently turning into a credible low total.
export async function readCompleteRows<T extends Identified>(
  readPage: (offset: number, limit: number) => Promise<{ rows: T[]; total: number | null }>,
  verify: (row: T) => boolean,
  pageSize = 250,
): Promise<T[]> {
  const rows: T[] = [];
  const seen = new Set<string>();
  let expected: number | undefined;
  do {
    const page = await readPage(rows.length, pageSize);
    if (page.total == null || !Number.isSafeInteger(page.total) || page.total < 0 || page.total > 50000 ||
        (expected !== undefined && expected !== page.total) || page.rows.length > pageSize ||
        rows.length + page.rows.length > page.total || (!page.rows.length && rows.length < page.total)) {
      throw new Error("This data changed or could not be loaded completely. Please retry.");
    }
    expected = page.total;
    for (const row of page.rows) {
      if (!row.id || seen.has(row.id) || !verify(row)) {
        throw new Error("This data could not be verified. Please retry.");
      }
      seen.add(row.id);
      rows.push(row);
    }
  } while (rows.length < expected);
  return rows;
}

// Keep each .in() well below URL limits and limit concurrent requests. If
// any shard fails, no partial result is ever returned to the UI.
export async function readForLeadIds<T>(
  ids: readonly string[],
  readChunk: (ids: string[]) => Promise<T[]>,
): Promise<T[]> {
  const unique = sortedIds(ids);
  const chunks = Array.from({ length: Math.ceil(unique.length / 75) }, (_, i) => unique.slice(i * 75, (i + 1) * 75));
  const rows: T[] = [];
  for (let i = 0; i < chunks.length; i += 2) {
    for (const result of await Promise.all(chunks.slice(i, i + 2).map(readChunk))) {
      rows.push(...result);
    }
  }
  return rows;
}

// RLS may expose a legitimately partial ledger (e.g. a payment posted
// before ownership moved). Never interpret completeness of that visible
// query as completeness of the account's cash figures. Tie its approved
// rows back to the current saved paid balance for each lead, in pesewas.
export function matchesApprovedLedger(
  leads: readonly { id: string; amtPaid: number }[],
  payments: readonly { leadId: string; amount: number }[],
): boolean {
  const byLead = new Map(leads.map((l) => [l.id, 0]));
  if (byLead.size !== leads.length) return false;
  for (const payment of payments) {
    const balance = byLead.get(payment.leadId);
    const pesewas = Math.round(payment.amount * 100);
    if (balance === undefined || !Number.isSafeInteger(pesewas) || !Number.isSafeInteger(balance + pesewas)) return false;
    byLead.set(payment.leadId, balance + pesewas);
  }
  return leads.every((lead) => byLead.get(lead.id) === Math.round(lead.amtPaid * 100));
}

export function summarizeRegisterBalances(leads: readonly { grandTotal: number; amtPaid: number }[]) {
  let pipeline = 0;
  let collected = 0;
  let outstanding = 0;
  for (const lead of leads) {
    const contract = Math.round(lead.grandTotal * 100);
    const paid = Math.round(lead.amtPaid * 100);
    pipeline += contract;
    collected += paid;
    outstanding += Math.max(contract - paid, 0);
  }
  return { pipelineValue: pipeline / 100, collected: collected / 100, outstanding: outstanding / 100 };
}
