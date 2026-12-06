"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { requireSupabase } from "@/lib/supabase.client";
import { checkReceiptText, type ReceiptCheck } from "./receipt-check";

type Advance = {
  id: string; request_id: string; source_vault_id: string; amount: number;
  paid_on: string; evidence_reference: string; proof_path: string;
  recorded_at: string; recorded_by: string; journal_id: string;
};
type Reversal = { advance_id: string; reason: string; evidence_reference: string; recorded_at: string; recorded_by: string };
type Retirement = { advance_id: string; amount: number; reviewed_at: string; reviewed_by: string };
type Receipt = {
  id: string; advance_id: string; amount: number; expense_date: string;
  merchant: string; receipt_reference: string; receipt_path: string;
  status: string; submitted_at: string; submitted_by: string;
  reviewed_at: string | null; reviewed_by: string | null; review_note: string | null;
};
type Vault = { id: string; name: string; code: string; balance: number; active: boolean };
type Props = {
  request: {
    id: string; amount: number; status: string; requester_id: string;
    category: string; purpose: string; needed_by: string; created_at: string;
    approved_at: string | null;
  };
  department: string;
  events: {
    actor_id: string; event_type: string; to_status: string;
    note: string; occurred_at: string;
  }[] | undefined;
  financeHead: boolean; manager: boolean; userId: string;
  person: (id: string) => string;
};
const money = (n: number) => new Intl.NumberFormat("en-GH", { style: "currency", currency: "GHS" }).format(n);
const cents = (n: number) => Math.round(n * 100);
const amountValid = (s: string) => /^\d{1,12}(?:\.\d{1,2})?$/.test(s) && Number(s) > 0;
const extension: Record<string, string> = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png" };
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" });

function CheckFindings({ check }: { check: ReceiptCheck }) {
  const label = (value: ReceiptCheck["amount"]) => value === "found" ? "Found in document" : value === "not_found" ? "Not found; inspect original" : "Unreadable; inspect original";
  return <div className="space-y-2 rounded-lg border bg-muted/30 p-3 text-sm" role="status">
    <p className="font-medium">Document reading aid</p>
    <p className="text-muted-foreground">Reading can miss faded print or mistake line items for totals. Compare the original before accepting an expense.</p>
    <div className="grid gap-1 sm:grid-cols-3"><p>Amount: {label(check.amount)}</p><p>Merchant: {label(check.merchant)}</p><p>Reference: {label(check.reference)}</p></div>
    {check.visibleAmounts.length > 0 && <p>Currency amounts seen: {check.visibleAmounts.map(money).join(", ")}</p>}
    <details><summary className="cursor-pointer">Show extracted text</summary><pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words text-xs">{check.text || "No text recognized."}</pre></details>
  </div>;
}

async function uploadProof(requestId: string, file: File) {
  const sb = requireSupabase();
  const path = `${requestId}/${crypto.randomUUID()}.${extension[file.type]}`;
  const result = await sb.storage.from("finance-request-proofs").upload(path, file, { contentType: file.type, upsert: false });
  if (result.error) throw result.error;
  return path;
}

