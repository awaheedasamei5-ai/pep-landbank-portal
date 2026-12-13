"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { requireSupabase } from "@/lib/supabase.client";
import { useAuthStore } from "@/stores/auth/auth-store";
import type { CashCountDetail } from "./cash-count-pdf";

type Vault = { id: string; code: string; name: string; custodian_name: string;
  book_balance: number; can_submit: boolean; can_review: boolean };
type Count = { id: string; vault_id: string; counted_at: string; counted_by: string;
  counted_total: number; book_balance: number; variance: number; status: string };
const faces = [
  { kind: "note", value: 20000 }, { kind: "note", value: 10000 },
  { kind: "note", value: 5000 }, { kind: "note", value: 2000 },
  { kind: "note", value: 1000 }, { kind: "note", value: 500 },
  { kind: "note", value: 200 }, { kind: "note", value: 100 },
  { kind: "coin", value: 200 }, { kind: "coin", value: 100 },
  { kind: "coin", value: 50 }, { kind: "coin", value: 20 },
  { kind: "coin", value: 10 }, { kind: "coin", value: 5 },
  { kind: "coin", value: 1 },
] as const;
const money = (n: number) => new Intl.NumberFormat("en-GH", { style: "currency", currency: "GHS" }).format(n);
const when = (s: string) => new Date(s).toLocaleString("en-GB", { timeZone: "Africa/Accra", dateStyle: "medium", timeStyle: "short" });
const css = "h-9 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm text-foreground";

