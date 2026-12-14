import type { ContractRequest } from "../../../types/domain";
import type { EstateKey } from "../../../shared/lib/estates";

export function resolvePipelineContractRequest(
  requests: readonly ContractRequest[],
  leadId: string,
  estate: EstateKey | "",
): { request: ContractRequest | null; issue: string | null } {
  const related = requests.filter((request) => request.leadId === leadId);
  const pending = related.filter((request) => request.status === "pending");
  const request = pending[0] ?? related[0] ?? null;
  if (pending.length > 1) {
    return { request, issue: "This client has multiple pending requests. Review them before issuing the contract." };
  }
  if (request?.status === "allocation_reversed") {
    return { request, issue: "The allocation changed. Confirm the replacement plot before issuing the contract from this request." };
  }
  if (request?.contractGenerationId || request?.generatedAt) {
    return { request, issue: "A contract has already been generated for this request. Review it in the Contract Vault." };
  }
  if (estate && request?.requestedEstate && request.requestedEstate !== estate) {
    return { request, issue: "The selected estate does not match the contract request. Review the request before issuing the contract." };
  }
  return { request, issue: null };
}

function isPendingPreviewRequest(request: ContractRequest | null | undefined): request is ContractRequest {
  return !!request && request.status === "pending" && !request.generatedAt && !request.contractGenerationId;
}

export function contractRequestPreviewHref(request: ContractRequest | null | undefined): string | null {
  return isPendingPreviewRequest(request)
    ? `/dashboard/contract-of-sale/generate?request=${encodeURIComponent(request.id)}`
    : null;
}

export function pipelineContractPreviewHref(requests: readonly ContractRequest[], leadId: string): string | null {
  const candidate = resolvePipelineContractRequest(requests, leadId, "");
  return candidate.issue ? null : contractRequestPreviewHref(candidate.request);
}

// Resolve IDs against the viewer's existing request and lead scopes, never
// against an estate or lead supplied by the URL.
export function resolveContractRequestPreview<T extends { id: string }>(
  requests: readonly ContractRequest[], leads: readonly T[], requestId: string,
): { request: ContractRequest; lead: T } | null {
  const request = requests.find((candidate) => candidate.id === requestId);
  if (!isPendingPreviewRequest(request)) return null;
  const lead = leads.find((candidate) => candidate.id === request.leadId);
  return lead ? { request, lead } : null;
}
