"use client";

import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useMutation } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PageHeader } from "@/components/page-header";
import { useAllContractsForVault, useContractTemplates, useRemoveContractFromActiveVault, useRemoveLegacyContractFromActiveVault } from "../hooks/useContractTemplates";
import { getDataSource } from "../../../data/source";
import { APP_ORIGIN } from "../../../shared/lib/appOrigin";
import { friendlyError } from "../../../shared/lib/friendlyError";
import { requireSupabase } from "@/lib/supabase.client";
import { useSessionStore } from "../../../auth/useSessionStore";
import { ContractVaultRecords } from "../components/ContractVaultRecords";
import { filterContractVaultRows } from "../lib/contractVaultSearch";
import { LegacyContractLinkReview } from "../components/LegacyContractLinkReview";
import { LegacyContractLinkHistory, LegacyContractLinkWithdrawal } from "../components/LegacyContractLinkWithdrawal";
import type { ContractGeneration } from "../../../types/domain";

// NEW page (docs/plans/16-contract-of-sale-build-plan.md §4) -- a real
// browsing UI over contract_generations, the data that already existed
// but had no UI of its own (every "Generate" creates this row, but it
// only ever surfaced as a flat "Previously generated" list on the
// Generate screen itself). Re-download always serves the stored
// content_snapshot's PDF -- never regenerates -- matching the integrity
// rule the generation pipeline itself already enforces (§8 of the
// blueprint): a template edit after generation can never retroactively
// change what a past generation shows.
export function ContractVaultScreen() {
  return <Suspense fallback={<p role="status" className="text-sm text-muted-foreground">Loading contracts…</p>}><ContractVaultContent /></Suspense>;
}

