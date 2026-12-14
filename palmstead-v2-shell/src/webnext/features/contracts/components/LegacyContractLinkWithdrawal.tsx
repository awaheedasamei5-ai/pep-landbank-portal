"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { requireSupabase } from "@/lib/supabase.client";
import { friendlyError } from "../../../shared/lib/friendlyError";

import { LegacyReplacementLinkAudit } from "./LegacyReplacementLinkAudit";

type Review = {
  contract_id: string;
  reviewed_at: string;
  reason: string;
  reviewed_by: string;
  reviewer_name: string | null;
  withdrawn_at: string | null;
  withdrawal_reason: string | null;
  withdrawn_by: string | null;
  withdrawer_name: string | null;
};

function reviewQueryKey(generationId: string) {
  return ["legacyContractLinkReview", generationId];
}

function useLegacyContractLinkAudit(generationId: string) {
  return useQuery({
    queryKey: reviewQueryKey(generationId),
    queryFn: async () => {
      const { data, error } = await requireSupabase().rpc("get_legacy_contract_link_review_audit", {
        p_generation_id: generationId,
      });
      if (error) throw error;
      return ((data as Review[] | null) ?? [])[0] ?? null;
    },
    retry: false,
  });
}

function ReviewDetails({ review }: { review: Review }) {
  return (
    <div className="space-y-2 text-sm">
      <p className="break-all text-muted-foreground">Issuance log {review.contract_id}</p>
      <p className="break-words">Approved by {review.reviewer_name || review.reviewed_by} · {new Date(review.reviewed_at).toLocaleString()}</p>
      <p className="break-words">{review.reason}</p>
      {review.withdrawn_at && (
        <>
          <p className="break-words">Withdrawn by {review.withdrawer_name || review.withdrawn_by} · {new Date(review.withdrawn_at).toLocaleString()}</p>
          <p className="break-words">{review.withdrawal_reason}</p>
        </>
      )}
    </div>
  );
}

export function LegacyContractLinkHistory({ generationId }: { generationId: string }) {
  const review = useLegacyContractLinkAudit(generationId);

  if (review.isPending) return <p role="status" className="text-sm">Loading review history…</p>;
  if (review.isError) return <p role="alert" className="text-sm">{friendlyError(review.error, "Could not load review history.")} <Button size="sm" type="button" variant="outline" onClick={() => void review.refetch()}>Retry</Button></p>;
  if (!review.data) return <p className="text-sm text-muted-foreground">No legacy link review was recorded for this PDF.</p>;
  return <><ReviewDetails review={review.data} /><LegacyReplacementLinkAudit generationId={generationId} /></>;
}

export function LegacyContractLinkWithdrawal({ generationId, onWithdrawn, onReplace }: {
  generationId: string;
  onWithdrawn: () => void;
  onReplace: () => void;
}) {
  const [reason, setReason] = useState("");
  const [confirming, setConfirming] = useState(false);
  const queryClient = useQueryClient();
  const review = useLegacyContractLinkAudit(generationId);
  const withdraw = useMutation({
    mutationFn: async () => {
      const { error } = await requireSupabase().rpc("withdraw_legacy_contract_link_review", {
        p_generation_id: generationId,
        p_reason: reason.trim(),
      });
      if (error) throw error;
    },
    onSuccess: () => {
      onWithdrawn();
      void queryClient.invalidateQueries({ queryKey: reviewQueryKey(generationId) });
    },
  });
  if (withdraw.isSuccess) return (
    <div className="space-y-2">
      <p role="status" className="text-sm">Review withdrawn. The customer link is blocked.</p>
      <Button type="button" size="sm" variant="outline" onClick={onReplace}>Verify and issue replacement link</Button>
    </div>
  );
  if (review.isError) return <p role="alert" className="text-sm">{friendlyError(review.error, "Could not check the link review.")} <Button size="sm" type="button" variant="outline" onClick={() => void review.refetch()}>Retry</Button></p>;
  if (!review.data) return null;

  return (
    <div className="space-y-2 border-t pt-3 text-sm">
      <ReviewDetails review={review.data} />
      {review.data.withdrawn_at ? (
        <LegacyReplacementLinkAudit generationId={generationId} onRevoked={onWithdrawn} onReplace={onReplace} />
      ) : confirming ? (
        <>
          <p>Withdrawal permanently blocks this customer link.</p>
          <label className="block space-y-1">
            <span>Reason for withdrawal</span>
            <Input value={reason} onChange={(event) => setReason(event.target.value)} maxLength={1000} disabled={withdraw.isPending} />
          </label>
          {withdraw.isError && <p role="alert">{friendlyError(withdraw.error, "Could not withdraw the review.")}</p>}
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" disabled={withdraw.isPending} onClick={() => setConfirming(false)}>Cancel</Button>
            <Button type="button" variant="destructive" disabled={reason.trim().length < 10 || withdraw.isPending} onClick={() => withdraw.mutate()}>
              {withdraw.isPending ? "Withdrawing…" : "Withdraw review and block link"}
            </Button>
          </div>
        </>
      ) : (
        <Button type="button" size="sm" variant="outline" onClick={() => setConfirming(true)}>Withdraw review</Button>
      )}
    </div>
  );
}
