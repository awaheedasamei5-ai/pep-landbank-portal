"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { requireSupabase } from "@/lib/supabase.client";
import { friendlyError } from "../../../shared/lib/friendlyError";

type Review = {
  reviewed_at: string;
  reason: string;
  withdrawn_at: string | null;
  withdrawal_reason: string | null;
};

export function LegacyContractLinkWithdrawal({ generationId, onWithdrawn }: {
  generationId: string;
  onWithdrawn: () => void;
}) {
  const [reason, setReason] = useState("");
  const [confirming, setConfirming] = useState(false);
  const queryClient = useQueryClient();
  const queryKey = ["legacyContractLinkReview", generationId];
  const review = useQuery({
    queryKey,
    queryFn: async () => {
      const { data, error } = await requireSupabase().rpc("get_legacy_contract_link_review", {
        p_generation_id: generationId,
      });
      if (error) throw error;
      return ((data as Review[] | null) ?? [])[0] ?? null;
    },
    retry: false,
  });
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
      void queryClient.invalidateQueries({ queryKey });
    },
  });
  if (withdraw.isSuccess) return <p role="status" className="text-sm">Review withdrawn. The customer link is blocked.</p>;
  if (review.isError) return <p role="alert" className="text-sm">{friendlyError(review.error, "Could not check the link review.")} <Button size="sm" type="button" variant="outline" onClick={() => void review.refetch()}>Retry</Button></p>;
  if (!review.data) return null;

  return (
    <div className="space-y-2 border-t pt-3 text-sm">
      <p className="text-muted-foreground">Legacy review recorded {new Date(review.data.reviewed_at).toLocaleString()}.</p>
      <p className="break-words">{review.data.reason}</p>
      {review.data.withdrawn_at ? (
        <p className="break-words">Withdrawn {new Date(review.data.withdrawn_at).toLocaleString()} · {review.data.withdrawal_reason}</p>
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