function ContractVaultContent() {
  const router = useRouter();
  const generationId = useSearchParams().get("generation");
  const { data: generations, isLoading, isError, refetch } = useAllContractsForVault();
  const { data: templates } = useContractTemplates();
  const [query, setQuery] = useState("");
  const [showRemoved, setShowRemoved] = useState(false);
  const [page, setPage] = useState(0);
  const [legacyLinkMode, setLegacyLinkMode] = useState<"review" | "replace" | null>(null);
  const [historyTarget, setHistoryTarget] = useState<ContractGeneration | null>(null);
  const [shareTarget, setShareTarget] = useState<ContractGeneration | null>(null);
  const [removeTarget, setRemoveTarget] = useState<ContractGeneration | null>(null);
  const [removeReason, setRemoveReason] = useState("");
  const manager = useSessionStore((state) => state.profile?.role === "manager");
  const shareLink = useMutation({
    mutationFn: async (generationId: string) => {
      const token = await getDataSource().contractShareLinks.ensureForGeneration(generationId);
      return `${APP_ORIGIN}/contract/${token}`;
    },
  });
  const removeFromVault = useRemoveContractFromActiveVault();
  const removeLegacy = useRemoveLegacyContractFromActiveVault();

  // An issuance recovery link is a view filter, never authority to access a
  // PDF. Match only an exact active generation from the existing RLS-scoped
  // Vault; a same-name contract or a legacy log must never be substituted.
  const filtered = generationId
    ? (generations ?? []).filter(record => record.id === generationId && !record.isLegacyRecord && !record.voidedAt && !!record.pdfStoragePath)
    : filterContractVaultRows(generations ?? [], query, manager && showRemoved);
  const pageSize = 25;
  const lastPage = Math.max(0, Math.ceil(filtered.length / pageSize) - 1);
  const currentPage = Math.min(page, lastPage);
  const visible = filtered.slice(currentPage * pageSize, (currentPage + 1) * pageSize);

  function closeRemove() {
    setRemoveTarget(null);
    setRemoveReason("");
    removeFromVault.reset();
    removeLegacy.reset();
  }

  return (
    <div>
      <PageHeader title="Contract vault" description="Download issued PDFs and review issuance logs. To replace a contract, Management can remove the old copy from the active Vault without losing its audit record." />

      {generationId && <Card className="mb-4"><CardContent className="space-y-3 pt-6">
        <p role="status" className="text-sm">{filtered.length === 1 && !isError ? "Contract issued. If the automatic download did not start, download this saved PDF below; do not generate another copy." : "Looking for the exact saved contract in your authorized Vault."}</p>
        <Button type="button" variant="outline" onClick={() => { setPage(0); router.replace("/dashboard/contract-of-sale/vault"); }}>View all contracts</Button>
      </CardContent></Card>}
      {!generationId && <Card className="mb-4">
        <CardContent className="pt-6">
          <div className="flex flex-wrap items-center gap-3">
            <Input aria-label="Search contracts by client name or Nova Royale Plot ID" placeholder="Client name or Nova Royale Plot ID" value={query} onChange={(e) => { setQuery(e.target.value); setPage(0); }} className="max-w-sm" />
            {manager && <Button type="button" variant="outline" size="sm" onClick={() => { setShowRemoved((value) => !value); setPage(0); }}>{showRemoved ? "Hide removed" : "Show removed"}</Button>}
          </div>
        </CardContent>
      </Card>}

      {isLoading || isError || filtered.length === 0 ? <Card><CardContent className="flex flex-wrap items-center gap-3">
        <p role={isError ? "alert" : "status"} className="text-sm text-muted-foreground">
          {isLoading ? "Loading contracts…" : isError ? "Could not load the complete Contract Vault." : generationId ? "This saved contract is not available in your current Vault. Retry or ask Management to verify it. Do not generate another copy." : query.trim() ? "No contracts match that search." : "No contracts in this view."}
        </p>
        {(isError || (generationId && !isLoading)) && <Button type="button" variant="outline" onClick={() => void refetch()}>Retry</Button>}
      </CardContent></Card> : <>
      <ContractVaultRecords
        records={visible}
        templateName={(record) => (templates ?? []).find((template) => template.id === record.templateId)?.name ?? "Template"}
        manager={manager}
        onDownload={downloadVaultPdf}
        onShare={(record) => { setShareTarget(record); shareLink.mutate(record.id); }}
        onHistory={setHistoryTarget}
        onRemove={setRemoveTarget}
      />
      <nav aria-label="Contract Vault pages" className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <p role="status" className="text-xs text-muted-foreground">Showing {currentPage * pageSize + 1}–{Math.min((currentPage + 1) * pageSize, filtered.length)} of {filtered.length} contracts and issuance logs</p>
        <div className="flex gap-2">
          <Button type="button" size="sm" variant="outline" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>Previous</Button>
          <Button type="button" size="sm" variant="outline" disabled={currentPage >= lastPage} onClick={() => setPage(currentPage + 1)}>Next</Button>
        </div>
      </nav>
      </>}

      <Dialog open={!!shareTarget} onOpenChange={(open) => { if (!open) { setShareTarget(null); setLegacyLinkMode(null); shareLink.reset(); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Contract download link</DialogTitle>
            <DialogDescription>Share the issued PDF for {shareTarget?.clientName}.</DialogDescription>
          </DialogHeader>
          {legacyLinkMode && manager && shareTarget && <LegacyContractLinkReview key={legacyLinkMode} generation={shareTarget} replace={legacyLinkMode === "replace"} onReplace={() => setLegacyLinkMode("replace")} />}
          {!legacyLinkMode && shareLink.isPending && <p role="status" className="text-sm text-muted-foreground">Getting link…</p>}
          {!legacyLinkMode && shareLink.isError && <p role="alert" className="text-sm text-destructive">{friendlyError(shareLink.error, "Could not get the contract download link.")}</p>}
          {!legacyLinkMode && shareLink.data && <Input aria-label="Contract download link" value={shareLink.data} readOnly onFocus={(event) => event.currentTarget.select()} />}
          {!legacyLinkMode && manager && shareTarget && <LegacyContractLinkWithdrawal key={shareTarget.id} generationId={shareTarget.id} onWithdrawn={() => shareLink.reset()} onReplace={() => setLegacyLinkMode("replace")} />}
          {!legacyLinkMode && shareLink.isError && shareTarget && (
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => shareLink.mutate(shareTarget.id)}>Try again</Button>
              {manager && <Button type="button" onClick={() => setLegacyLinkMode("review")}>Review legacy issuance</Button>}
            </DialogFooter>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={!!historyTarget} onOpenChange={(open) => { if (!open) setHistoryTarget(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Contract link history</DialogTitle>
            <DialogDescription>Legacy link decisions for {historyTarget?.clientName}.</DialogDescription>
          </DialogHeader>
          {manager && historyTarget && <LegacyContractLinkHistory key={historyTarget.id} generationId={historyTarget.id} />}
        </DialogContent>
      </Dialog>

      <Dialog open={!!removeTarget} onOpenChange={(open) => { if (!open) closeRemove(); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remove from active vault?</DialogTitle>
            <DialogDescription>{removeTarget?.isLegacyRecord ? "This issuance log is kept in the audit history under Show removed. Review any stored PDF for the same issuance separately." : "The issued PDF is kept in the audit history. This copy will disappear from the active list, and Management can find it under Show removed."}</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="contract-remove-reason">Reason for removal</Label>
            <Input id="contract-remove-reason" value={removeReason} onChange={(event) => setRemoveReason(event.target.value)} placeholder="For example, incorrect client address" />
          </div>
          {(removeFromVault.isError || removeLegacy.isError) && <p role="alert" className="text-sm text-destructive">{((removeFromVault.error || removeLegacy.error) as Error).message}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={closeRemove}>Cancel</Button>
            <Button type="button" variant="destructive" disabled={removeReason.trim().length < 5 || removeFromVault.isPending || removeLegacy.isPending} onClick={() => { if (!removeTarget) return; const action = removeTarget.isLegacyRecord ? removeLegacy : removeFromVault; action.mutate({ id: removeTarget.id, reason: removeReason }, { onSuccess: closeRemove }); }}>{removeFromVault.isPending || removeLegacy.isPending ? "Removing…" : "Remove from active vault"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

async function downloadVaultPdf(storagePath: string): Promise<void> {
  const { data, error } = await requireSupabase().storage.from("contract-pdfs").createSignedUrl(storagePath, 60, { download: true });
  if (error || !data?.signedUrl) throw new Error("The stored PDF is not available.");
  const link = document.createElement("a");
  link.href = data.signedUrl;
  link.download = "";
  link.rel = "noopener noreferrer";
  document.body.append(link);
  try { link.click(); }
  finally { link.remove(); }
}
