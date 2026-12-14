"use client";

import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { requireSupabase } from "@/lib/supabase.client";
import { APP_ORIGIN } from "../../../shared/lib/appOrigin";
import { friendlyError } from "../../../shared/lib/friendlyError";
import { LegacyContractLinkWithdrawal } from "./LegacyContractLinkWithdrawal";
import { LegacyReplacementLinkAudit } from "./LegacyReplacementLinkAudit";
import type { ContractGeneration } from "../../../types/domain";

type ReviewLog = { id: string; created_at: string; created_by_name: string | null };

export function LegacyContractLinkReview({ generation, replace, onReplace }: {
  generation: ContractGeneration;
  replace: boolean;
  onReplace: () => void;
}) {
  const [withdrawn, setWithdrawn] = useState(false);
  const [logId, setLogId] = useState("");
  const [reason, setReason] = useState("");
  const [opening, setOpening] = useState(false);
  const [pdfError, setPdfError] = useState("");
  const logs = useQuery({
    queryKey: ["legacyContractReviewLogs", generation.id, replace],
    queryFn: async () => {
      const { data, error } = await requireSupabase().rpc(replace ? "list_legacy_contract_replacement_logs" : "list_legacy_contract_review_logs", {
        p_generation_id: generation.id,
      });
      if (error) throw error;
      return (data ?? []) as ReviewLog[];
    },
    retry: false,
  });
  const review = useMutation({
    mutationFn: async () => {
      const { data, error } = await requireSupabase().rpc(replace ? "replace_withdrawn_legacy_contract_link" : "review_legacy_contract_link", {
        p_generation_id: generation.id,
        p_contract_id: logId,
        p_reason: reason.trim(),
      });
      if (error) throw error;
      if (typeof data !== "string" || !data) throw new Error("The contract link is unavailable.");
      return `${APP_ORIGIN}/contract/${data}`;
    },
  });
  async function openPdf() {
    if (!generation.pdfStoragePath) return;
    setOpening(true);
    setPdfError("");
    try {
      const { data, error } = await requireSupabase().storage.from("contract-pdfs").createSignedUrl(generation.pdfStoragePath, 60);
      if (error) throw error;
      if (data?.signedUrl) window.open(data.signedUrl, "_blank", "noopener,noreferrer");
    } catch (error) {
      setPdfError(friendlyError(error, "Could not open the saved PDF."));
    } finally {
      setOpening(false);
    }
  }

  if (review.data) {
    return (
      <div className="space-y-2">
        {!withdrawn && (
          <>
            <p role="status">{replace ? "Replacement link available. The withdrawn link stays blocked." : "Review recorded. The existing download link is available again."}</p>
            <Input aria-label={replace ? "Replacement contract link" : "Restored contract link"} readOnly value={review.data} onFocus={(event) => event.currentTarget.select()} />
          </>
        )}
        {replace && <LegacyReplacementLinkAudit generationId={generation.id} onRevoked={() => setWithdrawn(true)} />}
        {!replace && <LegacyContractLinkWithdrawal generationId={generation.id} onWithdrawn={() => setWithdrawn(true)} onReplace={onReplace} />}
      </div>
    );
  }

  return (
    <div className="space-y-3 text-sm">
      {logs.isPending && <p role="status">Checking issuance logs…</p>}
      {logs.isError && <p role="alert">{friendlyError(logs.error, "Could not check issuance logs.")} <Button size="sm" variant="outline" type="button" onClick={() => void logs.refetch()}>Retry</Button></p>}
      {logs.isSuccess && logs.data.length === 0 && <p>No active issuance log can be matched through this review.</p>}
      {!!logs.data?.length && (
        <>
          <p>Compare the stored PDF with your issuance records. {replace ? "Verify the exact match before issuing a new link. The withdrawn link stays blocked." : "Restore the link only when you can verify the exact match."}</p>
          <Button size="sm" variant="outline" type="button" disabled={opening} onClick={() => void openPdf()}>{opening ? "Opening…" : "Open saved PDF"}</Button>
          {pdfError && <p role="alert">{pdfError}</p>}
          <label className="block space-y-1">
            <span>Verified issuance log</span>
            <select className="w-full rounded-md border bg-background p-2" value={logId} onChange={(event) => setLogId(event.target.value)} disabled={review.isPending}>
              <option value="">Select an active log</option>
              {logs.data.map((log) => <option key={log.id} value={log.id}>{new Date(log.created_at).toLocaleString()} · {log.created_by_name || "Unknown staff"} · {log.id.slice(0, 8)}</option>)}
            </select>
          </label>
          <label className="block space-y-1">
            <span>How you verified the match</span>
            <Input value={reason} onChange={(event) => setReason(event.target.value)} maxLength={1000} disabled={review.isPending} />
          </label>
          {review.isError && <p role="alert">{friendlyError(review.error, replace ? "Could not issue the replacement link." : "Could not restore the contract link.")}</p>}
          <Button type="button" disabled={!logId || reason.trim().length < 10 || review.isPending} onClick={() => review.mutate()}>
            {review.isPending ? "Recording review…" : replace ? "Record review and issue new link" : "Record review and restore link"}
          </Button>
        </>
      )}
    </div>
  );
}
