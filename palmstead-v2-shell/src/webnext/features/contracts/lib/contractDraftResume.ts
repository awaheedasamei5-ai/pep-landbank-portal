import { isCatalogSalesPlotType } from '../../../shared/lib/plotSizeCatalog.ts';
import type { ContractDraft, SalesPlotType } from "../../../types/domain";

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

// Linked drafts and corrected copies are for the original contract terms.
export function restoreContractPlots(
  snapshot: Record<string, string> | undefined,
  lead: { plotType: SalesPlotType; noPlots: number },
): { plotType: SalesPlotType; count: string } {
  const savedType = snapshot?.plotType;
  const plotType = savedType === "Full Plot" || savedType === "Half Plot" || isCatalogSalesPlotType(savedType) ? savedType : lead.plotType;
  return {
    plotType,
    count: snapshot?.noPlots ?? String((lead.noPlots || 1) / (lead.plotType === "Half Plot" ? 0.5 : 1)),
  };
}
