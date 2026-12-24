"use client";

import { useState } from "react";
import Link from "next/link";
import { CheckCircle2, CircleDashed, FileText, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { useAllContractsForVault } from "../../features/contracts/hooks/useContractTemplates";
import { findActiveContractForLead } from "../../features/contracts/lib/contractVaultRecords";
import { useCanFulfilContracts, useCreateContractRequest, useContractRequests } from "../../features/contracts/hooks/useContractRequests";
import { useKycCompletenessSummary } from "../../features/contracts/hooks/useContractAi";
import { useSendContractToClient } from "../../features/contracts/hooks/useSendContractToClient";
import { pipelineContractPreviewHref, resolvePipelineContractRequest } from "../../features/contracts/lib/contractRequestIssuance";
import { LeadKycDialog } from "../../features/contracts/components/LeadKycDialog";
import { friendlyError } from "../lib/friendlyError";
import { fmtLongDate } from "../lib/format";
import { ESTATES, ESTATE_KEYS, type EstateKey } from "../lib/estates";
import type { Lead } from "../../types/domain";

// docs/plans/29-company-leads-full-system-blueprint.md Section 7.6,
// generalized for Pipeline and Client Database -- the Contract of Sale
// tab: KYC intake (reused verbatim from LeadKycDialog), a contract
// request, and the full real generate-PDF -> share-link -> SMS pipeline
// (Phase F). Fully lead-generic, no Company-Leads-specific logic.
export function ContractStatusSection({ lead }: { lead: Lead }) {
  const [kycOpen, setKycOpen] = useState(false);
  const [estateChoice, setEstateChoice] = useState<{ leadId: string; site: EstateKey } | null>(null);
  const contractSite = estateChoice?.leadId === lead.id ? estateChoice.site : "";
  const [sendError, setSendError] = useState<string | null>(null);
  const [delivery, setDelivery] = useState<{ leadId: string; smsOk: boolean; link: string; deliveryHeld: boolean; generationId: string } | null>(null);
  const contractsQuery = useAllContractsForVault(lead.id);
  const { data: contracts } = contractsQuery;
  const issuedHere = delivery?.leadId === lead.id;
  const requestsQuery = useContractRequests();
  const { data: requests } = requestsQuery;
  const createRequest = useCreateContractRequest();
  const canFulfil = useCanFulfilContracts();
  const sendContract = useSendContractToClient();
  const { data: completenessNote } = useKycCompletenessSummary(lead);

  const existingContract = findActiveContractForLead(contracts, lead.id);
  const { request: existingRequest, issue: issuanceIssue } = resolvePipelineContractRequest(requests ?? [], lead.id, contractSite);
  const previewHref = canFulfil && requestsQuery.isSuccess && contractsQuery.isSuccess
    ? pipelineContractPreviewHref(requests ?? [], lead.id)
    : null;
  const awaitingReplacement = existingRequest?.status === "allocation_reversed";
  const kycComplete = !!(lead.kyc?.idType && lead.kyc?.idNumber && lead.kyc?.contactName);

  async function generateAndSend() {
    if (!contractSite || !contractsQuery.isSuccess || !requestsQuery.isSuccess || issuanceIssue || existingContract || issuedHere) return;
    setSendError(null);
    setDelivery(null);
    try {
      const result = await sendContract.mutateAsync({ lead, contractSite, contractRequestId: existingRequest?.id ?? null });
      setDelivery({ leadId: lead.id, smsOk: result.smsOk, link: result.link, deliveryHeld: result.deliveryHeld, generationId: result.generationId });
    } catch (e) {
      setSendError(friendlyError(e, "Could not generate and send the contract"));
    }
  }

  const deliveryNotice = delivery?.leadId === lead.id && (
    <div className="space-y-2 text-sm">
      <p role="status" className="text-muted-foreground">
        {delivery.smsOk
          ? "Contract issued. The SMS provider accepted the client message."
          : delivery.deliveryHeld
            ? "Contract issued. No client SMS was sent because the current contact could not be verified. Confirm the client's details before sharing the saved PDF."
            : "Contract issued. Client SMS could not be confirmed. You can copy the download link below."}
      </p>
      {delivery.deliveryHeld && (
        <Button asChild type="button" variant="outline"><Link href={`/dashboard/contract-of-sale/vault?generation=${encodeURIComponent(delivery.generationId)}`}>Open saved contract</Link></Button>
      )}
      {!delivery.smsOk && !delivery.deliveryHeld && (
        <label className="block space-y-1">
          <span className="font-medium">Contract download link</span>
          <input className="w-full rounded-md border bg-background px-3 py-2" readOnly
            value={delivery.link} onFocus={(event) => event.currentTarget.select()} />
        </label>
      )}
    </div>
  );

  if (existingContract || issuedHere) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 font-normal">
            <FileText className="size-4" aria-hidden="true" />
            Contract of Sale
          </CardTitle>
          <CardDescription>{existingContract ? `Generated ${fmtLongDate(existingContract.generatedAt.slice(0, 10))} by ${existingContract.generatedByName}` : "Contract saved in the Vault."}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <Badge variant="outline" className="gap-1">
            <CheckCircle2 className="size-3.5" aria-hidden="true" />
            On file
          </Badge>
          <p className="text-sm text-muted-foreground">
            Open the Contract Vault to find the issued PDF and issuance log. If the allocation changed, ask Management to review and remove the old records from the active Vault before issuing a replacement.
          </p>
          <Button asChild type="button" variant="outline"><Link href="/dashboard/contract-of-sale/vault">Open Contract Vault</Link></Button>
          {deliveryNotice}
          {sendError && <p role="alert" className="text-sm text-destructive">{sendError}</p>}
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 font-normal">
          <FileText className="size-4" aria-hidden="true" />
          Contract of Sale
        </CardTitle>
        {contractsQuery.isSuccess && <CardDescription>No active contract is linked to this Pipeline record.</CardDescription>}
      </CardHeader>
      <CardContent className="space-y-3">
        {contractsQuery.isSuccess && <p className="text-xs text-muted-foreground">If the client previously signed as a walk-in, <Link className="underline" href="/dashboard/contract-of-sale/vault">check the Contract Vault</Link> by name or saved Plot ID before issuing again.</p>}
        <div className="flex items-center justify-between rounded-md border p-3 text-sm">
          <span className="flex items-center gap-2">
            {kycComplete ? <CheckCircle2 className="size-4 text-emerald-600" aria-hidden="true" /> : <CircleDashed className="size-4 text-muted-foreground" aria-hidden="true" />}
            KYC details {kycComplete ? "complete" : "incomplete"}
          </span>
          <Button type="button" variant="outline" size="sm" onClick={() => setKycOpen(true)}>
            {kycComplete ? "Edit KYC" : "Fill KYC"}
          </Button>
        </div>

        {completenessNote && <p className="rounded-md border border-dashed bg-muted/40 p-3 text-sm text-muted-foreground">{completenessNote}</p>}

        {existingRequest && !awaitingReplacement && (
          <div className="space-y-1">
            <Badge variant={existingRequest.status === "fulfilled" ? "default" : "outline"}>
              {existingRequest.status === "fulfilled" ? "Fulfilled — contract in progress" : "Request pending with Management"}
            </Badge>
            <p className="text-xs text-muted-foreground">
              Requested estate: {existingRequest.requestedEstate ? ESTATES[existingRequest.requestedEstate].name : "Not specified"}
            </p>
          </div>
        )}

        {(canFulfil || awaitingReplacement) && issuanceIssue && <p role="alert" className="text-sm text-destructive">{issuanceIssue}</p>}
        {canFulfil && contractsQuery.isError && <p role="alert" className="text-sm">Could not check issued contracts. <button type="button" className="underline" onClick={() => void contractsQuery.refetch()}>Retry</button></p>}
        {requestsQuery.isError && <p role="alert" className="text-sm">Could not check contract requests. <button type="button" className="underline" onClick={() => void requestsQuery.refetch()}>Retry</button></p>}
        {!awaitingReplacement && (canFulfil || !existingRequest) && <div className="grid max-w-sm gap-2">
          <label className="text-sm font-medium" htmlFor="pipeline-contract-estate">{existingRequest ? "Confirm the estate for issue" : "Enclave for this contract"}</label>
          <select id="pipeline-contract-estate" value={contractSite} disabled={sendContract.isPending || createRequest.isPending}
            aria-describedby="pipeline-contract-estate-help" className="w-full rounded-md border bg-background px-3 py-2 text-sm"
            onChange={(event) => {
              const site = ESTATE_KEYS.find(key => key === event.target.value);
              setEstateChoice(site ? { leadId: lead.id, site } : null);
              setSendError(null);
            }}>
            <option value="">Choose the contract estate</option>
            {ESTATE_KEYS.map(site => <option key={site} value={site}>{ESTATES[site].name}</option>)}
          </select>
          <p id="pipeline-contract-estate-help" className="text-xs text-muted-foreground">For a request, this records the preferred estate. To issue a contract, confirm the estate and terms agreed for the sale.</p>
        </div>}

        <div className="flex flex-wrap gap-2">
          {!awaitingReplacement && !existingRequest && (
            <Button
              type="button"
              variant="outline"
              disabled={!kycComplete || !requestsQuery.isSuccess || !contractsQuery.isSuccess || createRequest.isPending || sendContract.isPending}
              title={kycComplete ? undefined : "Fill in the client's KYC details first"}
              onClick={() => createRequest.mutate({ leadId: lead.id, requestedEstate: contractSite || null }, { onSuccess: () => setEstateChoice(null) })}
            >
              {createRequest.isPending ? "Requesting…" : "Request contract"}
            </Button>
          )}

          {previewHref && (
            <Button asChild variant="outline">
              <Link href={previewHref} prefetch={false}>
                <FileText className="size-4" aria-hidden="true" />
                Preview contract
              </Link>
            </Button>
          )}

          {canFulfil && !awaitingReplacement && (
            <Button
              type="button"
              disabled={!kycComplete || !contractSite || !contractsQuery.isSuccess || !requestsQuery.isSuccess || !!issuanceIssue || sendContract.isPending || createRequest.isPending}
              title={kycComplete ? undefined : "Fill in the client's KYC details first"}
              onClick={generateAndSend}
            >
              <Send className="size-4" aria-hidden="true" />
              {sendContract.isPending ? "Generating…" : "Generate & send to client"}
            </Button>
          )}
        </div>

        {createRequest.isError && <p role="alert" className="text-sm text-destructive">{friendlyError(createRequest.error, "Could not save the contract request")}</p>}
        {deliveryNotice}
        {sendError && <p className="text-sm text-destructive">{sendError}</p>}
      </CardContent>

      <LeadKycDialog lead={lead} open={kycOpen} onOpenChange={setKycOpen} />
    </Card>
  );
}