async function downloadProof(path: string) {
  const result = await requireSupabase().storage.from("finance-request-proofs").download(path);
  if (result.error || !result.data) throw result.error ?? new Error("Proof is unavailable.");
  const url = URL.createObjectURL(result.data);
  const link = document.createElement("a");
  link.href = url;
  link.download = path.split("/").at(-1) ?? "proof.pdf";
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function RequestSettlementPanel({ request, department, events, financeHead, manager, userId, person }: Props) {
  const qc = useQueryClient();
  const [vaultId, setVaultId] = useState("");
  const [amount, setAmount] = useState("");
  const [paidOn, setPaidOn] = useState(today());
  const [paymentReference, setPaymentReference] = useState("");
  const [paymentProof, setPaymentProof] = useState<File | null>(null);
  const [paymentFileKey, setPaymentFileKey] = useState(0);
  const [receiptAdvanceId, setReceiptAdvanceId] = useState("");
  const [receiptAmount, setReceiptAmount] = useState("");
  const [expenseDate, setExpenseDate] = useState(today());
  const [merchant, setMerchant] = useState("");
  const [receiptReference, setReceiptReference] = useState("");
  const [receiptProof, setReceiptProof] = useState<File | null>(null);
  const [receiptText, setReceiptText] = useState<string | null>(null);
  const [reviewText, setReviewText] = useState<{ id: string; text: string } | null>(null);
  const [readingReceipt, setReadingReceipt] = useState(false);
  const [receiptFileKey, setReceiptFileKey] = useState(0);
  const [reviewId, setReviewId] = useState("");
  const [reviewNote, setReviewNote] = useState("");
  const [reverseId, setReverseId] = useState("");
  const [reverseReference, setReverseReference] = useState("");
  const [reverseReason, setReverseReason] = useState("");
  const [message, setMessage] = useState("");
  const [packetPending, setPacketPending] = useState(false);
  const query = useQuery({
    queryKey: ["finance-request-settlement", request.id],
    enabled: request.status === "approved",
    queryFn: async () => {
      const sb = requireSupabase();
      const advanceResult = await sb.from("finance_request_advances")
        .select("id,request_id,source_vault_id,amount,paid_on,evidence_reference,proof_path,recorded_at,recorded_by,journal_id")
        .eq("request_id", request.id).order("recorded_at");
      if (advanceResult.error) throw advanceResult.error;
      const advances = (advanceResult.data ?? []) as Advance[];
      const ids = advances.map((a) => a.id);
      const empty = { data: [], error: null };
      const [reversals, retirements, receipts, vaults] = await Promise.all([
        ids.length ? sb.from("finance_request_advance_reversals")
          .select("advance_id,reason,evidence_reference,recorded_at,recorded_by").in("advance_id", ids) : empty,
        ids.length ? sb.from("finance_request_retirements")
          .select("advance_id,amount,reviewed_at,reviewed_by").in("advance_id", ids) : empty,
        ids.length ? sb.from("finance_request_receipt_submissions")
          .select("id,advance_id,amount,expense_date,merchant,receipt_reference,receipt_path,status,submitted_at,submitted_by,reviewed_at,reviewed_by,review_note")
          .in("advance_id", ids).order("submitted_at") : empty,
        financeHead || manager ? sb.rpc("finance_list_vault_balances") : empty,
      ]);
      for (const result of [reversals, retirements, receipts, vaults]) if (result.error) throw result.error;
      return {
        advances,
        reversals: (reversals.data ?? []) as Reversal[],
        retirements: (retirements.data ?? []) as Retirement[],
        receipts: (receipts.data ?? []) as Receipt[],
        vaults: (vaults.data ?? []) as Vault[],
      };
    },
  });
  const data = query.data;
  const active = data?.advances.filter((a) => !data.reversals.some((r) => r.advance_id === a.id)) ?? [];
  const paid = active.reduce((sum, a) => sum + cents(Number(a.amount)), 0);
  const remaining = Math.max(0, cents(Number(request.amount)) - paid);
  const selectedVault = data?.vaults.find((v) => v.id === vaultId && v.active);
  const selectedAdvance = active.find((a) => a.id === receiptAdvanceId);
  const availableForReceipt = (a: Advance) => cents(Number(a.amount))
    - (data?.retirements.filter((r) => r.advance_id === a.id).reduce((s, r) => s + cents(Number(r.amount)), 0) ?? 0)
    - (data?.receipts.filter((r) => r.advance_id === a.id && r.status === "pending")
      .reduce((s, r) => s + cents(Number(r.amount)), 0) ?? 0);
  const validFile = (file: File | null) => Boolean(file && file.size > 0 && file.size <= 5 * 1024 * 1024 && extension[file.type]);
  const paymentValid = Boolean(financeHead && selectedVault && amountValid(amount)
    && cents(Number(amount)) <= remaining && cents(Number(amount)) <= cents(Number(selectedVault?.balance ?? 0))
    && paidOn && paidOn <= today() && paymentReference.trim().length >= 4 && validFile(paymentProof));
  const receiptValid = Boolean(selectedAdvance && amountValid(receiptAmount)
    && cents(Number(receiptAmount)) <= availableForReceipt(selectedAdvance)
    && expenseDate >= selectedAdvance.paid_on && expenseDate <= today()
    && merchant.trim().length >= 2 && receiptReference.trim().length >= 4 && validFile(receiptProof));
  const draftCheck = receiptText === null ? null : checkReceiptText(receiptText, {
    amount: Number(receiptAmount), merchant, reference: receiptReference,
  });
  const reviewedReceipt = data?.receipts.find((r) => r.id === reviewId);
  const managementCheck = reviewText?.id === reviewId && reviewedReceipt
    ? checkReceiptText(reviewText.text, { amount: Number(reviewedReceipt.amount), merchant: reviewedReceipt.merchant, reference: reviewedReceipt.receipt_reference }) : null;
  const readDraftReceipt = async () => {
    if (!receiptProof || readingReceipt) return;
    setReadingReceipt(true); setReceiptText(null);
    try {
      const { readReceiptText } = await import("./receipt-reader");
      setReceiptText(await readReceiptText(receiptProof));
    } catch (error) { setMessage(error instanceof Error ? error.message : "Receipt could not be read. Check the original manually."); }
    finally { setReadingReceipt(false); }
  };
  const readReviewReceipt = async () => {
    if (!reviewedReceipt || readingReceipt) return;
    setReadingReceipt(true); setReviewText(null);
    try {
      const result = await requireSupabase().storage.from("finance-request-proofs").download(reviewedReceipt.receipt_path);
      if (result.error || !result.data) throw result.error ?? new Error("Receipt file unavailable.");
      const { readReceiptText } = await import("./receipt-reader");
      setReviewText({ id: reviewedReceipt.id, text: await readReceiptText(result.data) });
    } catch (error) { setMessage(error instanceof Error ? error.message : "Receipt could not be read. Check the original manually."); }
    finally { setReadingReceipt(false); }
  };
  const refresh = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ["finance-request-settlement", request.id] }),
      qc.invalidateQueries({ queryKey: ["finance-vaults"] }),
      qc.invalidateQueries({ queryKey: ["finance-requests"] }),
    ]);
  };
  const recordPayment = useMutation({
    mutationFn: async () => {
      if (!paymentValid || !paymentProof) throw new Error("Complete the payment and proof fields.");
      const sb = requireSupabase();
      const path = await uploadProof(request.id, paymentProof);
      const key = crypto.randomUUID();
      const recorded = await sb.rpc("finance_record_request_advance", {
        p_request_id: request.id, p_vault_id: vaultId, p_amount: Number(amount),
        p_paid_on: paidOn, p_evidence_reference: paymentReference.trim(),
        p_proof_path: path, p_idempotency_key: key,
      });
      if (recorded.error) {
        const check = await sb.from("finance_request_advances").select("id").eq("proof_path", path).maybeSingle();
        if (check.data) return check.data.id;
        if (check.error) throw new Error(`Payment status could not be confirmed. Check history before retrying: ${check.error.message}`);
        const cleanup = await sb.storage.from("finance-request-proofs").remove([path]);
        if (cleanup.error) throw new Error(`${recorded.error.message} Uploaded proof needs Finance cleanup.`);
        throw recorded.error;
      }
      return recorded.data;
    },
    onSuccess: async () => {
      await refresh(); setAmount(""); setPaymentReference(""); setPaymentProof(null); setPaymentFileKey((n) => n + 1);
      setMessage("Confirmed payment recorded as an accountable advance. No bank transfer was initiated.");
    },
    onError: (error) => setMessage(error instanceof Error ? error.message : "Payment could not be recorded."),
  });
  const submitReceipt = useMutation({
    mutationFn: async () => {
      if (!receiptValid || !receiptProof) throw new Error("Complete the receipt details and attach a PDF or image.");
      const sb = requireSupabase();
      const path = await uploadProof(request.id, receiptProof);
      const recorded = await sb.rpc("finance_submit_request_receipt", {
        p_advance_id: receiptAdvanceId, p_amount: Number(receiptAmount), p_expense_date: expenseDate,
        p_merchant: merchant.trim(), p_receipt_reference: receiptReference.trim(), p_receipt_path: path,
      });
      if (recorded.error) {
        const check = await sb.from("finance_request_receipt_submissions").select("id").eq("receipt_path", path).maybeSingle();
        if (check.data) return check.data.id;
        if (check.error) throw new Error(`Receipt status could not be confirmed. Check history before retrying: ${check.error.message}`);
        const cleanup = await sb.storage.from("finance-request-proofs").remove([path]);
        if (cleanup.error) throw new Error(`${recorded.error.message} Uploaded receipt needs Finance cleanup.`);
        throw recorded.error;
      }
      return recorded.data;
    },
    onSuccess: async () => {
      await refresh(); setReceiptAmount(""); setMerchant(""); setReceiptReference("");
      setReceiptProof(null); setReceiptText(null); setReceiptFileKey((n) => n + 1);
      setMessage("Receipt submitted for Management review. The advance remains open until accepted.");
    },
    onError: (error) => setMessage(error instanceof Error ? error.message : "Receipt could not be submitted."),
  });
  const reviewReceipt = useMutation({
    mutationFn: async (action: "accept" | "reject") => {
      const result = await requireSupabase().rpc("finance_review_request_receipt", {
        p_submission_id: reviewId, p_action: action, p_review_note: reviewNote.trim(),
        p_idempotency_key: crypto.randomUUID(),
      });
      if (result.error) throw result.error;
      return action;
    },
    onSuccess: async (action) => {
      await refresh(); setReviewId(""); setReviewNote(""); setReviewText(null);
      setMessage(action === "accept" ? "Receipt accepted and the advance retired as an expense." : "Receipt rejected; the advance remains open.");
    },
    onError: (error) => setMessage(error instanceof Error ? error.message : "Review could not be saved."),
  });
  const reversePayment = useMutation({
    mutationFn: async () => {
      const result = await requireSupabase().rpc("finance_reverse_request_advance", {
        p_advance_id: reverseId, p_evidence_reference: reverseReference.trim(),
        p_reason: reverseReason.trim(), p_idempotency_key: crypto.randomUUID(),
      });
      if (result.error) throw result.error;
      return result.data;
    },
    onSuccess: async () => {
      await refresh(); setReverseId(""); setReverseReference(""); setReverseReason("");
      setMessage("Advance reversed with a linked journal entry. The original record remains visible.");
    },
    onError: (error) => setMessage(error instanceof Error ? error.message : "Advance could not be reversed."),
  });
  const downloadPacket = async () => {
    if (!data || !events || packetPending) return;
    setPacketPending(true);
    setMessage("");
    try {
      const sb = requireSupabase();
      const sources = [
        ...data.advances.map((a) => ({ label: "Payment proof", reference: a.evidence_reference,
          status: data.reversals.some((v) => v.advance_id === a.id) ? "Reversed" : "Posted", path: a.proof_path })),
        ...data.receipts.map((r) => ({ label: "Expense receipt", reference: r.receipt_reference,
          status: r.status, path: r.receipt_path })),
      ];
      const evidence = [] as {
        label: string; reference: string; status: string; kind: "pdf" | "jpg" | "png"; blob: Blob;
      }[];
      for (const source of sources) {
        const kind = source.path.toLowerCase().split(".").at(-1);
        if (kind !== "pdf" && kind !== "jpg" && kind !== "jpeg" && kind !== "png")
          throw new Error(`Unsupported proof format for ${source.reference}.`);
        const result = await sb.storage.from("finance-request-proofs").download(source.path);
        if (result.error || !result.data)
          throw new Error(`Could not include ${source.reference}: ${result.error?.message ?? "file missing"}. No packet was saved.`);
        evidence.push({ label: source.label, reference: source.reference, status: source.status,
          kind: kind === "jpeg" ? "jpg" : kind, blob: result.data });
      }
      const { buildRequestRetirementPdf } = await import("./request-retirement-pdf");
      const bytes = await buildRequestRetirementPdf({
        request: { ...request, requester: person(request.requester_id), department },
        events: events.map((e) => ({ ...e, actor: person(e.actor_id) })),
        advances: data.advances.map((a) => ({ ...a,
          vault: data.vaults.find((v) => v.id === a.source_vault_id)?.name ?? "Finance vault",
          recorded_by: person(a.recorded_by),
          reversed: data.reversals.some((v) => v.advance_id === a.id),
        })),
        reversals: data.reversals.map((v) => ({ ...v, recorded_by: person(v.recorded_by) })),
        receipts: data.receipts.map((r) => ({ ...r,
          submitted_by: person(r.submitted_by),
          reviewed_by: r.reviewed_by ? person(r.reviewed_by) : null,
        })),
        evidence,
      });
      const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: "application/pdf" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `Palmstead-request-retirement-${request.id.slice(0, 8)}.pdf`;
      document.body.append(link); link.click(); link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setMessage(`Downloaded settlement packet with ${evidence.length} original proof file${evidence.length === 1 ? "" : "s"}.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not create the complete packet.");
    } finally {
      setPacketPending(false);
    }
  };
  if (request.status !== "approved") return null;
  return <Card className="min-w-0">
    <CardHeader><CardTitle>Payment and receipt retirement</CardTitle>
      <CardDescription>Approval reserves the amount. Record money only after it has actually been paid; submitted receipts require independent review.</CardDescription>
    </CardHeader>
    <CardContent className="space-y-6">
      {query.isLoading && <p className="text-sm text-muted-foreground">Loading payment history…</p>}
      {query.isError && <p role="alert" className="text-sm text-destructive">{query.error.message}</p>}
      {message && <p role="status" className="text-sm">{message}</p>}
      {data && <>
        <Button type="button" variant="outline" disabled={!events || packetPending} onClick={downloadPacket}>
          {packetPending ? "Preparing full packet…" : "Download settlement and evidence PDF"}
        </Button>
        <div className="grid gap-2 sm:grid-cols-3">
          <div className="rounded-lg border p-3"><p className="text-xs text-muted-foreground">Approved</p><p className="font-semibold tabular-nums">{money(Number(request.amount))}</p></div>
          <div className="rounded-lg border p-3"><p className="text-xs text-muted-foreground">Paid advances</p><p className="font-semibold tabular-nums">{money(paid / 100)}</p></div>
          <div className="rounded-lg border p-3"><p className="text-xs text-muted-foreground">Yet to pay</p><p className="font-semibold tabular-nums">{money(remaining / 100)}</p></div>
        </div>
        {financeHead && remaining > 0 && <form className="space-y-3 rounded-lg border p-4" onSubmit={(e) => { e.preventDefault(); recordPayment.mutate(); }}>
          <h4 className="font-medium">Record confirmed payment</h4>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1"><Label htmlFor="request-pay-vault">Funding vault</Label><select id="request-pay-vault" className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm" value={vaultId} onChange={(e) => setVaultId(e.target.value)} required><option value="">Choose funded vault</option>{data.vaults.filter((v) => v.active && Number(v.balance) > 0).map((v) => <option key={v.id} value={v.id}>{v.code} · {v.name} ({money(Number(v.balance))})</option>)}</select></div>
            <div className="space-y-1"><Label htmlFor="request-pay-amount">Amount paid (GHS)</Label><Input id="request-pay-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required /></div>
            <div className="space-y-1"><Label htmlFor="request-pay-date">Date paid</Label><Input id="request-pay-date" type="date" max={today()} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} required /></div>
            <div className="space-y-1"><Label htmlFor="request-pay-reference">Bank or cash reference</Label><Input id="request-pay-reference" value={paymentReference} onChange={(e) => setPaymentReference(e.target.value)} minLength={4} maxLength={200} required /></div>
            <div className="space-y-1 sm:col-span-2"><Label htmlFor="request-pay-proof">Payment proof (PDF, JPEG or PNG, up to 5 MB)</Label><Input key={paymentFileKey} id="request-pay-proof" type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" onChange={(e) => setPaymentProof(e.target.files?.[0] ?? null)} required /></div>
          </div>
          <Button disabled={!paymentValid || recordPayment.isPending}>{recordPayment.isPending ? "Recording…" : "Record paid advance"}</Button>
        </form>}
        <section className="space-y-3"><h4 className="font-medium">Advance history</h4>
          {data.advances.length === 0 && <p className="text-sm text-muted-foreground">No payment recorded for this request.</p>}
          {data.advances.map((a) => {
            const reversal = data.reversals.find((r) => r.advance_id === a.id);
            const retired = data.retirements.filter((r) => r.advance_id === a.id).reduce((s, r) => s + cents(Number(r.amount)), 0);
            const pending = data.receipts.filter((r) => r.advance_id === a.id && r.status === "pending").length;
            return <div key={a.id} className="space-y-2 rounded-lg border p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2"><strong className="tabular-nums">{money(Number(a.amount))}</strong><Badge variant={reversal ? "outline" : "secondary"}>{reversal ? "Reversed" : "Paid advance"}</Badge></div>
              <p className="text-muted-foreground">Paid {a.paid_on} · {a.evidence_reference} · recorded by {person(a.recorded_by)} on {new Date(a.recorded_at).toLocaleString()}</p>
              <p>Accepted receipts {money(retired / 100)} · awaiting review {pending} · open balance {money(Math.max(0, availableForReceipt(a)) / 100)}</p>
              {reversal && <p className="text-muted-foreground">Reversed by {person(reversal.recorded_by)} on {new Date(reversal.recorded_at).toLocaleString()}: {reversal.reason}</p>}
              <div className="flex flex-wrap gap-2"><Button type="button" size="sm" variant="outline" onClick={() => downloadProof(a.proof_path).catch((e) => setMessage(e instanceof Error ? e.message : "Proof unavailable."))}>Payment proof</Button>
                {manager && !reversal && retired === 0 && pending === 0 && a.recorded_by !== userId && <Button type="button" size="sm" variant="outline" onClick={() => setReverseId(a.id)}>Reverse advance</Button>}
              </div>
            </div>;
          })}
        </section>
        {reverseId && <form className="space-y-3 rounded-lg border p-4" onSubmit={(e) => { e.preventDefault(); reversePayment.mutate(); }}>
          <h4 className="font-medium">Reverse recorded advance</h4>
          <p className="text-sm text-muted-foreground">Use this only after confirming the payment entry was wrong and no receipt has been accepted. The original stays in the audit trail.</p>
          <Label htmlFor="request-reverse-reference">Reversal reference</Label><Input id="request-reverse-reference" value={reverseReference} onChange={(e) => setReverseReference(e.target.value)} minLength={4} required />
          <Label htmlFor="request-reverse-reason">Reason</Label><Input id="request-reverse-reason" value={reverseReason} onChange={(e) => setReverseReason(e.target.value)} minLength={8} maxLength={500} required />
          <div className="flex gap-2"><Button disabled={reversePayment.isPending || reverseReference.trim().length < 4 || reverseReason.trim().length < 8}>Post reversal</Button><Button type="button" variant="outline" onClick={() => setReverseId("")}>Cancel</Button></div>
        </form>}
        {(request.requester_id === userId || financeHead) && active.some((a) => availableForReceipt(a) > 0) && <form className="space-y-3 rounded-lg border p-4" onSubmit={(e) => { e.preventDefault(); submitReceipt.mutate(); }}>
          <h4 className="font-medium">Submit expense receipt</h4><p className="text-sm text-muted-foreground">A receipt is evidence for the paid advance. It does not become an accepted expense until Management reviews it.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1"><Label htmlFor="request-receipt-advance">Paid advance</Label><select id="request-receipt-advance" className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm" value={receiptAdvanceId} onChange={(e) => setReceiptAdvanceId(e.target.value)} required><option value="">Choose advance</option>{active.filter((a) => availableForReceipt(a) > 0).map((a) => <option key={a.id} value={a.id}>{a.paid_on} · {a.evidence_reference} · {money(availableForReceipt(a) / 100)} open</option>)}</select></div>
            <div className="space-y-1"><Label htmlFor="request-receipt-amount">Receipt amount (GHS)</Label><Input id="request-receipt-amount" inputMode="decimal" value={receiptAmount} onChange={(e) => setReceiptAmount(e.target.value)} required /></div>
            <div className="space-y-1"><Label htmlFor="request-receipt-date">Expense date</Label><Input id="request-receipt-date" type="date" min={selectedAdvance?.paid_on} max={today()} value={expenseDate} onChange={(e) => setExpenseDate(e.target.value)} required /></div>
            <div className="space-y-1"><Label htmlFor="request-receipt-merchant">Merchant</Label><Input id="request-receipt-merchant" value={merchant} onChange={(e) => setMerchant(e.target.value)} minLength={2} maxLength={200} required /></div>
            <div className="space-y-1"><Label htmlFor="request-receipt-reference">Receipt number or reference</Label><Input id="request-receipt-reference" value={receiptReference} onChange={(e) => setReceiptReference(e.target.value)} minLength={4} maxLength={200} required /></div>
            <div className="space-y-1"><Label htmlFor="request-receipt-file">Receipt (PDF, JPEG or PNG, up to 5 MB)</Label><Input key={receiptFileKey} id="request-receipt-file" type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" onChange={(e) => { setReceiptProof(e.target.files?.[0] ?? null); setReceiptText(null); }} required /></div>
          </div>
          {receiptProof && <Button type="button" variant="outline" disabled={readingReceipt || !validFile(receiptProof)} onClick={readDraftReceipt}>{readingReceipt ? "Reading on this device…" : "Read receipt and check entries"}</Button>}
          {draftCheck && <CheckFindings check={draftCheck} />}
          <Button disabled={!receiptValid || submitReceipt.isPending}>{submitReceipt.isPending ? "Submitting…" : "Submit receipt for review"}</Button>
        </form>}
        <section className="space-y-3"><h4 className="font-medium">Receipt reviews</h4>
          {data.receipts.length === 0 && <p className="text-sm text-muted-foreground">No receipts submitted yet.</p>}
          {data.receipts.map((r) => <div key={r.id} className="space-y-2 rounded-lg border p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2"><strong>{r.merchant} · {money(Number(r.amount))}</strong><Badge variant={r.status === "accepted" ? "default" : "secondary"}>{r.status}</Badge></div>
            <p className="text-muted-foreground">Expense {r.expense_date} · {r.receipt_reference} · submitted by {person(r.submitted_by)} on {new Date(r.submitted_at).toLocaleString()}</p>
            {r.reviewed_at && <p>Reviewed by {person(r.reviewed_by ?? "")} on {new Date(r.reviewed_at).toLocaleString()}: {r.review_note}</p>}
            <div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" onClick={() => downloadProof(r.receipt_path).catch((e) => setMessage(e instanceof Error ? e.message : "Receipt unavailable."))}>View receipt</Button>
          {manager && r.status === "pending" && r.submitted_by !== userId && <Button size="sm" variant="outline" onClick={() => { setReviewId(r.id); setReviewText(null); }}>Review</Button>}
            </div>
          </div>)}
        </section>
        {reviewId && <div className="space-y-3 rounded-lg border p-4"><h4 className="font-medium">Review submitted receipt</h4>
          <p className="text-sm text-muted-foreground">Compare the attached receipt with the request, paid amount, merchant, date and reference. Document reading is an aid; Management makes the decision.</p>
          <p className="text-sm">Request: {request.purpose} · approved {money(Number(request.amount))} · paid advance {reviewedReceipt ? money(Number(data.advances.find((a) => a.id === reviewedReceipt.advance_id)?.amount ?? 0)) : "-"}</p>
          <Button type="button" variant="outline" disabled={readingReceipt} onClick={readReviewReceipt}>{readingReceipt ? "Reading on this device…" : "Read receipt and check entries"}</Button>
          {managementCheck && <CheckFindings check={managementCheck} />}
          <Label htmlFor="request-review-note">Review findings</Label><Input id="request-review-note" value={reviewNote} onChange={(e) => setReviewNote(e.target.value)} minLength={8} maxLength={1000} />
          <div className="flex flex-wrap gap-2"><Button disabled={reviewReceipt.isPending || reviewNote.trim().length < 8} onClick={() => reviewReceipt.mutate("accept")}>Accept and retire</Button>
            <Button variant="destructive" disabled={reviewReceipt.isPending || reviewNote.trim().length < 8} onClick={() => reviewReceipt.mutate("reject")}>Reject</Button>
            <Button variant="outline" onClick={() => { setReviewId(""); setReviewText(null); }}>Cancel</Button></div>
        </div>}
      </>}
    </CardContent>
  </Card>;
}

