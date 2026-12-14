import type { ContractDraft } from "../../../types/domain";
import type { EstateKey } from "../../../shared/lib/estates";

export function readContractDraftEstate(fieldValues?: Record<string, string>): EstateKey | "" {
  const estate = fieldValues?.contractSite;
  return estate === "nova-royal" || estate === "royal-palm" ? estate : "";
}

export function prepareContractDraftEstateSave(draft: ContractDraft, viewerKey: string, estate: EstateKey) {
  if (!viewerKey || draft.createdBy !== viewerKey || !draft.leadId || !Number.isFinite(Date.parse(draft.updatedAt))) {
    throw new Error("This draft is no longer available to save.");
  }
  if (estate !== "nova-royal" && estate !== "royal-palm") throw new Error("Choose an estate before saving.");
  return {
    id: draft.id,
    patch: { fieldValues: { ...draft.fieldValues, contractSite: estate } },
    expected: { createdBy: viewerKey, leadId: draft.leadId, updatedAt: draft.updatedAt },
  };
}
