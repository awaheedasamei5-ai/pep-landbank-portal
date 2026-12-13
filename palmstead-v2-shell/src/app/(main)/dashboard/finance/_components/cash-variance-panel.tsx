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
import type { CashVarianceDetail } from "./cash-variance-pdf";

type Vault = { id: string; name: string; code: string; can_review: boolean };
type CaseRow = { id: string; count_id: string; vault_id: string; status: "open" | "closed";
  opened_at: string; closed_at: string | null };
type CountRow = { id: string; vault_id: string; counted_at: string; counted_by: string;
  variance: number; counted_total: number; book_balance: number; status: string };
const money = (value: number) => new Intl.NumberFormat("en-GH", { style: "currency", currency: "GHS" }).format(value);
const when = (s: string) => new Date(s).toLocaleString("en-GB", {
  timeZone: "Africa/Accra", dateStyle: "medium", timeStyle: "short",
});
const selectClass = "h-9 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm text-foreground";

export function CashVariancePanel() {
  const profile = useAuthStore((s) => s.profile);
  const qc = useQueryClient();
  const [status, setStatus] = useState("open");
  const [vaultId, setVaultId] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(0);
  const [selectedId, setSelectedId] = useState("");
  const [note, setNote] = useState("");
  const [resolutionId, setResolutionId] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);
  const access = useQuery({
    queryKey: ["cash-variance-access", profile?.key], enabled: Boolean(profile),
    queryFn: async () => {
      const sb = requireSupabase();
      const user = await sb.auth.getUser();
      if (user.error || !user.data.user) throw new Error("Please sign in again.");
      const vaults = await sb.rpc("finance_cash_count_vaults");
      if (vaults.error) throw vaults.error;
      return { actor: user.data.user.id, vaults: (vaults.data ?? []) as Vault[] };
    },
  });
  const register = useQuery({
    queryKey: ["cash-variance-register", status, vaultId, from, to, page],
    enabled: Boolean(access.data),
    queryFn: async () => {
      const sb = requireSupabase();
      let query = sb.from("finance_cash_variance_cases")
        .select("id,count_id,vault_id,status,opened_at,closed_at", { count: "exact" })
        .order("opened_at", { ascending: false }).range(page * 20, page * 20 + 19);
      if (status) query = query.eq("status", status);
      if (vaultId) query = query.eq("vault_id", vaultId);
      if (from) query = query.gte("opened_at", `${from}T00:00:00+00:00`);
      if (to) query = query.lt("opened_at", new Date(Date.parse(`${to}T00:00:00Z`) + 86400000).toISOString());
      const cases = await query;
      if (cases.error) throw cases.error;
      const rows = (cases.data ?? []) as CaseRow[];
      const counts = rows.length
        ? await sb.from("finance_cash_counts").select("id,vault_id,counted_at,counted_by,variance,counted_total,book_balance,status")
          .in("id", rows.map((c) => c.count_id))
        : null;
      if (counts?.error) throw counts.error;
      const countById = new Map(((counts?.data ?? []) as CountRow[]).map((count) => [count.id, count]));
      return { rows: rows.map((item) => ({ ...item, count: countById.get(item.count_id) }))
        .filter((item) => item.count),
        total: cases.count ?? 0 };
    },
  });
  const detail = useQuery({
    queryKey: ["cash-variance-detail", selectedId], enabled: Boolean(selectedId),
    queryFn: async () => {
      const result = await requireSupabase().rpc("finance_cash_variance_detail", { p_case_id: selectedId });
      if (result.error) throw result.error;
      return result.data as CashVarianceDetail;
    },
  });
  const followups = useQuery({
    queryKey: ["cash-variance-followups", detail.data?.original.vault_id, detail.data?.original.counted_at],
    enabled: Boolean(detail.data && detail.data.status === "open" && access.data?.vaults.some((v) => v.id === detail.data?.original.vault_id && v.can_review)),
    queryFn: async () => {
      const original = detail.data!.original;
      const result = await requireSupabase().from("finance_cash_counts")
        .select("id,vault_id,counted_at,counted_by,variance,counted_total,book_balance,status")
        .eq("vault_id", original.vault_id).eq("status", "signed").eq("variance", 0)
        .gt("counted_at", original.counted_at).order("counted_at", { ascending: false }).limit(50);
      if (result.error) throw result.error;
      return (result.data ?? []) as CountRow[];
    },
  });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["cash-variance-register"] });
    void qc.invalidateQueries({ queryKey: ["cash-variance-detail"] });
    void qc.invalidateQueries({ queryKey: ["cash-variance-followups"] });
  };
  const addNote = useMutation({
    mutationFn: async () => {
      const result = await requireSupabase().rpc("finance_cash_variance_add_note", {
        p_case_id: selectedId, p_note: note.trim(),
      });
      if (result.error) throw result.error;
    },
    onSuccess: () => { setNote(""); setError(""); refresh(); },
    onError: (e) => setError(e instanceof Error ? e.message : "Could not add note."),
  });
  const close = useMutation({
    mutationFn: async () => {
      const result = await requireSupabase().rpc("finance_cash_variance_close", {
        p_case_id: selectedId, p_resolution_count_id: resolutionId, p_reason: reason.trim(),
      });
      if (result.error) throw result.error;
    },
    onSuccess: () => { setReason(""); setResolutionId(""); setError(""); refresh(); },
    onError: (e) => setError(e instanceof Error ? e.message : "Could not close investigation."),
  });
  async function download() {
    if (!detail.data) return;
    setExporting(true); setError("");
    try {
      const { buildCashVariancePdf } = await import("./cash-variance-pdf");
      buildCashVariancePdf(detail.data).save(`Cash difference - ${detail.data.original.vault_code} - ${detail.data.opened_at.slice(0, 10)}.pdf`);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not create report."); }
    finally { setExporting(false); }
  }
  if (access.isLoading) return <p className="text-sm text-muted-foreground">Loading investigations…</p>;
  if (access.error) return <p role="alert" className="text-sm text-destructive">{access.error.message}</p>;
  const vaults = access.data?.vaults ?? [];
  if (selectedId) {
    const report = detail.data;
    const canClose = Boolean(report && report.status === "open"
      && vaults.some((vault) => vault.id === report.original.vault_id && vault.can_review)
      && report.original_counter_id !== access.data?.actor);
    const eligibleFollowups = (followups.data ?? []).filter((item) => item.counted_by !== access.data?.actor);
    return <div className="space-y-4 min-w-0">
      <Button variant="outline" onClick={() => { setSelectedId(""); setError(""); setNote(""); setReason(""); setResolutionId(""); }}>
        Back to cash differences
      </Button>
      {detail.isLoading && <p className="text-sm text-muted-foreground">Loading investigation…</p>}
      {detail.error && <p role="alert" className="text-sm text-destructive">{detail.error.message}</p>}
      {report && <><Card><CardHeader><div className="flex flex-wrap items-start justify-between gap-2">
        <div><CardTitle>{report.original.vault_name}</CardTitle>
          <CardDescription>Difference signed {when(report.original.counted_at)} · Counted by {report.original.counter}</CardDescription></div>
        <Badge variant="outline">{report.status === "open" ? "Open investigation" : "Closed"}</Badge>
      </div></CardHeader><CardContent className="space-y-4">
        <div className="grid gap-2 sm:grid-cols-3">{[
          ["Physical count", report.original.counted_total], ["Captured book", report.original.book_balance],
          ["Difference", report.original.variance],
        ].map(([label, value]) => <div key={label} className="rounded-md bg-muted/50 p-3 text-sm">
          {label}<strong className="block tabular-nums">{money(Number(value))}</strong></div>)}</div>
        <div className="grid gap-3 text-sm sm:grid-cols-2">
          <div className="rounded-md border p-3"><strong>Counter explanation</strong><p className="whitespace-pre-wrap">{report.original.note}</p></div>
          <div className="rounded-md border p-3"><strong>Independent review</strong><p>{report.original.reviewer} · {report.original.reviewed_at ? when(report.original.reviewed_at) : "Pending"}</p>
            <p className="whitespace-pre-wrap">{report.original.review_reason}</p></div>
        </div>
        <Button variant="outline" disabled={exporting} onClick={() => void download()}>
          {exporting ? "Creating report…" : "Download investigation PDF"}</Button>
        <p className="text-xs text-muted-foreground">This case records evidence. It does not post an adjustment to the cash book.</p>
      </CardContent></Card>
      <Card><CardHeader><CardTitle>Investigation history</CardTitle><CardDescription>Dated notes remain available after the case closes.</CardDescription></CardHeader>
        <CardContent className="space-y-3">
          <ol className="space-y-2">{report.events.map((event, index) => <li key={index} className="rounded-md border p-3 text-sm">
            <div className="flex flex-wrap justify-between gap-1"><strong className="capitalize">{event.action} · {event.actor}</strong>
              <span className="text-xs text-muted-foreground">{when(event.at)}</span></div>
            <p className="mt-1 whitespace-pre-wrap">{event.note}</p>
          </li>)}</ol>
          {report.status === "open" && <div className="space-y-2">
            <Label htmlFor="variance-note">Add investigation note</Label>
            <Textarea id="variance-note" value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)}
              placeholder="Record the recount, supporting document reference, or next action." />
            <Button disabled={addNote.isPending || note.trim().length < 10} onClick={() => addNote.mutate()}>
              {addNote.isPending ? "Saving…" : "Add dated note"}</Button>
          </div>}
        </CardContent></Card>
      {report.followup && <Card><CardHeader><CardTitle>Linked balancing count</CardTitle></CardHeader><CardContent className="text-sm">
        <p>{when(report.followup.counted_at)} · {report.followup.counter} · Signed by {report.followup.reviewer}</p>
        <p>Physical {money(Number(report.followup.counted_total))} · Book {money(Number(report.followup.book_balance))}</p>
        <p className="mt-2 whitespace-pre-wrap">{report.resolution_reason}</p>
      </CardContent></Card>}
      {canClose && <Card><CardHeader><CardTitle>Close with a balanced recount</CardTitle>
        <CardDescription>Choose a later signed count for this vault with no difference. The original discrepancy stays in the record.</CardDescription>
      </CardHeader><CardContent className="space-y-3">
        <div className="space-y-1"><Label htmlFor="variance-followup">Later balanced count</Label>
          <select id="variance-followup" className={selectClass} value={resolutionId} onChange={(e) => setResolutionId(e.target.value)}>
            <option value="">Choose a signed count</option>{eligibleFollowups.map((item) => <option key={item.id} value={item.id}>
              {when(item.counted_at)} · {money(Number(item.counted_total))} · {item.id.slice(0, 8)}
            </option>)}
          </select>
          {eligibleFollowups.length === 0 && <p className="text-xs text-muted-foreground">No eligible count yet. Record and sign a new balanced count under Cash counts.</p>}
        </div>
        <div className="space-y-1"><Label htmlFor="variance-reason">Resolution explanation</Label>
          <Textarea id="variance-reason" value={reason} maxLength={2000} onChange={(e) => setReason(e.target.value)}
            placeholder="Explain how the difference was investigated and why the later count balances." /></div>
        <Button disabled={close.isPending || !resolutionId || reason.trim().length < 15} onClick={() => close.mutate()}>
          {close.isPending ? "Closing…" : "Close investigation"}</Button>
      </CardContent></Card>}</>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </div>;
  }
  return <div className="space-y-4 min-w-0">
    <Card><CardHeader><CardTitle>Cash differences</CardTitle>
      <CardDescription>Signed counts with a physical versus book difference open a case automatically. Investigate each one and link a later balanced count to close it.</CardDescription>
    </CardHeader><CardContent className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <div><Label htmlFor="variance-status">Status</Label><select id="variance-status" className={selectClass}
          value={status} onChange={(e) => { setStatus(e.target.value); setPage(0); }}>
          <option value="">All cases</option><option value="open">Open</option><option value="closed">Closed</option>
        </select></div>
        <div><Label htmlFor="variance-vault">Vault</Label><select id="variance-vault" className={selectClass}
          value={vaultId} onChange={(e) => { setVaultId(e.target.value); setPage(0); }}>
          <option value="">All visible vaults</option>{vaults.map((vault) => <option key={vault.id} value={vault.id}>{vault.name}</option>)}
        </select></div>
        <div><Label htmlFor="variance-from">Opened from (UTC)</Label><Input id="variance-from" type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(0); }} /></div>
        <div><Label htmlFor="variance-to">Opened to (UTC)</Label><Input id="variance-to" type="date" value={to} onChange={(e) => { setTo(e.target.value); setPage(0); }} /></div>
      </div>
      {register.error && <p role="alert" className="text-sm text-destructive">{register.error.message}</p>}
      {register.isLoading ? <p className="text-sm text-muted-foreground">Loading cash differences…</p> :
        register.data?.rows.length ? <div className="space-y-2">{register.data.rows.map((item) => {
          const count = item.count!; const vault = vaults.find((v) => v.id === count.vault_id);
          return <button key={item.id} type="button" onClick={() => setSelectedId(item.id)}
            className="flex w-full flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-left hover:bg-muted/50">
            <span><strong className="block text-sm">{vault?.name ?? "Cash vault"}</strong>
              <span className="text-xs text-muted-foreground">Opened {when(item.opened_at)}</span></span>
            <span className="flex items-center gap-2"><strong className="text-sm tabular-nums">{money(Number(count.variance))}</strong>
              <Badge variant="outline">{item.status}</Badge></span>
          </button>;
        })}</div> : <p className="text-sm text-muted-foreground">No cash differences match these filters.</p>}
      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>{register.data?.total ?? 0} case{register.data?.total === 1 ? "" : "s"}</span>
        <div className="flex gap-2"><Button size="sm" variant="outline" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</Button>
          <Button size="sm" variant="outline" disabled={(page + 1) * 20 >= (register.data?.total ?? 0)} onClick={() => setPage(page + 1)}>Next</Button></div>
      </div>
    </CardContent></Card>
    <p className="text-sm text-muted-foreground">To start a new physical count, open the <a className="underline" href="/dashboard/finance?tab=cash-counts">Cash counts</a> section.</p>
  </div>;
}

