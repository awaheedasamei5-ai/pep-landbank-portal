"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, RotateCcw, Wallet } from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireSupabase } from "@/lib/supabase.client";

type Allocation = { id: string; profile_id: string; payout_date: string; amount_pesewas: number };
type Run = { id: string; created_by: string; status: string };
type Vault = { id: string; name: string; kind: string; active: boolean; balance: number };
type Payment = { id: string; allocation_id: string; source_vault_id: string; amount_pesewas: number;
  paid_on: string; evidence_reference: string; proof_path: string; recorded_at: string; recorded_by: string };
type Reversal = { payment_id: string; reason: string; recorded_at: string };
type Props = { month: string; run: Run; actor: string; allocations: Allocation[]; names: Record<string, string> };

const money = (value: number) => `GHS ${(value / 100).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function parseAmount(value: string): number {
  if (!/^\d+(\.\d{1,2})?$/.test(value.trim())) throw new Error("Enter a positive cedi amount with at most two decimal places.");
  const [whole, fraction = ""] = value.trim().split(".");
  const amount = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error("Enter a positive payment amount.");
  return amount;
}

export function TransportSettlementPanel({ month, run, actor, allocations, names }: Props) {
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<Allocation | null>(null);
  const [amount, setAmount] = useState("");
  const [paidOn, setPaidOn] = useState(new Date().toISOString().slice(0, 10));
  const [reference, setReference] = useState("");
  const [proof, setProof] = useState<File | null>(null);
  const [vaultId, setVaultId] = useState("");
  const [reversing, setReversing] = useState<Payment | null>(null);
  const [reversalReference, setReversalReference] = useState("");
  const [reversalReason, setReversalReason] = useState("");
  const [notice, setNotice] = useState("");
  const access = useQuery({ queryKey: ["transport-settlement-access", actor], queryFn: async () => {
    const sb = requireSupabase();
    const [roles, profile] = await Promise.all([
      sb.from("finance_role_assignments").select("finance_role").eq("profile_id", actor).is("revoked_at", null),
      sb.from("profiles").select("role").eq("id", actor).single(),
    ]);
    if (roles.error) throw roles.error;
    if (profile.error) throw profile.error;
    return { canRecord: (roles.data ?? []).some((role) => role.finance_role === "finance_head") && actor !== run.created_by,
      canReverse: profile.data.role === "manager" };
  } });
  const ledger = useQuery({ queryKey: ["transport-settlement", run.id], queryFn: async () => {
    const sb = requireSupabase();
    const ids = allocations.map((allocation) => allocation.id);
    const [payments, vaults] = await Promise.all([
      sb.from("finance_transport_payments")
        .select("id,allocation_id,source_vault_id,amount_pesewas,paid_on,evidence_reference,proof_path,recorded_at,recorded_by")
        .in("allocation_id", ids).order("recorded_at"),
      sb.rpc("finance_list_vault_balances"),
    ]);
    if (payments.error) throw payments.error;
    if (vaults.error) throw vaults.error;
    const paymentRows = (payments.data ?? []) as Payment[];
    const reversals = paymentRows.length ? await sb.from("finance_transport_payment_reversals")
      .select("payment_id,reason,recorded_at").in("payment_id", paymentRows.map((payment) => payment.id)) : null;
    if (reversals?.error) throw reversals.error;
    return { payments: paymentRows, reversals: (reversals?.data ?? []) as Reversal[], vaults: (vaults.data ?? []) as Vault[] };
  }, enabled: allocations.length > 0 });
  const totals = useMemo(() => {
    const reversed = new Set(ledger.data?.reversals.map((item) => item.payment_id) ?? []);
    const paid = new Map<string, number>();
    for (const payment of ledger.data?.payments ?? []) {
      if (!reversed.has(payment.id)) paid.set(payment.allocation_id,
        (paid.get(payment.allocation_id) ?? 0) + Number(payment.amount_pesewas));
    }
    const scheduled = allocations.reduce((sum, allocation) => sum + Number(allocation.amount_pesewas), 0);
    const settled = [...paid.values()].reduce((sum, value) => sum + value, 0);
    return { paid, reversed, scheduled, settled };
  }, [allocations, ledger.data]);
  const record = useMutation({ mutationFn: async () => {
    if (!selected || !proof || !vaultId) throw new Error("Choose a week, funding vault and payment proof.");
    if (!access.data?.canRecord) throw new Error("An independent Head of Finance must record this payment.");
    const pesewas = parseAmount(amount);
    if (pesewas > Number(selected.amount_pesewas) - (totals.paid.get(selected.id) ?? 0))
      throw new Error("The amount exceeds this week's outstanding balance.");
    const mime = proof.type;
    if (!["application/pdf", "image/jpeg", "image/png"].includes(mime) || proof.size > 5 * 1024 * 1024)
      throw new Error("Upload a PDF, JPEG or PNG of at most 5 MB.");
    const extension = mime === "application/pdf" ? "pdf" : mime === "image/png" ? "png" : "jpg";
    const path = `${selected.id}/${crypto.randomUUID()}.${extension}`;
    const sb = requireSupabase();
    const upload = await sb.storage.from("finance-transport-proofs").upload(path, proof, { contentType: mime, upsert: false });
    if (upload.error) throw upload.error;
    const result = await sb.rpc("finance_record_transport_payment", {
      p_allocation_id: selected.id, p_vault_id: vaultId, p_amount_pesewas: pesewas,
      p_paid_on: paidOn, p_evidence_reference: reference.trim(), p_proof_path: path,
      p_idempotency_key: crypto.randomUUID(),
    });
    if (result.error) {
      await sb.storage.from("finance-transport-proofs").remove([path]);
      throw result.error;
    }
  }, onSuccess: async () => {
    setSelected(null); setProof(null); setAmount(""); setReference("");
    setNotice("The completed external payment was recorded against the vault and staff week.");
    await queryClient.invalidateQueries({ queryKey: ["transport-settlement", run.id] });
  } });
  const reverse = useMutation({ mutationFn: async () => {
    if (!reversing || !access.data?.canReverse) throw new Error("Management must choose a recorded payment.");
    const result = await requireSupabase().rpc("finance_reverse_transport_payment", {
      p_payment_id: reversing.id, p_evidence_reference: reversalReference.trim(),
      p_reason: reversalReason.trim(), p_idempotency_key: crypto.randomUUID(),
    });
    if (result.error) throw result.error;
  }, onSuccess: async () => {
    setReversing(null); setReversalReference(""); setReversalReason("");
    setNotice("A reversing vault entry was recorded; the original payment remains in the audit history.");
    await queryClient.invalidateQueries({ queryKey: ["transport-settlement", run.id] });
  } });
  async function downloadProof(payment: Payment) {
    const result = await requireSupabase().storage.from("finance-transport-proofs").download(payment.proof_path);
    if (result.error) { setNotice(`Could not open private proof: ${result.error.message}`); return; }
    const url = URL.createObjectURL(result.data);
    const link = document.createElement("a"); link.href = url;
    link.download = `Transport-proof-${payment.paid_on}.${payment.proof_path.split(".").pop()}`;
    link.click(); setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
  return <Card className="min-w-0">
    <CardHeader><CardTitle className="flex items-center gap-2"><Wallet className="size-5" /> Settlement and reconciliation</CardTitle>
      <CardDescription>Only a completed external transfer with private proof becomes a vault payment. A scheduled or approved week alone is not paid.</CardDescription></CardHeader>
    <CardContent className="space-y-4">
      {notice && <p role="status" className="text-sm">{notice}</p>}
      {(access.error || ledger.error) && <p role="alert" className="text-destructive text-sm">Could not load settlement access or balances. Reload before recording a payment.</p>}
      <div className="grid gap-3 sm:grid-cols-3 text-sm">
        <div className="rounded-lg border p-3"><span className="text-muted-foreground">Approved schedule</span><strong className="block text-lg">{money(totals.scheduled)}</strong></div>
        <div className="rounded-lg border p-3"><span className="text-muted-foreground">Recorded paid</span><strong className="block text-lg">{money(totals.settled)}</strong></div>
        <div className="rounded-lg border p-3"><span className="text-muted-foreground">Outstanding</span><strong className="block text-lg">{money(totals.scheduled - totals.settled)}</strong></div>
      </div>
      {ledger.isLoading && <p role="status">Checking vault and payment records…</p>}
      {ledger.data && ledger.data.vaults.filter((vault) => vault.active).length === 0 && <Alert><AlertTitle>No active funding vault</AlertTitle><AlertDescription>Set up and fund a bank or cash vault in Accounting before recording any transport payout.</AlertDescription></Alert>}
      {access.data && !access.data.canRecord && <p className="text-muted-foreground text-sm">Payment recording requires an assigned Head of Finance who did not create this schedule.</p>}
      <div className="max-w-full overflow-x-auto"><Table className="min-w-[700px]"><TableHeader><TableRow>
        <TableHead>Staff</TableHead><TableHead>Friday</TableHead><TableHead>Scheduled</TableHead><TableHead>Recorded paid</TableHead><TableHead>Outstanding</TableHead><TableHead>Action</TableHead>
      </TableRow></TableHeader><TableBody>{allocations.map((allocation) => {
        const paid = totals.paid.get(allocation.id) ?? 0; const due = Number(allocation.amount_pesewas) - paid;
        return <TableRow key={allocation.id}><TableCell>{names[allocation.profile_id] ?? "Staff"}</TableCell>
          <TableCell>{allocation.payout_date}</TableCell><TableCell>{money(Number(allocation.amount_pesewas))}</TableCell>
          <TableCell>{money(paid)}</TableCell><TableCell>{money(due)}</TableCell><TableCell>
            {due === 0 ? <Badge variant="outline">Settled</Badge> : access.data?.canRecord && ledger.data?.vaults.some((vault) => vault.active)
              ? <Button size="sm" variant="outline" onClick={() => { setSelected(allocation); setAmount((due / 100).toFixed(2)); record.reset(); }}>Record paid</Button>
              : <Badge variant="outline">Awaiting payment</Badge>}
          </TableCell></TableRow>;
      })}</TableBody></Table></div>
      {!!ledger.data?.payments.length && <div className="space-y-2"><h3 className="font-medium">Payment and reversal history</h3>
        {ledger.data.payments.map((payment) => <div key={payment.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm">
          <div><strong>{names[allocations.find((item) => item.id === payment.allocation_id)?.profile_id ?? ""] ?? "Staff"} · {money(Number(payment.amount_pesewas))}</strong>
            <p className="text-muted-foreground">{payment.paid_on} · {payment.evidence_reference} · {names[payment.recorded_by] ?? "Finance"} · {new Date(payment.recorded_at).toLocaleString("en-GB")}</p>
            {totals.reversed.has(payment.id) && <Badge variant="outline">Reversed</Badge>}</div>
          <div className="flex gap-2"><Button size="sm" variant="outline" onClick={() => downloadProof(payment)}><Download data-icon="inline-start" /> Proof</Button>
            {access.data?.canReverse && !totals.reversed.has(payment.id) && payment.recorded_by !== actor && <Button size="sm" variant="outline" onClick={() => { setReversing(payment); reverse.reset(); }}><RotateCcw data-icon="inline-start" /> Reverse</Button>}</div>
        </div>)}</div>}
    </CardContent>
    <Dialog open={selected !== null} onOpenChange={(open) => { if (!open) setSelected(null); }}><DialogContent>
      <DialogHeader><DialogTitle>Record completed transport payment</DialogTitle></DialogHeader>
      <p className="text-muted-foreground text-sm">This records a payment already made outside Palmstead. It reduces the selected vault balance and needs private proof.</p>
      <FieldGroup><Field><FieldLabel htmlFor="transport-pay-vault">Funding vault</FieldLabel>
        <select id="transport-pay-vault" className="h-9 w-full rounded-md border bg-background px-3 text-sm" value={vaultId} onChange={(event) => setVaultId(event.target.value)}>
          <option value="">Choose vault</option>{ledger.data?.vaults.filter((vault) => vault.active).map((vault) =>
            <option key={vault.id} value={vault.id}>{vault.name} · {vault.kind} · {Number(vault.balance).toLocaleString("en-GH", { style: "currency", currency: "GHS" })} recorded</option>)}</select></Field>
        <Field><FieldLabel htmlFor="transport-pay-amount">Amount already paid (GHS)</FieldLabel><Input id="transport-pay-amount" inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} /></Field>
        <Field><FieldLabel htmlFor="transport-pay-date">Payment date</FieldLabel><Input id="transport-pay-date" type="date" value={paidOn} onChange={(event) => setPaidOn(event.target.value)} /></Field>
        <Field><FieldLabel htmlFor="transport-pay-ref">Bank or cash reference</FieldLabel><Input id="transport-pay-ref" maxLength={200} value={reference} onChange={(event) => setReference(event.target.value)} /></Field>
        <Field><FieldLabel htmlFor="transport-pay-proof">Payment proof (PDF or image, 5 MB maximum)</FieldLabel><Input id="transport-pay-proof" type="file" accept="application/pdf,image/jpeg,image/png" onChange={(event) => setProof(event.target.files?.[0] ?? null)} /></Field></FieldGroup>
      {record.error && <p role="alert" className="text-destructive text-sm">{String(record.error)}</p>}
      <DialogFooter><Button variant="outline" onClick={() => setSelected(null)}>Cancel</Button>
        <Button disabled={record.isPending || !vaultId || !amount || !paidOn || reference.trim().length < 4 || !proof} onClick={() => record.mutate()}>{record.isPending ? "Recording…" : "Record completed payment"}</Button></DialogFooter>
    </DialogContent></Dialog>
    <Dialog open={reversing !== null} onOpenChange={(open) => { if (!open) setReversing(null); }}><DialogContent>
      <DialogHeader><DialogTitle>Reverse transport payment</DialogTitle></DialogHeader>
      <p className="text-muted-foreground text-sm">The original entry stays in history. A new opposite vault entry restores the balance.</p>
      <FieldGroup><Field><FieldLabel htmlFor="transport-reverse-ref">Reversal evidence reference</FieldLabel><Input id="transport-reverse-ref" value={reversalReference} maxLength={200} onChange={(event) => setReversalReference(event.target.value)} /></Field>
        <Field><FieldLabel htmlFor="transport-reverse-reason">Reason</FieldLabel><Input id="transport-reverse-reason" value={reversalReason} maxLength={500} onChange={(event) => setReversalReason(event.target.value)} /></Field></FieldGroup>
      {reverse.error && <p role="alert" className="text-destructive text-sm">{String(reverse.error)}</p>}
      <DialogFooter><Button variant="outline" onClick={() => setReversing(null)}>Cancel</Button>
        <Button disabled={reverse.isPending || reversalReference.trim().length < 4 || reversalReason.trim().length < 8} onClick={() => reverse.mutate()}>{reverse.isPending ? "Reversing…" : "Record reversal"}</Button></DialogFooter>
    </DialogContent></Dialog>
  </Card>;
}

