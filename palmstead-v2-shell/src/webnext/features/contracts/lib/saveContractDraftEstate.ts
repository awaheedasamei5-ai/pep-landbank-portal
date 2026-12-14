import { requireSupabase } from "@/lib/supabase.client";
import type { ContractDraft } from "../../../types/domain";
import type { EstateKey } from "../../../shared/lib/estates";
import { prepareContractDraftEstateSave } from "./contractDraftEstate";

export async function saveContractDraftEstate(draft: ContractDraft, viewerKey: string, estate: EstateKey) {
  const { id, patch, expected } = prepareContractDraftEstateSave(draft, viewerKey, estate);
  const nextTimestamp = new Date(Math.max(Date.now(), Date.parse(expected.updatedAt) + 1)).toISOString();
  const { data, error } = await requireSupabase()
    .from("contract_drafts")
    .update({ field_values: patch.fieldValues, updated_at: nextTimestamp })
    .eq("id", id)
    .eq("created_by", expected.createdBy)
    .eq("lead_id", expected.leadId)
    .eq("updated_at", expected.updatedAt)
    .select("updated_at, field_values")
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("The draft changed or is no longer accessible. Review the latest version before saving.");
  return { updatedAt: data.updated_at as string, fieldValues: data.field_values as Record<string, string> };
}
