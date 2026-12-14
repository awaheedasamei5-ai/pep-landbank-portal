import type { ContractDraft } from "../../../types/domain";

export function contractDraftHref(draftId: string): string {
  return `/dashboard/contract-of-sale/generate?draft=${encodeURIComponent(draftId)}`;
}

export function resolveContractDraftResume<T extends { id: string }>(
  drafts: readonly ContractDraft[], leads: readonly T[], draftId: string, viewerKey: string,
): { draft: ContractDraft; lead: T } | null {
  if (!draftId || !viewerKey) return null;
  const draft = drafts.find((candidate) => candidate.id === draftId && candidate.createdBy === viewerKey);
  if (!draft?.leadId) return null;
  const lead = leads.find((candidate) => candidate.id === draft.leadId);
  return lead ? { draft, lead } : null;
}
