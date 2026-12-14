"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { requireSupabase } from "@/lib/supabase.client";
import { friendlyError } from "../../../shared/lib/friendlyError";

type ReplacementAudit = {
  contract_id: string;
  reviewed_at: string;
  reason: string;
  reviewed_by: string;
  reviewer_name: string | null;
  revoked_at: string | null;
  revocation_reason: string | null;
  revoked_by: string | null;
  revoker_name: string | null;
};

export function LegacyReplacementLinkAudit({ generationId, onRevoked, onReplace }: {
  generationId: string;
  onRevoked?: () => void;
  onReplace?: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [reason, setReason] = useState("");
  const queryClient = useQueryClient();
  const queryKey = ["legacyContractReplacementAudit", generationId];
  const audit = useQuery({
    queryKey,
    queryFn: async () => {
      const { data, error } = await requireSupabase().rpc("get_legacy_contract_replacement_audit", { p_generation_id: generationId });
      if (error) throw error;
      return ((data as ReplacementAudit[] | null) ?? [])[0] ?? null;
    },
    retry: false,
  });
  const revoke = useMutation({
    mutationFn: async () => {
      const { error } = await requireSupabase().rpc("revoke_legacy_contract_replacement_link", {
        p_generation_id: generationId,
        p_reason: reason.trim(),
      });
      if (error) throw error;
    },
    onSuccess: () => {
      onRevoked?.();
      void queryClient.invalidateQueries({ queryKey });
    },
  });
  if (audit.isError) return <p role="alert" className="text-sm">{friendlyError(audit.error, "Could not load the replacement link review.")} <Button size="sm" type="button" variant="outline" onClick={() => void audit.refetch()}>Retry</Button></p>;
  if (!audit.data) return audit.isSuccess && onReplace ? <Button type="button" size="sm" variant="outline" onClick={onReplace}>Verify and issue replacement link</Button> : null;
  const entry = audit.data;

  return (
    <div className="space-y-2 border-t pt-3 text-sm">
      <p className="font-medium">Replacement link</p>
      <p className="break-all text-muted-foreground">Issuance log {entry.contract_id}</p>
      <p className="break-words">Verified by {entry.reviewer_name || entry.reviewed_by} · {new Date(entry.reviewed_at).toLocaleString()}</p>
      <p className="break-words">{entry.reason}</p>
      {entry.revoked_at ? (
        <>
          <p className="break-words">Revoked by {entry.revoker_name || entry.revoked_by} · {new Date(entry.revoked_at).toLocaleString()}</p>
          <p className="break-words">{entry.revocation_reason}</p>
        </>
      ) : revoke.isSuccess ? (
        <p role="status">Replacement link revoked.</p>
      ) : onRevoked && (
        confirming ? (
          <>
            <p>This permanently blocks the replacement link.</p>
            <label className="block space-y-1">
              <span>Reason for revocation</span>
              <Input value={reason} onChange={(event) => setReason(event.target.value)} maxLength={1000} disabled={revoke.isPending} />
            </label>
            {revoke.isError && <p role="alert">{friendlyError(revoke.error, "Could not revoke the replacement link.")}</p>}
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" disabled={revoke.isPending} onClick={() => setConfirming(false)}>Cancel</Button>
              <Button type="button" variant="destructive" disabled={reason.trim().length < 10 || revoke.isPending} onClick={() => revoke.mutate()}>
                {revoke.isPending ? "Revoking…" : "Revoke replacement link"}
              </Button>
            </div>
          </>
        ) : (
          <div className="flex flex-wrap gap-2">
            {onReplace && <Button type="button" size="sm" variant="outline" onClick={onReplace}>Retrieve replacement link</Button>}
            <Button type="button" variant="outline" size="sm" onClick={() => setConfirming(true)}>Revoke replacement link</Button>
          </div>
        )
      )}
    </div>
  );
}
