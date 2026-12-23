import type { SupabaseClient } from "@supabase/supabase-js";
import { mapContractGenerationRow, mapContractRow } from "../../../data/mappers";

type RawRow = Record<string, unknown>;
type Page = { data: RawRow[] | null; count: number | null; error: unknown };
const PAGE_SIZE = 200;

// Stable ID ordering, explicit count, and duplicate verification: a capped or
// interrupted result must never masquerade as a complete searchable Vault.
export async function readCompleteVaultPages(readPage: (from: number, to: number) => PromiseLike<Page>): Promise<RawRow[]> {
  const rows: RawRow[] = [];
  const ids = new Set<string>();
  let expected: number | null = null;
  while (expected === null || rows.length < expected) {
    const page = await readPage(rows.length, rows.length + PAGE_SIZE - 1);
    if (page.error) throw page.error;
    if (typeof page.count !== "number" || !Number.isSafeInteger(page.count) || page.count < 0 ||
      (expected !== null && expected !== page.count) || !Array.isArray(page.data)) {
      throw new Error("The Contract Vault changed or could not be fully checked. Retry.");
    }
    expected = page.count;
    if (page.data.length > PAGE_SIZE || rows.length + page.data.length > expected ||
      (page.data.length === 0 && rows.length < expected)) throw new Error("The Contract Vault returned an incomplete page. Retry.");
    for (const row of page.data) {
      if (typeof row.id !== "string" || !row.id || ids.has(row.id)) throw new Error("The Contract Vault changed while loading. Retry.");
      ids.add(row.id);
      rows.push(row);
    }
  }
  return rows;
}

const GENERATION_COLUMNS = [
  "id", "contract_request_id", "lead_id", "client_name", "template_id", "template_version_id",
  "version_number_snapshot", "pdf_storage_path", "generated_by", "generated_by_name", "generated_at",
  "voided_at", "voided_by", "void_reason",
  "vault_site:field_values_snapshot->contractSite",
  "vault_plot_id:field_values_snapshot->registrationPlotId",
  "vault_revision:field_values_snapshot->revisionOfGenerationId",
].join(",");
const LOG_COLUMNS = "id,lead_id,client_name,agent_key,created_by,created_by_name,created_at,voided_at,voided_by,void_reason";

export async function readVaultGenerations(client: SupabaseClient, leadId?: string, signal?: AbortSignal) {
  const rows = await readCompleteVaultPages((from, to) => {
    let request = client.from("contract_generations").select(GENERATION_COLUMNS,{ count: "exact" }).order("id");
    if (leadId) request = request.eq("lead_id", leadId);
    if (signal) request = request.abortSignal(signal);
    return request.range(from, to) as unknown as PromiseLike<Page>;
  });
  return rows.map(row => mapContractGenerationRow({
    ...row, content_snapshot: [], field_values_snapshot: Object.fromEntries([
      ["contractSite",row.vault_site], ["registrationPlotId",row.vault_plot_id], ["revisionOfGenerationId",row.vault_revision],
    ].filter(([,value])=>typeof value==="string")),
  }));
}

export async function readVaultLogs(client: SupabaseClient, leadId?: string, signal?: AbortSignal) {
  const rows = await readCompleteVaultPages((from,to)=>{
    let request = client.from("contracts").select(LOG_COLUMNS,{count:"exact"}).order("id");
    if (leadId) request = request.eq("lead_id",leadId);
    if (signal) request = request.abortSignal(signal);
    return request.range(from,to) as unknown as PromiseLike<Page>;
  });
  return rows.map(mapContractRow);
}

// Exact fresh lead-scoped check before issuing or texting a new contract.
// No historical snapshots or other buyers' records are needed for this check.
export async function hasActiveContractForLead(client: SupabaseClient, leadId: string): Promise<boolean> {
  if (!leadId) throw new Error("The client must be identified before checking the Contract Vault.");
  const [pdfs,logs] = await Promise.all(["contract_generations","contracts"].map(table =>
    client.from(table).select("id").eq("lead_id",leadId).is("voided_at",null).limit(1)));
  if (pdfs.error || logs.error || !Array.isArray(pdfs.data) || !Array.isArray(logs.data)) {
    throw new Error("The client's Contract Vault could not be verified. Try again before issuing.");
  }
  return pdfs.data.length > 0 || logs.data.length > 0;
}
