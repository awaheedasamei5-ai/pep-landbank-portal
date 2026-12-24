"use client";

import { CASH_PLOT_SIZES, cashCatalogPrice, isCashPlotSize, isValidCatalogPrice, isCatalogSalesPlotType, type CashPlotSize } from "../../../shared/lib/plotSizeCatalog";

import { useEffect, useId, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { Eye, FileDown, UserPlus, ExternalLink, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PageHeader } from "@/components/page-header";
import { useAllLeads } from "../../payments/hooks/useLogPayment";
import { useCanAdministerContracts, useCanFulfilContracts, useContractRequests } from "../hooks/useContractRequests";
import { ContractIssuanceUnconfirmed, useContracts, useGenerateContract, usePrepareContractDocument, type GenerateContractInput, type PreparedContractDocument } from "../hooks/useContracts";
import { useContractTemplates, usePublishedContractTemplateVersions, useContractGenerations } from "../hooks/useContractTemplates";
import { computeLeadQuotationTotals } from "../../quotation/lib/quotationLogic";
import { useConfig } from "../../manager/hooks/useConfigSettings";
import { useSessionStore } from "../../../auth/useSessionStore";
import { getSupabaseClient } from "../../../data/client";
import { readContractLedgerForReview } from "../lib/readContractLedgerForReview";
import { NOVA_ROYAL_PLOT_ID_MAX_LENGTH } from "../lib/novaRoyalLegal";
import { CONTRACT_REGISTRATION_PAYMENT_METHODS } from "../lib/contractPaymentPdfOptions";
import { resolveContractPayment, type ContractLedgerSnapshot, type ContractPaymentPurpose } from "../lib/contractPaymentBasis";
import { ghs } from "../../../shared/lib/format";
import { ContractHistoryPanel } from "../components/ContractHistoryPanel";
import { GroupPurchaseForm } from "../components/GroupPurchaseForm";
import { ContractPurchaserFields } from "../components/ContractPurchaserFields";
import { ContractWorkspaceSections } from "../components/ContractWorkspaceSections";
import { ContractPdfPreview, type PdfReviewProgress } from "../components/ContractPdfPreview";
import { ContractIndividualClauses } from "../components/ContractIndividualClauses";
import type { ContractClauseOverrides } from "../lib/contractClauseOverrides";
import { useContractDrafts, useDeleteContractDraft } from "../hooks/useContractDrafts";
import { useContractWorkspaceDraft, useDeleteContractWorkspaceDraft, useSaveContractWorkspaceDraft } from "../hooks/useContractWorkspaceDraft";
import { contractDraftReference } from "../lib/contractDraftReference";
import { contractClauseOptions, type ContractSite } from "../lib/contractPdf";
import { friendlyError } from "../../../shared/lib/friendlyError";
import { ESTATES } from "../../../shared/lib/estates";
import { resolveContractRequestPreview } from "../lib/contractRequestIssuance";
import { readContractDraftEstate } from "../lib/contractDraftEstate";
import { resolveContractDraftResume, restoreContractPlots } from "../lib/contractDraftResume";
import type { ContractDraft, ContractRequest, Lead, SalesPlotType, PaymentPlan } from "../../../types/domain";

function snapshotMoney(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const amount = Number(value.replace(/[^\d.-]/g, ""));
  return Number.isFinite(amount) ? amount : undefined;
}

function walkInFromSnapshot(fields: Record<string, string>, profileKey: string): Lead {
  const plotType: SalesPlotType = fields.plotType === "Half Plot" ? "Half Plot" : "Full Plot";
  const plotCount = Math.max(1, Number(fields.noPlots) || 1);
  const months = Number(fields.paymentPlanMonths);
  const paymentPlan: PaymentPlan = months === 3 || months === 6 || months === 9 || months === 12 ? `${months} Months` : "Full Payment";
  return {
    id: `walkin-copy-${crypto.randomUUID()}`,
    agent: profileKey,
    name: fields.clientLegalName || "",
    contact: fields.clientContact || "",
    address: fields.clientAddress || "",
    date: new Date().toISOString().slice(0, 10),
    plotType,
    noPlots: plotCount * (plotType === "Half Plot" ? 0.5 : 1),
    paymentPlan,
    grandTotal: snapshotMoney(fields.grandTotal),
    depositTarget: snapshotMoney(fields.depositAmount),
    amtPaid: snapshotMoney(fields.amountPaidToDate) ?? 0,
    stage: "2A",
    kyc: {
      address: fields.clientAddress || "",
      nationality: fields.kycNationality || "",
      occupation: fields.kycOccupation || "",
      idType: fields.kycIdType || "",
      idNumber: fields.kycIdNumber || "",
      contactName: fields.kycContactName || "",
      contactPhone: fields.kycContactPhone || "",
      landUsage: fields.kycLandUsage || "",
    },
  } as Lead;
}

// Standalone generator for the real Contract of Sale PDF (index.html's
// buildContractOfSalePDF). Gated the same way v1's canManageContracts()
// gates the real "Contract of Sale APP": manager or the 'elizabeth' key
// only, matching contracts_ins RLS. Native shadcn rebuild of web-next's
// ContractGeneratorScreen.
export function ContractGeneratorScreen() {
  const canGenerate = useCanFulfilContracts();
  const params = useSearchParams();
  const requestId = params.get("request");
  const draftId = params.get("draft");
  const correctionId = params.get("correct") ?? params.get("copy");
  const [mode, setMode] = useState<"single" | "group">("single");

  if (!canGenerate) {
    return (
      <div>
        <PageHeader title="Generate Contract" description="You don't have access to this. Ask a manager if you need it." />
      </div>
    );
  }
  if (requestId !== null) return <RequestContractPreview key={requestId} requestId={requestId} />;
  if (draftId !== null) return <ResumeContractDraft key={draftId} draftId={draftId} />;

  if (correctionId !== null) return <ContractCorrection key={correctionId}
    sourceId={correctionId} expectedLeadId={params.get("lead")} />;

  return <div>
    <div className="mb-4 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap" aria-label="Purchase type" role="group">
      <Button className="h-auto min-h-12 whitespace-normal px-2 sm:min-h-9 sm:px-4" type="button" variant={mode === "single" ? "default" : "outline"} aria-pressed={mode === "single"} onClick={() => setMode("single")}>Single purchaser</Button>
      <Button className="h-auto min-h-12 whitespace-normal px-2 sm:min-h-9 sm:px-4" type="button" variant={mode === "group" ? "default" : "outline"} aria-pressed={mode === "group"} onClick={() => setMode("group")}>Group purchase</Button>
    </div>
    {mode === "group" ? <GroupPurchaseForm /> : <ContractGeneratorInner />}
  </div>;
}

function RequestContractPreview({ requestId }: { requestId: string }) {
  const requests = useContractRequests();
  const leads = useAllLeads();
  const result = requests.isSuccess && leads.isSuccess
    ? resolveContractRequestPreview(requests.data, leads.data, requestId)
    : null;
  return (
    <div>
      <PageHeader title="Preview requested contract" description="Review the client and choose the agreed estate. This preview does not issue a contract or send a text."
        action={<Button asChild variant="outline"><Link href="/dashboard/contract-of-sale/requests">Back to requests</Link></Button>} />
      <Card><CardContent className="pt-6">
        {requests.isError || leads.isError ? (
          <div role="alert" className="space-y-2">
            <p>Could not verify the request and client.</p>
            <Button type="button" variant="outline" onClick={() => { void requests.refetch(); void leads.refetch(); }}>Retry</Button>
          </div>
        ) : requests.isPending || leads.isPending ? (
          <p role="status">Checking the contract request…</p>
        ) : result ? (
          <SelectedLeadPreview key={result.lead.id} lead={result.lead} isWalkIn={false}
            correctionSourceId={null} previewRequest={result.request} />
        ) : (
          <p role="alert">This request is no longer pending or the client is not available to your account.</p>
        )}
      </CardContent></Card>
    </div>
  );
}

function ResumeContractDraft({ draftId }: { draftId: string }) {
  const viewerKey = useSessionStore((state) => state.profile?.key ?? "");
  const drafts = useContractDrafts();
  const privateDraft = useContractWorkspaceDraft(draftId);
  const leads = useAllLeads();
  const workspace = privateDraft.data;
  const legacyResult = privateDraft.isSuccess && !workspace && drafts.isSuccess && leads.isSuccess
    ? resolveContractDraftResume(drafts.data, leads.data, draftId, viewerKey)
    : null;
  const linkedLead = workspace?.leadId ? leads.data?.find((candidate) => workspace.leadId === candidate.id) : undefined;
  const [walkInLead, setWalkInLead] = useState<Lead | null>(null);
  useEffect(() => {
    if (workspace && !workspace.payload.correctionSourceId && !workspace.leadId && viewerKey) setWalkInLead(walkInFromSnapshot(workspace.payload, viewerKey));
  }, [workspace?.id, viewerKey]);
  const failed = privateDraft.isError || ((!workspace || !!workspace.leadId) && leads.isError) || (!workspace && drafts.isError);
  const loading = privateDraft.isPending || ((!workspace || !!workspace.leadId) && leads.isPending) || (!workspace && drafts.isPending);
  if (privateDraft.isSuccess && workspace?.payload.correctionSourceId) {
    return <ContractCorrection key={workspace.id} sourceId={workspace.payload.correctionSourceId}
      expectedLeadId={workspace.leadId} draft={workspace} />;
  }
  return (
    <div>
      <PageHeader title="Resume contract draft" description="Continue editing without changing the client or issuing a contract."
        action={<Button asChild variant="outline"><Link href="/dashboard/contract-of-sale/drafts">Back to drafts</Link></Button>} />
      <Card><CardContent className="pt-6">
        {failed ? (
          <div role="alert" className="space-y-2">
            <p>Could not verify the saved draft and its client.</p>
            <Button type="button" variant="outline" onClick={() => { void privateDraft.refetch(); void drafts.refetch(); void leads.refetch(); }}>Retry</Button>
          </div>
        ) : loading || (workspace && !workspace.leadId && !walkInLead) ? (
          <p role="status">Loading the saved draft…</p>
        ) : workspace && (workspace.leadId ? linkedLead : walkInLead) ? (
          <SelectedLeadPreview key={workspace.id} lead={linkedLead ?? walkInLead!} isWalkIn={!workspace.leadId}
            copyFields={workspace.payload} workspaceIdentity={{ id: workspace.id, updatedAt: workspace.updatedAt }}
            correctionSourceId={null} />
        ) : legacyResult ? (
          <SelectedLeadPreview key={legacyResult.draft.id} lead={legacyResult.lead} isWalkIn={false}
            resumedDraft={legacyResult.draft} copyFields={legacyResult.draft.fieldValues} correctionSourceId={null} />
        ) : (
          <p role="alert">This draft or its original client is not available to your account.</p>
        )}
      </CardContent></Card>
    </div>
  );
}

function ContractCorrection({ sourceId, expectedLeadId, draft }: {
  sourceId: string;
  expectedLeadId: string | null;
  draft?: { id: string; updatedAt: string; payload: Record<string, string> };
}) {
  const generations = useContractGenerations();
  const source = generations.isSuccess
    ? generations.data.find((item) => item.id === sourceId && !item.voidedAt && item.pdfStoragePath)
    : undefined;
  const sourceMatches = !!source && source.leadId === expectedLeadId;
  const needsLead = sourceMatches && expectedLeadId !== null;
  const leads = useAllLeads(needsLead);
  const lead = needsLead && leads.isSuccess ? leads.data.find((item) => item.id === expectedLeadId) : undefined;
  const viewerKey = useSessionStore((state) => state.profile?.key ?? "");
  const failed = generations.isError || generations.isPaused || (needsLead && (leads.isError || leads.isPaused));
  const loading = generations.isPending || (needsLead && leads.isPending);
  const fields = draft?.payload ?? source?.fieldValuesSnapshot;
  const identity = draft ? { id: draft.id, updatedAt: draft.updatedAt } : undefined;
  return (
    <div>
      <PageHeader title={draft ? "Resume contract correction" : "Correct issued contract"}
        description="This correction stays with the original purchaser."
        action={<Button asChild variant="outline" className="min-h-12 sm:min-h-9">
          <Link href="/dashboard/contract-of-sale/vault">Return to Contract Vault</Link>
        </Button>} />
      <Card><CardContent className="px-3 pt-4 sm:px-6 sm:pt-6">
        {failed ? (
          <div role="alert" className="space-y-2">
            <p>Could not verify the original contract and purchaser.</p>
            <Button type="button" variant="outline" className="min-h-12 sm:min-h-9" onClick={() => {
              void generations.refetch();
              if (needsLead) void leads.refetch();
            }}>Retry</Button>
          </div>
        ) : loading ? (
          <p role="status">Checking the original contract and purchaser…</p>
        ) : sourceMatches && fields && lead ? (
          <SelectedLeadPreview key={lead.id} lead={lead} isWalkIn={false} copyFields={fields}
            correctionSourceId={sourceId} workspaceIdentity={identity} />
        ) : sourceMatches && fields && expectedLeadId === null && viewerKey ? (
          <StandaloneCorrection key={viewerKey} viewerKey={viewerKey} fields={fields}
            sourceId={sourceId} workspaceIdentity={identity} />
        ) : (
          <p role="alert">The original contract or linked purchaser is not available to your account.</p>
        )}
      </CardContent></Card>
    </div>
  );
}

function StandaloneCorrection({ viewerKey, fields, sourceId, workspaceIdentity }: {
  viewerKey: string; fields: Record<string, string>; sourceId: string;
  workspaceIdentity?: { id: string; updatedAt: string };
}) {
  const [lead] = useState(() => walkInFromSnapshot(fields, viewerKey));
  return <SelectedLeadPreview lead={lead} isWalkIn copyFields={fields}
    correctionSourceId={sourceId} workspaceIdentity={workspaceIdentity} />;
}

function ContractGeneratorInner() {
  const searchParams = useSearchParams();
  const resumeLeadId = searchParams.get("lead");
  const { data: leads } = useAllLeads();
  const contractHistory = useContracts();
  const [query, setQuery] = useState("");
  const [selectedLead, setSelectedLead] = useState<Lead | null>(null);
  const [isWalkIn, setIsWalkIn] = useState(false);
  const [walkInOpen, setWalkInOpen] = useState(false);

  // A regular lead link opens an accessible client without binding a saved draft.
  useEffect(() => {
    if (selectedLead || !resumeLeadId || !leads) return;
    const match = leads.find((l) => l.id === resumeLeadId);
    if (match) setSelectedLead(match);
  }, [resumeLeadId, leads, selectedLead]);

  const q = query.trim().toLowerCase();
  const matches = q ? (leads ?? []).filter((l) => l.name.toLowerCase().includes(q) || l.contact.includes(q)).slice(0, 8) : [];

  function reset() {
    setSelectedLead(null);
    setIsWalkIn(false);
    setWalkInOpen(false);
  }

  return (
    <div>
      <PageHeader title="Generate Contract" description="Find a client or start a standalone contract. Review the PDF before issuing." />

      <Card className="mb-6">
        <CardContent className="px-3 pt-4 sm:px-6 sm:pt-6">
          {!selectedLead ? (
            walkInOpen ? (
              <WalkInClientForm
                onCancel={() => setWalkInOpen(false)}
                onSubmit={(lead) => {
                  setSelectedLead(lead);
                  setIsWalkIn(true);
                  setWalkInOpen(false);
                }}
              />
            ) : (
              <>
                <Label htmlFor="contract-client-search">Find an existing client</Label>
                <div className="relative mt-2">
                  <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                  <Input id="contract-client-search" type="search" className="min-h-12 pl-9 text-base md:min-h-9 md:text-sm" placeholder="Name or phone number" value={query} onChange={(e) => setQuery(e.target.value)} />
                </div>
                {matches.length > 0 && (
                  <div className="mt-2 divide-y rounded-md border">
                    {matches.map((l) => (
                      <button key={l.id} type="button" className="flex min-h-12 w-full min-w-0 flex-col items-start justify-center break-all px-3 py-2 text-left hover:bg-muted/60 sm:break-normal" onClick={() => setSelectedLead(l)}>
                        <span className="font-medium">{l.name}</span>
                        <span className="text-xs text-muted-foreground">
                          {l.contact} · {l.plotType} · {l.paymentPlan}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
                {q && matches.length === 0 && <p className="mt-2 text-sm text-muted-foreground">No clients match &quot;{query}&quot;.</p>}
                <div className="mt-3 border-t pt-3">
                  <Button className="min-h-12 w-full justify-start sm:min-h-9 sm:w-auto" type="button" variant="outline" onClick={() => setWalkInOpen(true)}>
                    <UserPlus />
                    New standalone client
                  </Button>
                </div>
              </>
            )
          ) : (
            <SelectedLeadPreview key={selectedLead.id} lead={selectedLead} isWalkIn={isWalkIn} onChange={reset} correctionSourceId={null} />
          )}
        </CardContent>
      </Card>

      <ContractHistoryPanel
        contracts={contractHistory.data ?? []}
        isLoading={contractHistory.isLoading}
        isError={contractHistory.isError}
        retry={() => void contractHistory.refetch()}
      />
    </div>
  );
}

// docs/plans/17-contract-of-sale-v3-gaps-plan.md Phase 3 -- just enough
// fields to resolve every real ContractFieldKey (see contractFieldResolver.ts)
// without a leads row existing at all. Deliberately leaves grandTotal/
// netTotal/depositTarget/discount unset (not merely zeroed) so
// computeLeadQuotationTotals falls back to real config pricing by plot
// type exactly the way a normal lead without manager overrides does --
// casting through Partial<Lead> is what makes "unset" possible despite
// Lead's own fields being non-optional.
function WalkInClientForm({ onCancel, onSubmit }: { onCancel: () => void; onSubmit: (lead: Lead) => void }) {
  const profile = useSessionStore((s) => s.profile);
  const fields = useId();
  const [name, setName] = useState("");
  const [contact, setContact] = useState("");
  const [address, setAddress] = useState("");
  const [plotType, setPlotType] = useState<SalesPlotType>("Full Plot");
  const [noPlots, setNoPlots] = useState("1");
  const [paymentPlan, setPaymentPlan] = useState<PaymentPlan>("Full Payment");

  const valid = name.trim().length > 0 && Number.isInteger(Number(noPlots)) && Number(noPlots) > 0;

  function submit() {
    if (!valid) return;
    const partial: Partial<Lead> = {
      id: `walkin-${crypto.randomUUID()}`,
      agent: profile?.key ?? "manager",
      name: name.trim(),
      contact: contact.trim(),
      address: address.trim() || undefined,
      date: new Date().toISOString().slice(0, 10),
      plotType,
      noPlots: Number(noPlots) * (plotType === "Half Plot" ? 0.5 : 1),
      paymentPlan,
      amtPaid: 0,
      stage: "2A",
    };
    onSubmit(partial as Lead);
  }

  return (
    <div className="space-y-4">
      <div>
        <p className="text-sm font-medium">New standalone client</p>
        <p className="text-xs text-muted-foreground">
          For someone not in Pipeline. This does not create a Pipeline client or record a payment.
        </p>
      </div>
      <div className="grid gap-3 max-md:[&_input]:min-h-12 max-md:[&_input]:text-base max-md:[&_[role=combobox]]:min-h-12 max-md:[&_[role=combobox]]:text-base sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={fields + "name"}>Full name</Label>
          <Input id={fields + "name"} value={name} onChange={(e) => setName(e.target.value)} placeholder="Kwabena Mensah" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="walkin-phone">Contact, if known</Label>
          <Input id="walkin-phone" type="tel" value={contact} onChange={(e) => setContact(e.target.value)} placeholder="024XXXXXXX" />
        </div>
        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor={fields + "address"}>Address</Label>
          <Input id={fields + "address"} value={address} onChange={(e) => setAddress(e.target.value)} placeholder="East Legon, Accra" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={fields + "plot"}>Plot type</Label>
          <Select value={plotType} onValueChange={(v) => setPlotType(v as SalesPlotType)}>
            <SelectTrigger id={fields + "plot"} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="Full Plot">Full Plot</SelectItem>
              <SelectItem value="Half Plot">Half Plot</SelectItem>{Object.values(CASH_PLOT_SIZES).map(size => <SelectItem key={size.label} value={size.label}>{size.label}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={fields + "count"}>Number of plots</Label>
          <Input id={fields + "count"} inputMode="numeric" type="number" min={1} value={noPlots} onChange={(e) => setNoPlots(e.target.value)} />
        </div>
        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor={fields + "plan"}>Payment plan</Label>
          <Select value={paymentPlan} onValueChange={(v) => setPaymentPlan(v as PaymentPlan)}>
            <SelectTrigger id={fields + "plan"} className="w-full sm:w-60">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="Full Payment">Full Payment (Outright)</SelectItem>
              <SelectItem value="3 Months">3 Months</SelectItem>
              <SelectItem value="6 Months">6 Months</SelectItem>
              <SelectItem value="9 Months">9 Months</SelectItem>
              <SelectItem value="12 Months">12 Months</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>
      <div className="flex gap-2">
        <Button className="min-h-12 flex-1 sm:flex-none" type="button" disabled={!valid} onClick={submit}>
          Continue
        </Button>
        <Button className="min-h-12" type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

type DraftIssueMarker = "check-vault" | "issued";

function readDraftIssueMarker(key: string | null): DraftIssueMarker | null {
  if (!key) return null;
  try {
    const marker = sessionStorage.getItem(key);
    return marker === "check-vault" || marker === "issued" ? marker : null;
  } catch {
    return null;
  }
}

function writeDraftIssueMarker(key: string | null, marker: DraftIssueMarker | null) {
  if (!key) return;
  try {
    if (marker) sessionStorage.setItem(key, marker);
    else sessionStorage.removeItem(key);
  } catch {
    // Keep the existing open-screen guard when browser storage is unavailable.
  }
}

function SelectedLeadPreview({
  lead,
  isWalkIn,
  onChange,
  resumedDraft,
  workspaceIdentity,
  correctionSourceId,
  copyFields,
  previewRequest,
}: {
  lead: Lead;
  isWalkIn: boolean;
  onChange?: () => void;
  resumedDraft?: ContractDraft;
  workspaceIdentity?: { id: string; updatedAt?: string };
  correctionSourceId: string | null;
  copyFields?: Record<string, string>;
  previewRequest?: ContractRequest;
}) {
  const { data: config } = useConfig();
  const router = useRouter();
  const canEditLegalText = useCanAdministerContracts();
  const generate = useGenerateContract();
  const issueInFlight = useRef(false);
  const prepare = usePrepareContractDocument();
  const [previewOpen, setPreviewOpen] = useState(false);
  const [clientName, setClientName] = useState(copyFields?.clientLegalName ?? lead.name);
  const [clientPhone, setClientPhone] = useState(copyFields?.clientContact ?? lead.contact);
  const [registration, setRegistration] = useState({
    paymentMethod: copyFields?.registrationPaymentMethod ?? "",
    referral: copyFields?.registrationReferral ?? "",
    salesExecutive: copyFields?.registrationSalesExecutive ?? "",
    plotId: copyFields?.registrationPlotId ?? "",
  });
  const [reviewed, setReviewed] = useState<{ key: string; document: PreparedContractDocument; bytes: Uint8Array; progress?: PdfReviewProgress } | null>(null);
  const [approvedReview, setApprovedReview] = useState<string | null>(null);
  const [paymentPlanForContract, setPaymentPlanForContract] = useState<PaymentPlan>(() => {
    if (!isWalkIn && isCatalogSalesPlotType(lead.plotType)) return lead.paymentPlan;
    const term = Number(copyFields?.paymentPlanMonths);
    return term === 3 || term === 6 || term === 9 || term === 12 ? `${term} Months` : copyFields?.paymentPlanMonths === "0" ? "Full Payment" : lead.paymentPlan;
  });
  const [previewPending, setPreviewPending] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const deleteDraft = useDeleteContractDraft();
  const deletePrivateDraft = useDeleteContractWorkspaceDraft();
  const saveDraft = useSaveContractWorkspaceDraft();
  const [savedIdentity, setSavedIdentity] = useState(workspaceIdentity ?? (resumedDraft ? { id: resumedDraft.id, updatedAt: undefined } : undefined));
  const staffKey = useSessionStore((state) => state.demoMode ? null : state.profile?.key);
  const issueMarkerKey = !previewRequest && staffKey && savedIdentity?.updatedAt
    ? `palmstead:contract-draft-issuance:${encodeURIComponent(staffKey)}:${encodeURIComponent(savedIdentity.id)}`
    : null;
  const [issueMarker, setIssueMarker] = useState<DraftIssueMarker | null>(null);
  useEffect(() => {
    setIssueMarker(readDraftIssueMarker(issueMarkerKey));
  }, [issueMarkerKey]);
  const [savedDraftKey, setSavedDraftKey] = useState<string | null>(null);
  const [draftCleanupFailed, setDraftCleanupFailed] = useState(false);
  const [downloadRecoveryHref, setDownloadRecoveryHref] = useState<string | null>(null);
  const { data: templates } = useContractTemplates();
  const { data: publishedVersions, isLoading: publishedVersionsLoading } = usePublishedContractTemplateVersions();
  const savedPlots = restoreContractPlots(!isWalkIn && isCatalogSalesPlotType(lead.plotType) ? undefined : copyFields, lead);
  const [plotTypeForContract, setPlotTypeForContract] = useState<SalesPlotType>(savedPlots.plotType);
  const savedStandaloneSize = copyFields?.workspaceStandalonePlotSize ?? copyFields?.standalonePlotSize;
  const [standalonePlotSize, setStandalonePlotSize] = useState<CashPlotSize | undefined>(
    isWalkIn && isCashPlotSize(savedStandaloneSize) ? savedStandaloneSize : undefined,
  );
  const [plotCountForContract, setPlotCountForContract] = useState(savedPlots.count);
  const [acresForContract, setAcresForContract] = useState(copyFields?.landAcres || "");
  const [priceForContract, setPriceForContract] = useState(!isWalkIn && isCatalogSalesPlotType(lead.plotType) ? "" : copyFields?.grandTotal ? String(snapshotMoney(copyFields.grandTotal) ?? "") : "");
  const [depositForContract, setDepositForContract] = useState(!isWalkIn && isCatalogSalesPlotType(lead.plotType) ? "" : copyFields?.depositAmount ? String(snapshotMoney(copyFields.depositAmount) ?? "") : "");
  const [clauseEdits, setClauseEdits] = useState<Partial<Record<ContractSite, ContractClauseOverrides>>>(() => {
    const site = readContractDraftEstate(copyFields);
    if (!site || !copyFields?.contractClauseOverrides) return {};
    try {
      const saved = JSON.parse(copyFields.contractClauseOverrides);
      if (!saved || typeof saved !== "object" || Array.isArray(saved)) return {};
      return { [site]: Object.fromEntries(Object.entries(saved).filter(([, text]) => typeof text === "string")) as ContractClauseOverrides };
    } catch { return {}; }
  });
  const plotCount = Number(plotCountForContract);
  const catalogPlot = isCatalogSalesPlotType(plotTypeForContract);
  const linkedCatalog = !isWalkIn && isCatalogSalesPlotType(lead.plotType);
  const plotChanged = plotTypeForContract !== lead.plotType || plotCount !== (lead.noPlots || 1) / (lead.plotType === "Half Plot" ? 0.5 : 1);
  const contractLead: Lead = {
    ...lead,
    name: clientName.trim(), contact: clientPhone.trim(),
    plotType: plotTypeForContract, paymentPlan: paymentPlanForContract,
    noPlots: plotCount * (plotTypeForContract === "Half Plot" ? 0.5 : 1),
    ...(plotChanged ? { unitPrice: undefined, discount: undefined, netTotal: undefined, grandTotal: undefined, depositTarget: undefined } : {}),
    ...(paymentPlanForContract !== lead.paymentPlan ? { grandTotal: undefined, depositTarget: undefined } : {}),
    ...(priceForContract.trim() ? { grandTotal: Number(priceForContract) } : {}),
    ...(depositForContract.trim() ? { depositTarget: Number(depositForContract) } : {}),
    ...(standalonePlotSize ? { plotType: "Full Plot", noPlots: plotCount, discount: 0, depositTarget: undefined,
      unitPrice: undefined,
      netTotal: isValidCatalogPrice(priceForContract) ? Number(priceForContract) : undefined,
      grandTotal: isValidCatalogPrice(priceForContract) ? Number(priceForContract) : undefined } : {}),
  };
  const totals = (() => {
    if (!config || !Number.isFinite(plotCount) || plotCount <= 0) return null;
    try { return computeLeadQuotationTotals(config, contractLead); } catch { return null; }
  })();
  const acresOverride = acresForContract.trim() ? Number(acresForContract) : undefined;
  const validStandaloneTerms = !standalonePlotSize || (isWalkIn && paymentPlanForContract === "Full Payment" &&
    !depositForContract.trim() && isValidCatalogPrice(priceForContract) && acresOverride != null && acresOverride > 0);
  const transactionValid = validStandaloneTerms && (!catalogPlot || (totals != null && acresOverride != null && acresOverride > 0 && (!isWalkIn || paymentPlanForContract === "Full Payment")))
    && (!linkedCatalog || (!plotChanged && paymentPlanForContract === lead.paymentPlan && !priceForContract.trim() && !depositForContract.trim()))
    && Number.isInteger(plotCount) && plotCount > 0 && (!priceForContract.trim() || (Number.isFinite(Number(priceForContract)) && Number(priceForContract) > 0)) && (!depositForContract.trim() || (Number.isFinite(Number(depositForContract)) && Number(depositForContract) >= 0 && Number(depositForContract) <= (totals?.grand ?? 0))) && (acresOverride === undefined || (Number.isFinite(acresOverride) && acresOverride > 0));
  const [kycOverride, setKycOverride] = useState<typeof lead.kyc>(copyFields ? {
    ...lead.kyc,
    address: copyFields.clientAddress ?? lead.kyc?.address,
    nationality: copyFields.kycNationality ?? lead.kyc?.nationality,
    occupation: copyFields.kycOccupation ?? lead.kyc?.occupation,
    idType: copyFields.kycIdType ?? lead.kyc?.idType,
    idNumber: copyFields.kycIdNumber ?? lead.kyc?.idNumber,
    contactName: copyFields.kycContactName ?? lead.kyc?.contactName,
    contactPhone: copyFields.kycContactPhone ?? lead.kyc?.contactPhone,
    landUsage: copyFields.kycLandUsage ?? lead.kyc?.landUsage,
    dob: copyFields.kycDob ?? lead.kyc?.dob,
    email: copyFields.kycEmail ?? lead.kyc?.email,
    location: copyFields.kycLocation ?? lead.kyc?.location,
    contactEmail: copyFields.kycContactEmail ?? lead.kyc?.contactEmail,
    contactRelation: copyFields.kycContactRelation ?? lead.kyc?.contactRelation,
    contactAddress: copyFields.kycContactAddress ?? lead.kyc?.contactAddress,
    landUsageDetail: copyFields.kycLandUsageDetail ?? lead.kyc?.landUsageDetail,
  } : undefined);
  const effectiveKyc = kycOverride ?? { ...lead.kyc, address: lead.kyc?.address ?? lead.address ?? "" };

  const [templateVersionId, setTemplateVersionId] = useState((standalonePlotSize || linkedCatalog) ? "__standard__" : copyFields?.workspaceTemplateVersionId || "__standard__");
  const savedEstate = readContractDraftEstate(resumedDraft?.fieldValues);
  const [contractSiteChoice, setContractSite] = useState<ContractSite | "">(
    resumedDraft ? savedEstate || lead.salesEstateKey || "" : readContractDraftEstate(copyFields) || lead.salesEstateKey || "",
  );
  const contractSite = linkedCatalog ? lead.salesEstateKey ?? "" : contractSiteChoice;
  const templateOptions = (publishedVersions ?? []).map((v) => ({
    version: v,
    templateName: templates?.find((t) => t.id === v.templateId)?.name ?? "Untitled template",
  }));
  const selected = templateOptions.find((o) => o.version.id === templateVersionId) ?? null;
  const siteLayoutValid = (templateVersionId === "__standard__" || !!selected) && (contractSite === "royal-palm" || !selected) && (!(catalogPlot || standalonePlotSize) || !selected);
  const estateMismatch = !!(contractSite && previewRequest?.requestedEstate && contractSite !== previewRequest.requestedEstate) || (linkedCatalog && lead.salesEstateKey !== contractSite);

  // Real gap fixed here: useUpdateContractDraft existed but was never
  // called anywhere, so resuming a draft and picking a template here
  // never wrote that choice back -- the Drafts list (and its AI
  // readiness nudge) had no way to ever reflect real progress. Restore
  // the Select to whichever PUBLISHED version of the draft's saved
  // templateId is still current (an unpublished/superseded templateId
  // just falls back to "__standard__", same as never having picked one)
  // -- gated by `restored` so the save-back effect below can never fire
  // on the stale "__standard__" default and clobber a draft's real
  // saved templateId before this restore has had a chance to apply.
  const resumeDraftId = savedIdentity?.id;
  const privateReference = savedIdentity?.updatedAt ? contractDraftReference(savedIdentity.id) : null;
  const [restored, setRestored] = useState(!resumedDraft?.id);
  useEffect(() => {
    if (restored || !resumedDraft || (resumedDraft.templateId && !publishedVersions)) return;
    if (resumedDraft?.templateId) {
      const match = templateOptions.find((o) => o.version.templateId === resumedDraft.templateId);
      if (match) setTemplateVersionId(match.version.id);
    }
    setRestored(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restored, resumedDraft?.templateId, publishedVersions]);

  function changeDraftLayout(value: string) {
    setTemplateVersionId(value);
  }

  const paymentCapable = !previewRequest;
  const demoMode = useSessionStore((state) => state.demoMode);
  const [paymentMode, setPaymentMode] = useState<"ledger" | "manual">(isWalkIn || (!linkedCatalog && canEditLegalText && copyFields?.workspacePaymentMode === "manual") ? "manual" : "ledger");
  const [paymentPurpose, setPaymentPurpose] = useState<ContractPaymentPurpose>(copyFields?.workspacePaymentPurpose === "deposit" || copyFields?.workspacePaymentPurpose === "installment" ? copyFields.workspacePaymentPurpose : "partial");
  const [manualAmount, setManualAmount] = useState(copyFields?.workspaceManualAmount ?? (isWalkIn && copyFields?.amountPaidToDate ? String(snapshotMoney(copyFields.amountPaidToDate) ?? "") : ""));
  const [manualReason, setManualReason] = useState(copyFields?.workspaceManualReason ?? "");
  const [ledger, setLedger] = useState<ContractLedgerSnapshot | null>(null);
  const [ledgerState, setLedgerState] = useState<"loading" | "ready" | "error">("loading");
  const [ledgerAttempt, retryLedger] = useState(0);
  useEffect(() => {
    if (isWalkIn || demoMode || !paymentCapable || paymentMode !== "ledger") return;
    let live = true;
    const client = getSupabaseClient();
    setLedger(null);
    setLedgerState("loading");
    if (!client) { setLedgerState("error"); return; }
    void readContractLedgerForReview(client, lead.id).then(
      (value) => { if (live) { setLedger(value); setLedgerState("ready"); } },
      () => { if (live) setLedgerState("error"); },
    );
    return () => { live = false; };
  }, [demoMode, isWalkIn, lead.id, ledgerAttempt, paymentCapable, paymentMode]);

  const normalizedPayment = totals && paymentCapable && (paymentMode === "ledger" ? ledger : (isWalkIn || canEditLegalText))
    ? resolveContractPayment({
      agreedTotal: totals.grand,
      leadId: isWalkIn ? undefined : lead.id,
      basis: paymentMode === "ledger" && ledger
        ? { kind: "ledger", snapshot: ledger, purpose: paymentPurpose }
        : { kind: "manual", paidAmount: manualAmount, purpose: paymentPurpose, reason: manualReason },
    }) : null;
  const payment = normalizedPayment?.kind === "ready" ? normalizedPayment : undefined;
  const paymentSaleKey = payment?.source === "approved-ledger" && payment.paidPesewas > 0
    ? JSON.stringify([contractSite, plotTypeForContract, plotCountForContract, acresOverride, payment.comparisonKey]) : null;
  const [confirmedPaymentSale, setConfirmedPaymentSale] = useState<string | null>(null);
  const paymentSaleReady = !paymentSaleKey || confirmedPaymentSale === paymentSaleKey;

  const input: GenerateContractInput = {
    lead: { ...contractLead, kyc: effectiveKyc },
    isWalkIn,
    payment,
    registration: contractSite === "nova-royal" ? registration : { ...registration, plotId: undefined },
    acresOverride,
    standalonePlotSize,
    contractSite: contractSite || undefined,
    revisionOfGenerationId: correctionSourceId,
    workspaceIssueDraft: !demoMode && savedIdentity?.updatedAt
      ? { id: savedIdentity.id, updatedAt: savedIdentity.updatedAt } : undefined,
    clauseOverrides: contractSite && !selected && canEditLegalText ? clauseEdits[contractSite] : undefined,
    template: selected ? {
      templateId: selected.version.templateId, templateVersionId: selected.version.id,
      versionNumber: selected.version.versionNumber, templateName: selected.templateName, content: selected.version.content,
    } : undefined,
  };
  const draftPayload: Record<string, string> = {
    workspaceVersion: "1", contractSite, clientLegalName: clientName, clientContact: clientPhone,
    plotType: plotTypeForContract, noPlots: plotCountForContract, landAcres: acresForContract,
    ...(standalonePlotSize ? { workspaceStandalonePlotSize: standalonePlotSize } : {}),
    grandTotal: priceForContract, depositAmount: depositForContract,
    paymentPlanMonths: paymentPlanForContract === "Full Payment" ? "0" : paymentPlanForContract.split(" ")[0],
    workspaceTemplateVersionId: templateVersionId,
    clientAddress: effectiveKyc.address ?? "", kycNationality: effectiveKyc.nationality ?? "",
    kycOccupation: effectiveKyc.occupation ?? "", kycIdType: effectiveKyc.idType ?? "", kycIdNumber: effectiveKyc.idNumber ?? "",
    kycContactName: effectiveKyc.contactName ?? "", kycContactPhone: effectiveKyc.contactPhone ?? "", kycLandUsage: effectiveKyc.landUsage ?? "",
    kycDob: effectiveKyc.dob ?? "", kycEmail: effectiveKyc.email ?? "", kycLocation: effectiveKyc.location ?? "",
    kycContactEmail: effectiveKyc.contactEmail ?? "", kycContactRelation: effectiveKyc.contactRelation ?? "",
    kycContactAddress: effectiveKyc.contactAddress ?? "", kycLandUsageDetail: effectiveKyc.landUsageDetail ?? "",
    registrationPaymentMethod: registration.paymentMethod, registrationReferral: registration.referral,
    registrationSalesExecutive: registration.salesExecutive,
    ...(contractSite === "nova-royal" ? { registrationPlotId: registration.plotId } : {}),
    workspacePaymentMode: paymentMode, workspacePaymentPurpose: paymentPurpose,
    workspaceManualAmount: manualAmount, workspaceManualReason: manualReason,
    correctionSourceId: correctionSourceId ?? "",
    contractClauseOverrides: contractSite && canEditLegalText ? JSON.stringify(clauseEdits[contractSite] ?? {}) : "",
  };
  const draftKey = JSON.stringify(draftPayload);

  async function saveWorkspaceDraft() {
    if (previewRequest || saveDraft.isPending || generate.isPending || !restored) return;
    try {
      const saved = await saveDraft.mutateAsync({
        ...savedIdentity, leadId: isWalkIn ? null : lead.id,
        title: "Contract draft", payload: draftPayload,
      });
      setSavedIdentity({ id: saved.id, updatedAt: saved.updatedAt });
      setSavedDraftKey(draftKey);
    } catch { /* The mutation state shows the retryable error. */ }
  }

  const reviewKey = JSON.stringify([input, config]);
  const documentReady = !!((!contractSite || canEditLegalText || !Object.keys(clauseEdits[contractSite] ?? {}).length) && restored && contractSite && clientName.trim() && !estateMismatch && config && transactionValid && siteLayoutValid && (previewRequest || (payment && paymentSaleReady)));
  const currentReview = reviewed?.key === reviewKey ? reviewed : null;
  const issuanceUnconfirmed = generate.error instanceof ContractIssuanceUnconfirmed;
  const reviewInstruction = issueMarker === "issued"
    ? "This draft already has an issued PDF. Open the Contract Vault."
    : issuanceUnconfirmed || issueMarker
    ? "Check the Contract Vault before trying to issue another copy."
    : !documentReady
    ? "Complete the required contract details to open the preview."
    : !currentReview?.progress?.complete
      ? "Generate unlocks after you open every PDF page and confirm the review. If you close the preview, you can resume where you left off."
      : approvedReview !== reviewKey
        ? "Tick the review confirmation above to enable Generate."
        : "Ready to generate the reviewed copy.";
  const confirmedReview = !previewOpen && currentReview?.progress?.complete && approvedReview === reviewKey && !draftCleanupFailed;

  function generateNow() {
    if (issueInFlight.current || previewRequest || issuanceUnconfirmed || issueMarker || readDraftIssueMarker(issueMarkerKey) || !documentReady || !confirmedReview || !reviewed || previewPending || generate.isPending) return;
    issueInFlight.current = true;
    writeDraftIssueMarker(issueMarkerKey, "check-vault");
    generate.mutate({ ...input, reviewedDocument: reviewed.document }, {
      onError: (error) => {
        issueInFlight.current = false;
        if (error instanceof ContractIssuanceUnconfirmed) setIssueMarker(issueMarkerKey ? "check-vault" : null);
        else writeDraftIssueMarker(issueMarkerKey, null);
      },
      onSuccess: ({ generationId, downloadRequested }) => {
        const recoveryHref = downloadRequested ? null : `/dashboard/contract-of-sale/vault?generation=${encodeURIComponent(generationId)}`;
        setDownloadRecoveryHref(recoveryHref);
        setIssueMarker("issued");
        setReviewed(null);
        setApprovedReview(null);
        writeDraftIssueMarker(issueMarkerKey, "issued");
        const openVault = () => router.replace(recoveryHref ?? "/dashboard/contract-of-sale/vault");
        const cleanupFailed = () => {
          setDraftCleanupFailed(true);
          if (issueMarkerKey) setIssueMarker("issued");
        };
        if (resumeDraftId && savedIdentity?.updatedAt) {
          deletePrivateDraft.mutate({ id: resumeDraftId, updatedAt: savedIdentity.updatedAt }, {
            onSuccess: () => {
              writeDraftIssueMarker(issueMarkerKey, null);
              openVault();
            },
            onError: cleanupFailed,
          });
        } else if (resumeDraftId) {
          deleteDraft.mutate(resumeDraftId, { onSuccess: openVault, onError: cleanupFailed });
        } else openVault();
      },
    });
  }

  function confirmNoIssuedCopy() {
    if (!issueMarkerKey || issueMarker !== "check-vault" || issuanceUnconfirmed || generate.isPending) return;
    writeDraftIssueMarker(issueMarkerKey, null);
    generate.reset();
    setIssueMarker(null);
    setReviewed(null);
    setApprovedReview(null);
  }

  async function previewDocument() {
    if (!documentReady || previewPending || generate.isPending) return;
    setApprovedReview(null);
    if (currentReview) {
      setPreviewOpen(true);
      return;
    }
    setPreviewError(null);
    setReviewed(null);
    setPreviewPending(true);
    try {
      const document = await prepare(input);
      const bytes = new Uint8Array(await document.pdf.arrayBuffer());
      setReviewed({ key: reviewKey, document, bytes });
      setPreviewOpen(true);
    } catch (error) {
      setPreviewError(friendlyError(error, "The preview could not be prepared."));
    } finally {
      setPreviewPending(false);
    }
  }

  return (
    <div className="space-y-4">
      {correctionSourceId && <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100">Update this contract and review a new PDF. The earlier issued PDF stays in the vault for audit; Management can remove it from the active list without deleting it.</div>}
      <div className="flex min-w-0 items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="break-words font-semibold">{lead.name}</span>
            {isWalkIn && (
              <Badge variant="outline" title="Generated directly, never added to Pipeline">
                Walk-in — not linked to Pipeline
              </Badge>
            )}
          </div>
          <div className="text-xs text-muted-foreground">
            {lead.contact} · {lead.plotType} · {(lead.noPlots || 1) / (lead.plotType === "Half Plot" ? 0.5 : 1)} plot(s)
          </div>
        </div>
        {onChange && <Button className="min-h-12 shrink-0 sm:min-h-8" type="button" variant="ghost" size="sm" onClick={onChange}>Change<span className="sr-only"> client</span></Button>}
      </div>

      {!previewRequest && <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/20 p-3">
        <div className="space-y-1">
          <p className="text-sm font-medium">Not ready to issue?</p>
          <p className="text-xs text-muted-foreground">Save incomplete details privately and resume later. This does not issue a PDF or update Pipeline.</p>
          {savedIdentity && <p className="text-xs text-muted-foreground" role="status">{savedDraftKey && savedDraftKey !== draftKey ? "You have changes not saved to the draft." : "Saved draft available under Drafts."}</p>}
          {privateReference && <p className="text-xs text-muted-foreground">Draft reference: <span className="font-mono font-semibold text-foreground">{privateReference}</span></p>}
          {saveDraft.isError && <p role="alert" className="text-sm text-destructive">{friendlyError(saveDraft.error, "The draft was not saved. Your entries are still on this page.")}</p>}
          {draftCleanupFailed && <p role="status" className="text-sm">The PDF is in the Vault, but the draft could not be cleared. Do not issue another copy.</p>}
        </div>
        <Button className="min-h-12 w-full sm:w-auto" type="button" variant="outline" disabled={!restored || saveDraft.isPending || generate.isPending || draftCleanupFailed || issueMarker === "issued" || savedDraftKey === draftKey} onClick={() => void saveWorkspaceDraft()}>{saveDraft.isPending ? "Saving…" : "Save as draft"}</Button>
      </div>}
      <ContractWorkspaceSections initialSection={correctionSourceId ? "purchaser" : undefined} sections={[
        { id: "estate", title: "Estate & plots", description: "Choose the property and confirm the land details for this sale.", content: <div className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor="contract-estate">Enclave for this contract</Label>
        {previewRequest && <p className="text-sm">Requested estate: {previewRequest.requestedEstate ? ESTATES[previewRequest.requestedEstate].name : "Not specified"}</p>}
        {estateMismatch && <p role="alert" className="text-sm text-destructive">{linkedCatalog ? "The requested estate does not match the linked deal. Reopen the correct client or request before continuing." : "Choose the requested estate to preview this contract."}</p>}
        <Select value={contractSite} disabled={linkedCatalog} onValueChange={(value) => setContractSite(value as ContractSite)}>
          <SelectTrigger id="contract-estate" aria-required="true" aria-describedby="contract-estate-help" className="w-full sm:w-80"><SelectValue placeholder="Choose the contract estate" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="royal-palm">Royal Palm Enclave</SelectItem>
            <SelectItem value="nova-royal">Nova Royale Enclave</SelectItem>
          </SelectContent>
        </Select>
        <p id="contract-estate-help" className="text-xs text-muted-foreground">{linkedCatalog ? "The estate comes from the linked deal." : "Choose the estate on the agreed sale. A site visit or quotation proposal does not determine the contract estate. Nova Royale uses its own estate record."}</p>
      </div>

      {!previewRequest && <div className="space-y-1.5">
        <Label>Document layout</Label>
        <Select value={templateVersionId} onValueChange={changeDraftLayout} disabled={!restored || !!standalonePlotSize || linkedCatalog}>
          <SelectTrigger className="w-full sm:w-80">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__standard__">Standard contract{contractSite === "nova-royal" ? " · Nova Royale Enclave" : contractSite === "royal-palm" ? " · Royal Palm Enclave" : ""}</SelectItem>
            {templateOptions.map((o) => (
              <SelectItem key={o.version.id} value={o.version.id}>
                {o.templateName} · v{o.version.versionNumber}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {!restored && <p className="text-sm text-muted-foreground">Waiting for the saved layout to load.</p>}
        {selected && <p className="text-xs text-muted-foreground">Published templates use their own page layout. Check the preview before issuing.</p>}
        {contractSite && !siteLayoutValid && <p className="text-sm text-destructive">The saved layout is unavailable or does not match this estate. Choose an available layout before continuing.</p>}
      </div>}

      <div className="rounded-md border bg-muted/20 p-4 space-y-3">
        <div>
          <p className="text-sm font-medium">Details for this contract</p>
          <p className="text-xs text-muted-foreground">{previewRequest ? "Changes here apply to this preview only." : isWalkIn ? "Details for this standalone PDF. A replacement keeps the earlier copy in the vault for audit." : "Pricing and purchaser changes here affect this contract only. Payments, Quotation and the client record stay unchanged."}</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1"><Label htmlFor="contract-plot-size">Plot type</Label><Select disabled={linkedCatalog} value={standalonePlotSize ?? plotTypeForContract} onValueChange={(value) => {
            if (isWalkIn && isCashPlotSize(value)) {
              setStandalonePlotSize(value); setPlotTypeForContract("Full Plot"); setPaymentPlanForContract("Full Payment");
              setTemplateVersionId("__standard__"); setAcresForContract(""); setPriceForContract(""); setDepositForContract("");
            } else if (value === "Full Plot" || value === "Half Plot") {
              if (standalonePlotSize) { setPriceForContract(""); setAcresForContract(""); }
              setStandalonePlotSize(undefined); setPlotTypeForContract(value);
            }
          }}><SelectTrigger id="contract-plot-size"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="Full Plot">Full Plot</SelectItem><SelectItem value="Half Plot">Half Plot</SelectItem>{linkedCatalog && <SelectItem value={lead.plotType}>{lead.plotType}</SelectItem>}{isWalkIn && Object.entries(CASH_PLOT_SIZES).map(([key, size]) => <SelectItem key={key} value={key}>{size.label}</SelectItem>)}</SelectContent></Select></div>
          <div className="space-y-1"><Label>Number of plots</Label><Input type="number" min={1} step={1} readOnly={linkedCatalog} value={plotCountForContract} onChange={(e) => setPlotCountForContract(e.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor="contract-survey-acreage">{(standalonePlotSize || linkedCatalog) ? "Verified survey acreage (required)" : "Acres, if different"}</Label><Input id="contract-survey-acreage" aria-required={!!standalonePlotSize || linkedCatalog} type="number" min={0} step={(standalonePlotSize || linkedCatalog) ? "any" : "0.001"} value={acresForContract} onChange={(e) => setAcresForContract(e.target.value)} placeholder={(standalonePlotSize || linkedCatalog) ? "Enter surveyed area from the site plan" : String(Math.round((contractLead.noPlots || 1) * 0.1607 * 100) / 100)} /></div>
          <div className="space-y-1"><Label htmlFor="contract-agreed-total">{standalonePlotSize ? "Agreed total (GHS, required)" : "Agreed total, if different (GHS)"}</Label><Input id="contract-agreed-total" type="number" min={0} step="0.01" readOnly={linkedCatalog} value={priceForContract} onChange={(e) => setPriceForContract(e.target.value)} placeholder={standalonePlotSize ? "" : totals ? totals.grand.toFixed(2) : ""} /></div>
          <div className="space-y-1 sm:col-span-2"><Label>Agreed deposit, if different (GHS)</Label><Input type="number" min={0} step="0.01" disabled={!!standalonePlotSize} readOnly={linkedCatalog} value={depositForContract} onChange={(e) => setDepositForContract(e.target.value)} placeholder={totals ? totals.deposit.toFixed(2) : ""} /></div>
        </div>
        {standalonePlotSize && <p className="text-xs text-muted-foreground">Standalone outright contract only. {config ? `Cash list price: GH₵${cashCatalogPrice(standalonePlotSize, config).toLocaleString("en-GH", { maximumFractionDigits: 2 })} per plot. ` : ""}Enter the agreed total and the surveyed area; this does not create a deal, record a payment, or reserve stock.</p>}
        {linkedCatalog && <p className="text-xs text-muted-foreground">Size, quantity and pricing come from the linked deal. Update agreed terms in Pipeline before issuing. The amount paid is verified from Finance.</p>}
        {!transactionValid && <p className="text-sm text-destructive">Enter a whole number of plots, a positive price and land size, and a deposit no greater than the total.</p>}
      </div>

        </div> },
        { id: "purchaser", title: "Purchaser & KYC", description: "Review the purchaser details that appear on the cover, registration and signature pages.", content: <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1"><Label htmlFor="contract-client-name">Purchaser legal name</Label><Input id="contract-client-name" autoComplete="off" value={clientName} onChange={(event) => setClientName(event.target.value)} maxLength={160} /></div>
            <div className="space-y-1"><Label htmlFor="contract-client-phone">Purchaser phone</Label><Input id="contract-client-phone" type="tel" autoComplete="off" value={clientPhone} onChange={(event) => setClientPhone(event.target.value)} maxLength={60} /></div>
          </div>
          <ContractPurchaserFields kyc={effectiveKyc} onChange={setKycOverride} />
          {contractSite === "nova-royal" && <div className="space-y-1.5 sm:max-w-80">
            <Label htmlFor="nova-contract-plot-id">Plot ID</Label>
            <Input id="nova-contract-plot-id" aria-describedby="nova-contract-plot-id-help"
              value={registration.plotId} maxLength={NOVA_ROYAL_PLOT_ID_MAX_LENGTH} autoComplete="off"
              onChange={(event) => setRegistration((current) => ({ ...current, plotId: event.target.value }))} />
            <p id="nova-contract-plot-id-help" className="text-xs text-muted-foreground">Use the plot reference on the land documents. It prints in the first Whereas clause. If blank, the PDF leaves a line.</p>
          </div>}

          <fieldset className="min-w-0 rounded-lg border p-3">
            <legend className="px-1 text-sm font-semibold">Registration details</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              <Label className="grid gap-1.5">How did the purchaser hear about us?
                <select className="min-h-10 rounded-md border bg-background px-2" value={registration.referral} onChange={(event) => setRegistration((current) => ({ ...current, referral: event.target.value }))}>
                  <option value="">Not recorded</option>
                  {["Facebook", "Instagram", "LinkedIn", "Google", "TikTok", "Website", "Friends and Relatives", "Sales Executive"].map((value) => <option key={value} value={value}>{value}</option>)}
                </select>
              </Label>
              <Label className="grid gap-1.5">Sales executive, if named<Input value={registration.salesExecutive} onChange={(event) => setRegistration((current) => ({ ...current, salesExecutive: event.target.value }))} maxLength={100} /></Label>
            </div>
          </fieldset>
        </div> },
        { id: "payment", title: "Price & payment", description: "Separate the agreed sale price from what has actually been paid.", content: <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="contract-payment-plan">Agreed payment plan</Label>
            <Select value={paymentPlanForContract} disabled={!!standalonePlotSize || linkedCatalog} onValueChange={(value) => setPaymentPlanForContract(value as PaymentPlan)}>
              <SelectTrigger id="contract-payment-plan" className="w-full sm:w-80"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="Full Payment">Outright payment</SelectItem>
                <SelectItem value="3 Months">3 months</SelectItem>
                <SelectItem value="6 Months">6 months</SelectItem>
                <SelectItem value="9 Months">9 months</SelectItem>
                <SelectItem value="12 Months">12 months</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <Label className="grid gap-1.5 sm:max-w-80">Payment method, if known
            <select className="min-h-10 rounded-md border bg-background px-2" value={registration.paymentMethod} onChange={(event) => setRegistration((current) => ({ ...current, paymentMethod: event.target.value }))}>
              <option value="">Not recorded</option>
              {CONTRACT_REGISTRATION_PAYMENT_METHODS.map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </Label>
          {totals && <p className="font-medium">Agreed price: {ghs(totals.grand)}</p>}
          {paymentCapable && <div className="space-y-3">
            {!isWalkIn && <div className="grid gap-2 sm:flex sm:flex-wrap [&_button]:min-h-12 [&_button]:whitespace-normal" aria-label="Payment source" role="group">
              <Button type="button" variant={paymentMode === "ledger" ? "default" : "outline"} aria-pressed={paymentMode === "ledger"} onClick={() => { if (paymentMode !== "ledger") { setLedger(null); setLedgerState("loading"); setPaymentMode("ledger"); } }}>Approved Finance payments</Button>
              {canEditLegalText && !linkedCatalog && <Button type="button" variant={paymentMode === "manual" ? "default" : "outline"} aria-pressed={paymentMode === "manual"} onClick={() => setPaymentMode("manual")}>Enter for this contract</Button>}
            </div>}
            {paymentMode === "ledger" && <div className="space-y-2">
              {ledgerState === "loading" && !demoMode && <p role="status" className="text-sm text-muted-foreground">Checking approved payments…</p>}
              {((ledgerState === "error") || demoMode) && <p role="alert" className="text-sm text-destructive">Finance totals could not be verified. No cached amount has been assumed.</p>}
              <div className="flex flex-wrap gap-2">
                {!demoMode && <Button type="button" variant="outline" onClick={() => { setLedger(null); setLedgerState("loading"); retryLedger((n) => n + 1); }}>Refresh Finance totals</Button>}
                <Button asChild type="button" variant="link"><Link href={`/dashboard/pipeline/${lead.id}`} target="_blank" rel="noreferrer">Open client payments <ExternalLink className="size-3" /></Link></Button>
              </div>
            </div>}
            {paymentMode === "manual" && <div className="grid gap-3 rounded-lg border p-3 sm:grid-cols-2">
              <div className="space-y-1"><Label htmlFor="contract-paid-amount">Amount actually paid (GHS)</Label><Input id="contract-paid-amount" inputMode="decimal" value={manualAmount} onChange={(e) => setManualAmount(e.target.value)} placeholder="Enter 0 if nothing was paid" maxLength={14} /></div>
              {!isWalkIn && <div className="space-y-1"><Label htmlFor="contract-paid-reason">Reason for using a manual amount</Label><Input id="contract-paid-reason" value={manualReason} onChange={(e) => setManualReason(e.target.value)} maxLength={240} /></div>}
              <p className="text-xs text-muted-foreground sm:col-span-2">This amount is declared for this contract only. It does not record a payment or change Finance.</p>
            </div>}
            <div className="space-y-1">
              <Label htmlFor="contract-payment-purpose">How to describe a partial amount</Label>
              <Select value={paymentPurpose} onValueChange={(value) => setPaymentPurpose(value as ContractPaymentPurpose)}>
                <SelectTrigger id="contract-payment-purpose" className="w-full sm:w-80"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="partial">Partial payment or automatic full payment</SelectItem><SelectItem value="deposit">Deposit</SelectItem><SelectItem value="installment">Instalment already paid</SelectItem></SelectContent>
              </Select>
            </div>
            {payment && <p role="status" className="rounded-md border bg-muted/20 p-3 text-sm">{payment.summary}</p>}
            {paymentSaleKey && <Label className="min-h-12 items-start gap-2 rounded-md border p-3 font-normal">
              <input className="mt-1 size-4" type="checkbox" checked={confirmedPaymentSale === paymentSaleKey} onChange={(e) => setConfirmedPaymentSale(e.target.checked ? paymentSaleKey : null)} />
              I confirmed that these Finance payments belong to this sale and these plots.
            </Label>}
            {normalizedPayment?.kind === "review_required" && <p role="alert" className="text-sm text-destructive">
              {normalizedPayment.code === "manual-reason-required" ? "Enter a reason for the contract-only amount." : normalizedPayment.code === "overpaid" ? "The amount paid exceeds this contract’s agreed price. Reconcile the amount before continuing." : normalizedPayment.code === "invalid-purpose" ? "Use the automatic option for an unpaid or fully paid contract." : normalizedPayment.code === "invalid-manual-amount" ? "Enter a non-negative amount with up to two decimal places." : "The payment basis could not be reconciled. Review the agreed total and Financial records."}
            </p>}
          </div>}
          {!paymentCapable && <p className="text-sm text-muted-foreground">The linked request preview is not an issued contract. Review the approved payment basis in the generator before issuing.</p>}
        </div> },
        { id: "terms", title: "Clauses & review", description: "Review the terms and every page before generating a downloadable contract.", content: <div className="space-y-4">
          {!previewRequest && !selected && canEditLegalText && contractSite && config && <ContractIndividualClauses
            key={contractSite}
            clauses={contractClauseOptions(contractSite, config)}
            edits={clauseEdits[contractSite] ?? {}}
            onChange={(edits) => setClauseEdits((current) => ({ ...current, [contractSite]: edits }))}
          />}
          {selected && <p className="text-sm text-muted-foreground">This published layout uses the terms approved in Template Studio.</p>}
          {!selected && !canEditLegalText && <p className="text-sm text-muted-foreground">A manager can edit the standard wording for this client.</p>}
          {isWalkIn && publishedVersionsLoading && <p className="text-sm text-muted-foreground">Loading additional published templates…</p>}
          {!previewRequest && (!effectiveKyc.idType?.trim() || !effectiveKyc.idNumber?.trim() || !effectiveKyc.address?.trim()) && <p className="rounded-md border bg-muted/20 p-3 text-sm">Some registration details are blank. Save as a draft if you still need to confirm the identification or address.</p>}
          {!documentReady && <p className="text-sm text-muted-foreground">Enter the purchaser name and confirm the estate, layout, transaction and payment details before previewing.</p>}
          {!previewRequest && currentReview?.progress?.complete && <Label className="min-h-12 items-start gap-2 rounded-md border p-3 font-normal">
            <input className="mt-1 size-4" type="checkbox" checked={approvedReview === reviewKey} onChange={(e) => setApprovedReview(e.target.checked ? reviewKey : null)} />
            I reviewed the PDF and confirm the purchaser details, agreed price and wording for this copy.
          </Label>}
          <div className="grid gap-2 sm:flex sm:flex-wrap">
            <Button className="min-h-12 whitespace-normal" type="button" variant="outline" disabled={!documentReady || previewPending || generate.isPending} onClick={previewDocument}>
              <Eye />
              {previewPending ? "Preparing preview…" : "Preview in Palmstead"}
            </Button>
            {!previewRequest && <Button className="min-h-12" type="button" aria-describedby="contract-generate-instruction" disabled={issuanceUnconfirmed || !!issueMarker || !documentReady || !confirmedReview || saveDraft.isPending || previewPending || generate.isPending} onClick={generateNow}>
              <FileDown />
              {generate.isPending ? "Generating…" : "Generate & download PDF"}
            </Button>}
          </div>
          {!previewRequest && <p id="contract-generate-instruction" className="text-sm text-muted-foreground">{reviewInstruction}</p>}
          {previewRequest && <p className="text-xs text-muted-foreground">Closing the preview keeps your place. Preview again after changes.</p>}
          {previewError && <p className="text-sm text-destructive" role="alert">{previewError}</p>}
          {(issuanceUnconfirmed || issueMarker) && <div role="alert" className="space-y-2 rounded-md border border-amber-500/50 p-3 text-sm">
            <p>{issueMarker === "issued"
              ? downloadRecoveryHref ? "Contract issued. The automatic download could not be confirmed. Open the exact saved PDF in the Vault. Do not generate another copy." : "An issued copy was recorded. Open the Vault to get the PDF. Do not issue another copy from this draft."
              : "Issuance could not be confirmed. The PDF or issuance record may already be saved. Check the Vault before creating another copy."}</p>
            <Button asChild variant="outline"><Link href={downloadRecoveryHref ?? "/dashboard/contract-of-sale/vault"}>{downloadRecoveryHref ? "Open saved contract" : "Open Contract Vault"}</Link></Button>
            {issueMarker === "check-vault" && !issuanceUnconfirmed && <Button className="min-h-12 whitespace-normal" type="button" variant="ghost" onClick={confirmNoIssuedCopy}>I checked the Vault and confirmed no copy was issued</Button>}
          </div>}
          {generate.isError && !issuanceUnconfirmed && <p className="text-sm text-destructive" role="alert">{friendlyError(generate.error, "The contract could not be generated.")}</p>}
        </div> },
      ]} />
      {previewOpen && currentReview && <ContractPdfPreview pdf={currentReview.bytes} filename={currentReview.document.filename} progress={currentReview.progress} onClose={(progress) => {
        setPreviewOpen(false);
        setReviewed((previous) => previous?.bytes === currentReview.bytes ? { ...previous, progress } : previous);
      }} />}
    </div>
  );
}