export function CashCountsPanel() {
  const profile = useAuthStore((s) => s.profile);
  const qc = useQueryClient();
  const [vaultId, setVaultId] = useState("");
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");
  const [filterVault, setFilterVault] = useState("");
  const [filterStatus, setFilterStatus] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(0);
  const [selectedId, setSelectedId] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);
  const access = useQuery({
    queryKey: ["cash-count-access", profile?.key], enabled: Boolean(profile),
    queryFn: async () => {
      const sb = requireSupabase();
      const user = await sb.auth.getUser();
      if (user.error || !user.data.user) throw new Error("Please sign in again.");
      const result = await sb.rpc("finance_cash_count_vaults");
      if (result.error) throw result.error;
      return { actor: user.data.user.id, vaults: (result.data ?? []) as Vault[] };
    },
  });
  const register = useQuery({
    queryKey: ["cash-count-register", filterVault, filterStatus, from, to, page],
    enabled: Boolean(access.data),
    queryFn: async () => {
      let query = requireSupabase().from("finance_cash_counts")
        .select("id,vault_id,counted_at,counted_by,counted_total,book_balance,variance,status", { count: "exact" })
        .order("counted_at", { ascending: false }).range(page * 20, page * 20 + 19);
      if (filterVault) query = query.eq("vault_id", filterVault);
      if (filterStatus) query = query.eq("status", filterStatus);
      if (from) query = query.gte("counted_at", `${from}T00:00:00+00:00`);
      if (to) query = query.lt("counted_at", new Date(Date.parse(`${to}T00:00:00Z`) + 86400000).toISOString());
      const result = await query;
      if (result.error) throw result.error;
      return { rows: (result.data ?? []) as Count[], total: result.count ?? 0 };
    },
  });
  const detail = useQuery({
    queryKey: ["cash-count-detail", selectedId], enabled: Boolean(selectedId),
    queryFn: async () => {
      const result = await requireSupabase().rpc("finance_cash_count_detail", { p_count_id: selectedId });
      if (result.error) throw result.error;
      return result.data as CashCountDetail;
    },
  });
  const selectedVault = access.data?.vaults.find((v) => v.id === vaultId);
  const selectedRow = register.data?.rows.find((r) => r.id === selectedId);
  const countedPesewas = faces.reduce((sum, face) => sum + face.value * Number(quantities[`${face.kind}:${face.value}`] || 0), 0);
  const validQuantities = faces.every((face) => {
    const value = quantities[`${face.kind}:${face.value}`] ?? "";
    return value === "" || (/^\d{1,7}$/.test(value) && Number(value) <= 1000000);
  });
  const variance = countedPesewas / 100 - Number(selectedVault?.book_balance ?? 0);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["cash-count-access"] });
    void qc.invalidateQueries({ queryKey: ["cash-count-register"] });
    void qc.invalidateQueries({ queryKey: ["cash-count-detail"] });
  };
  const submit = useMutation({
    mutationFn: async () => {
      if (!selectedVault?.can_submit) throw new Error("Choose a cash vault you can count.");
      if (!validQuantities) throw new Error("Use whole quantities between 0 and 1,000,000.");
      const denominations = faces.map((face) => ({
        kind: face.kind, denomination_pesewas: face.value,
        quantity: Number(quantities[`${face.kind}:${face.value}`] || 0),
      })).filter((line) => line.quantity > 0);
      const result = await requireSupabase().rpc("finance_submit_cash_count", {
        p_vault_id: vaultId, p_denominations: denominations, p_note: note.trim(),
      });
      if (result.error) throw result.error;
      return result.data as string;
    },
    onSuccess: (id) => {
      setError(""); setQuantities({}); setNote(""); setSelectedId(id);
      setPage(0); setFilterVault(""); setFilterStatus(""); setFrom(""); setTo("");
      refresh();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Could not submit count."),
  });
  const decide = useMutation({
    mutationFn: async (action: "signed" | "voided") => {
      const result = await requireSupabase().rpc("finance_decide_cash_count", {
        p_count_id: selectedId, p_action: action, p_reason: reason.trim(),
      });
      if (result.error) throw result.error;
    },
    onSuccess: () => { setError(""); setReason(""); refresh(); },
    onError: (e) => setError(e instanceof Error ? e.message : "Could not review count."),
  });
  async function download() {
    if (!detail.data) return;
    setExporting(true); setError("");
    try {
      const { buildCashCountPdf } = await import("./cash-count-pdf");
      buildCashCountPdf(detail.data).save(`Cash count - ${detail.data.vault_code} - ${detail.data.counted_at.slice(0, 10)}.pdf`);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not create PDF."); }
    finally { setExporting(false); }
  }
  if (access.isLoading) return <p className="text-sm text-muted-foreground">Loading cash vaults…</p>;
  if (access.error) return <p role="alert" className="text-sm text-destructive">{access.error.message}</p>;
  const vaults = access.data?.vaults ?? [];
  return <div className="space-y-4 min-w-0">
    <Card>
      <CardHeader><CardTitle>Physical cash counts</CardTitle>
        <CardDescription>Count notes and coins in a cash vault. This records evidence; it does not change the book balance.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {vaults.length === 0 ? <p className="text-sm text-muted-foreground">No cash vault is assigned or available. Management can create one under Bank & cash vaults.</p> : <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {vaults.map((v) => <button key={v.id} type="button" onClick={() => setVaultId(v.id)}
              className={`rounded-lg border p-3 text-left transition-colors hover:bg-muted/50 ${vaultId === v.id ? "border-primary bg-muted/40" : "border-border"}`}>
              <strong className="block truncate text-sm">{v.name}</strong>
              <span className="block text-xs text-muted-foreground">{v.code} · {v.custodian_name}</span>
              <span className="block pt-1 text-sm tabular-nums">Book {money(Number(v.book_balance))}</span>
            </button>)}
          </div>
          {selectedVault?.can_submit && <section className="space-y-4 rounded-lg border p-3 sm:p-4" aria-label="New cash count">
            <div><h3 className="font-medium">Count {selectedVault.name}</h3>
              <p className="text-xs text-muted-foreground">Enter quantities physically present. Leave a denomination empty if none.</p></div>
            {(["note", "coin"] as const).map((kind) => <div key={kind}>
              <h4 className="mb-2 text-sm font-medium">{kind === "note" ? "Banknotes" : "Coins"}</h4>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {faces.filter((face) => face.kind === kind).map((face) => {
                  const key = `${face.kind}:${face.value}`;
                  return <div key={key} className="grid grid-cols-[minmax(0,1fr)_5.5rem] items-center gap-2 rounded-md border p-2">
                    <Label htmlFor={key} className="min-w-0 text-xs">{kind === "note" ? "Note" : "Coin"} {money(face.value / 100)}
                      <span className="block font-normal text-muted-foreground tabular-nums">{money(face.value * Number(quantities[key] || 0) / 100)}</span>
                    </Label>
                    <Input id={key} aria-label={`Quantity of ${kind} ${money(face.value / 100)}`} type="number" min="0" max="1000000" step="1"
                      inputMode="numeric" value={quantities[key] ?? ""} onChange={(e) => setQuantities((old) => ({ ...old, [key]: e.target.value }))} />
                  </div>;
                })}
              </div>
            </div>)}
            <div className="grid gap-2 rounded-md bg-muted/50 p-3 text-sm sm:grid-cols-3">
              <div>Counted <strong className="block tabular-nums">{money(countedPesewas / 100)}</strong></div>
              <div>Book now <strong className="block tabular-nums">{money(Number(selectedVault.book_balance))}</strong></div>
              <div>Preview difference <strong className="block tabular-nums">{money(variance)}</strong></div>
            </div>
            <div className="space-y-1"><Label htmlFor="cash-count-note">Count note {variance !== 0 && "(required for a difference)"}</Label>
              <Textarea id="cash-count-note" value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)}
                placeholder="Explain any difference, where cash was counted, and supporting context." /></div>
            <Button disabled={submit.isPending || !validQuantities || (variance !== 0 && note.trim().length < 15)} onClick={() => submit.mutate()}>
              {submit.isPending ? "Submitting…" : "Submit physical count"}
            </Button>
            <p className="text-xs text-muted-foreground">The server recalculates the count against a locked book balance. A different reviewer must sign it.</p>
          </section>}
        </>}
      </CardContent>
    </Card>
    <Card>
      <CardHeader><CardTitle>Count register</CardTitle><CardDescription>Submitted, signed and voided counts remain in the audit trail.</CardDescription></CardHeader>
      <CardContent className="space-y-3">
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <div><Label htmlFor="cash-filter-vault">Vault</Label><select id="cash-filter-vault" className={css} value={filterVault} onChange={(e) => { setFilterVault(e.target.value); setPage(0); }}>
            <option value="">All visible vaults</option>{vaults.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select></div>
          <div><Label htmlFor="cash-filter-status">Status</Label><select id="cash-filter-status" className={css} value={filterStatus} onChange={(e) => { setFilterStatus(e.target.value); setPage(0); }}>
            <option value="">All statuses</option><option value="submitted">Awaiting review</option><option value="signed">Signed</option><option value="voided">Voided</option>
          </select></div>
          <div><Label htmlFor="cash-filter-from">From (UTC)</Label><Input id="cash-filter-from" type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(0); }} /></div>
          <div><Label htmlFor="cash-filter-to">To (UTC)</Label><Input id="cash-filter-to" type="date" value={to} onChange={(e) => { setTo(e.target.value); setPage(0); }} /></div>
        </div>
        {register.error && <p role="alert" className="text-sm text-destructive">{register.error.message}</p>}
        {register.isLoading ? <p className="text-sm text-muted-foreground">Loading counts…</p> :
          register.data?.rows.length ? <div className="space-y-2">{register.data.rows.map((row) => {
            const vault = vaults.find((v) => v.id === row.vault_id);
            return <button type="button" key={row.id} onClick={() => setSelectedId(row.id)}
              className={`flex w-full min-w-0 flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-left hover:bg-muted/50 ${row.id === selectedId ? "border-primary" : ""}`}>
              <span className="min-w-0"><strong className="block truncate text-sm">{vault?.name ?? "Cash vault"}</strong>
                <span className="text-xs text-muted-foreground">{when(row.counted_at)}</span></span>
              <span className="flex flex-wrap items-center gap-2"><span className="text-sm tabular-nums">{money(Number(row.counted_total))} · Δ {money(Number(row.variance))}</span>
                <Badge variant="outline">{row.status}</Badge></span>
            </button>;
          })}</div> : <p className="text-sm text-muted-foreground">No cash counts match these filters.</p>}
        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>{register.data?.total ?? 0} count{register.data?.total === 1 ? "" : "s"}</span>
          <div className="flex gap-2"><Button size="sm" variant="outline" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</Button>
            <Button size="sm" variant="outline" disabled={(page + 1) * 20 >= (register.data?.total ?? 0)} onClick={() => setPage(page + 1)}>Next</Button></div>
        </div>
      </CardContent>
    </Card>
    {selectedId && <Card><CardHeader><div className="flex flex-wrap items-start justify-between gap-2">
      <div><CardTitle>Count detail</CardTitle><CardDescription>Physical evidence and independent decision.</CardDescription></div>
      <Button variant="outline" onClick={() => setSelectedId("")}>Back to register</Button>
    </div></CardHeader><CardContent className="space-y-4">
      {detail.isLoading && <p className="text-sm text-muted-foreground">Loading count…</p>}
      {detail.error && <p role="alert" className="text-sm text-destructive">{detail.error.message}</p>}
      {detail.data && <><div className="flex flex-wrap items-center justify-between gap-2">
        <div><strong>{detail.data.vault_name}</strong><p className="text-sm text-muted-foreground">{when(detail.data.counted_at)} · Counted by {detail.data.counter} · Custodian {detail.data.custodian}</p></div>
        <Badge variant="outline">{detail.data.status}</Badge>
      </div>
      <div className="grid gap-2 sm:grid-cols-3">{[
        ["Physical count", detail.data.counted_total], ["Captured book", detail.data.book_balance], ["Difference", detail.data.variance],
      ].map(([label, amount]) => <div key={label} className="rounded-md bg-muted/50 p-3 text-sm">{label}<strong className="block tabular-nums">{money(Number(amount))}</strong></div>)}</div>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{detail.data.denominations.map((line, i) => <div key={i} className="flex justify-between gap-2 rounded-md border p-2 text-sm">
        <span>{line.kind === "note" ? "Note" : "Coin"} {money(line.denomination_pesewas / 100)} × {line.quantity}</span>
        <strong className="tabular-nums">{money(line.denomination_pesewas * line.quantity / 100)}</strong>
      </div>)}</div>
      {detail.data.denominations.length === 0 && <p className="text-sm text-muted-foreground">Zero notes and coins counted.</p>}
      <div className="rounded-md border p-3 text-sm"><strong>Counter note</strong><p className="whitespace-pre-wrap">{detail.data.note || "None recorded."}</p></div>
      {detail.data.reviewed_at && <div className="rounded-md border p-3 text-sm"><strong>Review</strong>
        <p>{detail.data.reviewer} · {when(detail.data.reviewed_at)}</p><p className="whitespace-pre-wrap">{detail.data.review_reason || "No note."}</p></div>}
      <div><h4 className="mb-2 text-sm font-medium">Audit trail</h4><div className="space-y-1">
        {detail.data.events.map((event, i) => <p key={i} className="text-xs text-muted-foreground">{when(event.at)} · {event.actor} · {event.action}{event.reason ? ` — ${event.reason}` : ""}</p>)}
      </div></div>
      <Button variant="outline" disabled={exporting} onClick={() => void download()}>{exporting ? "Creating PDF…" : "Download count sheet PDF"}</Button>
      {detail.data.status === "submitted" && selectedRow && access.data?.vaults.find((v) => v.id === detail.data.vault_id)?.can_review
        && selectedRow.counted_by !== access.data.actor && <div className="space-y-2 rounded-md border p-3">
        <Label htmlFor="cash-review-reason">Independent review note</Label>
        <Textarea id="cash-review-reason" value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)}
          placeholder="Explain a variance or why this count is being voided." />
        <div className="flex flex-wrap gap-2">
          <Button disabled={decide.isPending || (Number(detail.data.variance) !== 0 && reason.trim().length < 15)}
            onClick={() => decide.mutate("signed")}>Sign count</Button>
          <Button variant="outline" disabled={decide.isPending || reason.trim().length < 15}
            onClick={() => decide.mutate("voided")}>Void and recount</Button>
        </div><p className="text-xs text-muted-foreground">Signing confirms this snapshot; it does not change the cash balance.</p>
      </div>}</>}
    </CardContent></Card>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </div>;
}

