"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { requireSupabase } from "@/lib/supabase.client";
import { useAuthStore } from "@/stores/auth/auth-store";
import { parseBankStatement, type BankStatementImportLine } from "@/lib/finance/bank-statement-csv";
import type { BankStatementReport } from "./bank-reconciliation-pdf";

type Vault = { id: string; name: string; code: string; kind: string; active: boolean };
type Statement = {
  id: string; vault_id: string; period_start: string; period_end: string;
  opening_balance: number; closing_balance: number; source_name: string; source_sha256: string;
  source_object_path: string | null; imported_at: string;
  imported_by: string;
};
type BankLine = {
  id: string; statement_id: string; row_number: number; transaction_date: string;
  description: string; reference: string; amount: number; matched_vault_line_id: string | null;
};
type StatementStatus = { statement_id: string; total_rows: number; unresolved_rows: number };
type MatchCandidate = { id: string; posted_at: string; evidence_reference: string };
type BatchCandidate = MatchCandidate & { amount: number };
function cents(value: string | number) { return Math.round(Number(value) * 100); }
function money(value: number) {
  return new Intl.NumberFormat("en-GH", { style: "currency", currency: "GHS" }).format(value);
}

export function BankReconciliationPanel() {
  const profile = useAuthStore((state) => state.profile);
  const qc = useQueryClient();
  const [vaultId, setVaultId] = useState("");
  const [filterVaultId, setFilterVaultId] = useState("");
  const [registerPage, setRegisterPage] = useState(0);
  const [statementId, setStatementId] = useState("");
  const [start, setStart] = useState(""); const [end, setEnd] = useState("");
  const [opening, setOpening] = useState(""); const [closing, setClosing] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<BankStatementImportLine[]>([]);
  const [error, setError] = useState("");
  const [candidate, setCandidate] = useState<Record<string, string>>({});
  const [activeLineId, setActiveLineId] = useState("");
  const [batchLineId, setBatchLineId] = useState("");
  const [batchSelected, setBatchSelected] = useState<string[]>([]);
  const [reviewLineId, setReviewLineId] = useState("");
  const [correctionReason, setCorrectionReason] = useState("");
  const [closeReason, setCloseReason] = useState("");
  const [exportingReport, setExportingReport] = useState(false);
  const [downloadingSource, setDownloadingSource] = useState(false);
  const access = useQuery({
    queryKey: ["finance-reconcile-access", profile?.key], enabled: Boolean(profile),
    queryFn: async () => {
      const sb = requireSupabase(); const user = await sb.auth.getUser();
      if (user.error || !user.data.user) throw new Error("Please sign in again.");
      const [allowed, roles] = await Promise.all([
        sb.rpc("finance_can_view_treasury"),
        sb.from("finance_role_assignments").select("finance_role").eq("profile_id", user.data.user.id).is("revoked_at", null),
      ]);
      if (allowed.error || roles.error) throw allowed.error ?? roles.error;
      return { actor: user.data.user.id, allowed: Boolean(allowed.data), canMatch: profile?.role === "manager"
        || (roles.data ?? []).some((role) => ["finance_head", "finance_operator"].includes(role.finance_role)),
        canCorrect: profile?.role === "manager"
          || (roles.data ?? []).some((role) => role.finance_role === "finance_head") };
    },
  });
  const register = useQuery({
    queryKey: ["finance-bank-register", filterVaultId, registerPage], enabled: access.data?.allowed === true,
    queryFn: async () => {
      const sb = requireSupabase();
      const first = registerPage * 20;
      let statementQuery = sb.from("finance_bank_statements")
        .select("id,vault_id,period_start,period_end,opening_balance,closing_balance,source_name,source_sha256,source_object_path,imported_at,imported_by", { count: "exact" })
        .order("imported_at", { ascending: false }).range(first, first + 19);
      if (filterVaultId) statementQuery = statementQuery.eq("vault_id", filterVaultId);
      const [vaults, statements] = await Promise.all([
        sb.from("finance_vaults").select("id,name,code,kind,active").eq("kind", "bank").eq("active", true).order("name"),
        statementQuery,
      ]);
      for (const result of [vaults, statements]) if (result.error) throw result.error;
      const pageIds = (statements.data ?? []).map((item) => item.id);
      const status = pageIds.length
        ? await sb.rpc("finance_bank_statement_status_for", { p_ids: pageIds })
        : null;
      if (status?.error) throw status.error;
      return { vaults: (vaults.data ?? []) as Vault[], statements: (statements.data ?? []) as Statement[],
        count: statements.count ?? 0, status: (status?.data ?? []) as StatementStatus[] };
    },
  });
  const selected = register.data?.statements.find((item) => item.id === statementId);
  const report = useQuery({
    queryKey: ["finance-bank-report", statementId],
    enabled: access.data?.allowed === true && Boolean(selected),
    queryFn: async () => {
      const result = await requireSupabase().rpc("finance_bank_statement_report", { p_statement_id: statementId });
      if (result.error) throw result.error;
      return result.data as BankStatementReport;
    },
  });
  const statementLines = useQuery({
    queryKey: ["finance-bank-lines", statementId], enabled: access.data?.allowed === true && Boolean(selected),
    queryFn: async () => {
      const result = await requireSupabase().from("finance_bank_statement_lines")
        .select("id,statement_id,row_number,transaction_date,description,reference,amount,matched_vault_line_id")
        .eq("statement_id", statementId).order("row_number").limit(500);
      if (result.error) throw result.error;
      return (result.data ?? []) as BankLine[];
    },
  });
  const candidates = useQuery({
    queryKey: ["finance-bank-candidates", activeLineId],
    enabled: access.data?.allowed === true && Boolean(activeLineId),
    queryFn: async () => {
      const result = await requireSupabase().rpc("finance_bank_match_candidates", { p_statement_line_id: activeLineId });
      if (result.error) throw result.error;
      return (result.data ?? []) as MatchCandidate[];
    },
  });
  const batchCandidates = useQuery({
    queryKey: ["finance-bank-batch-candidates", batchLineId],
    enabled: access.data?.allowed === true && Boolean(batchLineId),
    queryFn: async () => {
      const result = await requireSupabase().rpc("finance_bank_batch_candidates", {
        p_statement_line_id: batchLineId,
      });
      if (result.error) throw result.error;
      return (result.data ?? []) as BatchCandidate[];
    },
  });
  const lines = statementLines.data ?? [];
  const reviewLine = lines.find((line) => line.id === reviewLineId);
  const reviewReportLine = report.data?.lines.find((line) => line.id === reviewLineId);
  const reviewEvents = report.data?.match_events.filter((event) => event.row_number === reviewLine?.row_number) ?? [];
  const unresolved = register.data?.status.find((item) => item.statement_id === statementId)?.unresolved_rows ?? 0;
  const isClosed = report.data?.closed === true;
  const metrics = report.data?.metrics;
  const selfReview = selected?.imported_by === access.data?.actor;
  const readyToClose = Boolean(metrics && metrics.source_exists && metrics.arithmetic_valid
    && metrics.row_count > 0 && metrics.unresolved_count === 0 && metrics.invalid_match_count === 0
    && Number(metrics.difference) === 0);
  const pastPeriod = Boolean(selected && selected.period_end < new Date().toISOString().slice(0, 10));
  const blockers = metrics ? [
    !pastPeriod && "The bank period has not ended.",
    !metrics.source_exists && "The archived bank CSV is missing.",
    !metrics.arithmetic_valid && "Bank opening plus movements does not equal closing.",
    metrics.row_count === 0 && "The statement has no bank rows.",
    metrics.unresolved_count > 0 && `${metrics.unresolved_count} bank rows need matches.`,
    metrics.invalid_match_count > 0 && `${metrics.invalid_match_count} matches have reversed or invalid book movements.`,
    Number(metrics.difference) !== 0 && `The adjusted book differs by ${money(Number(metrics.difference))}.`,
  ].filter((item): item is string => Boolean(item)) : [];
  const importStatement = useMutation({
    mutationFn: async () => {
      if (!access.data?.canMatch || !file || !vaultId || !start || !end || !preview.length)
        throw new Error("Complete the statement details and select a bank vault.");
      if (!/^-?\d{1,15}\.\d{2}$/.test(opening) || !/^-?\d{1,15}\.\d{2}$/.test(closing))
        throw new Error("Opening and closing balances need two decimal places.");
      if (preview.some((line) => line.date < start || line.date > end))
        throw new Error("Every transaction date must fall within the statement period.");
      if (cents(opening) + preview.reduce((sum, line) => sum + cents(line.amount), 0) !== cents(closing))
        throw new Error("Opening balance plus CSV transactions must equal closing balance.");
      const sb = requireSupabase();
      const session = await sb.auth.getSession();
      const token = session.data.session?.access_token;
      const actor = session.data.session?.user.id;
      if (session.error || !token || !actor) throw new Error("Please sign in again.");
      const path = `${actor}/${crypto.randomUUID()}.csv`;
      const upload = await sb.storage.from("finance-bank-statements").upload(path, file, {
        contentType: "text/csv", upsert: false,
      });
      if (upload.error) throw upload.error;
      try {
        const response = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/finance-bank-import`, {
          method: "POST", headers: { Authorization: `Bearer ${token}`,
            apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "", "Content-Type": "application/json" },
          body: JSON.stringify({ vaultId, periodStart: start, periodEnd: end,
            openingBalance: opening, closingBalance: closing, sourceName: file.name, sourceObjectPath: path }),
        });
        const result = await response.json() as { statementId?: string; error?: string };
        if (!response.ok || !result.statementId) throw new Error(result.error ?? "Statement import failed.");
        return result.statementId;
      } catch (cause) {
        const confirmed = await sb.from("finance_bank_statements")
          .select("id").eq("source_object_path", path).maybeSingle();
        if (confirmed.data?.id) return confirmed.data.id;
        if (confirmed.error) throw new Error("The import result is uncertain. Check the statement register before retrying.");
        const cleanup = await sb.storage.from("finance-bank-statements").remove([path]);
        if (cleanup.error) throw new Error(`The import failed. The private upload also needs cleanup: ${cleanup.error.message}`);
        throw cause;
      }
    },
    onSuccess: async (id) => {
      setError(""); setFile(null); setPreview([]); setStatementId(id); setCloseReason("");
      setFilterVaultId(vaultId); setRegisterPage(0);
      await Promise.all([qc.invalidateQueries({ queryKey: ["finance-bank-register"] }),
        qc.invalidateQueries({ queryKey: ["finance-bank-lines"] }),
        qc.invalidateQueries({ queryKey: ["finance-bank-report"] })]);
    },
    onError: (cause) => setError(cause instanceof Error ? cause.message : "Statement import failed."),
  });
  const match = useMutation({
    mutationFn: async (lineId: string) => {
      const bookId = candidate[lineId]; if (!bookId) throw new Error("Choose a book movement.");
      const result = await requireSupabase().rpc("finance_match_bank_statement_line", {
        p_statement_line_id: lineId, p_vault_line_id: bookId,
      });
      if (result.error) throw result.error;
    },
    onSuccess: async () => { setError(""); setActiveLineId(""); await Promise.all([
      qc.invalidateQueries({ queryKey: ["finance-bank-register"] }),
      qc.invalidateQueries({ queryKey: ["finance-bank-lines"] }),
      qc.invalidateQueries({ queryKey: ["finance-bank-report"] })]); },
    onError: (cause) => setError(cause instanceof Error ? cause.message : "The match failed."),
  });
  const matchBatch = useMutation({
    mutationFn: async (lineId: string) => {
      if (batchSelected.length < 2) throw new Error("Choose at least two recorded movements.");
      const result = await requireSupabase().rpc("finance_match_bank_statement_batch", {
        p_statement_line_id: lineId, p_vault_line_ids: batchSelected,
      });
      if (result.error) throw result.error;
    },
    onSuccess: async () => {
      setError(""); setBatchLineId(""); setBatchSelected([]);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["finance-bank-register"] }),
        qc.invalidateQueries({ queryKey: ["finance-bank-lines"] }),
        qc.invalidateQueries({ queryKey: ["finance-bank-candidates"] }),
        qc.invalidateQueries({ queryKey: ["finance-bank-batch-candidates"] }),
        qc.invalidateQueries({ queryKey: ["finance-bank-report"] }),
      ]);
    },
    onError: (cause) => setError(cause instanceof Error ? cause.message : "The grouped match failed."),
  });
  const unmatch = useMutation({
    mutationFn: async () => {
      if (!access.data?.canCorrect || !reviewLine
        || (!reviewReportLine?.book_line_id && !reviewReportLine?.book_lines?.length))
        throw new Error("Management or Finance Head must approve this correction.");
      const result = await requireSupabase().rpc("finance_unmatch_bank_statement_line", {
        p_statement_line_id: reviewLine.id, p_reason: correctionReason.trim(),
      });
      if (result.error) throw result.error;
    },
    onSuccess: async () => { setError(""); setCorrectionReason(""); await Promise.all([
      qc.invalidateQueries({ queryKey: ["finance-bank-register"] }),
      qc.invalidateQueries({ queryKey: ["finance-bank-lines"] }),
      qc.invalidateQueries({ queryKey: ["finance-bank-candidates"] }),
      qc.invalidateQueries({ queryKey: ["finance-bank-batch-candidates"] }),
      qc.invalidateQueries({ queryKey: ["finance-bank-report"] })]); },
    onError: (cause) => setError(cause instanceof Error ? cause.message : "Could not correct this match."),
  });
  const closeStatement = useMutation({
    mutationFn: async () => {
      if (!selected || !access.data?.canCorrect) throw new Error("Management or Finance Head must sign off.");
      const result = await requireSupabase().rpc("finance_close_bank_statement", {
        p_statement_id: selected.id, p_override_reason: closeReason.trim() || null,
      });
      if (result.error) throw result.error;
    },
    onSuccess: async () => { setError(""); setCloseReason(""); await qc.invalidateQueries({ queryKey: ["finance-bank-report", statementId] }); },
    onError: (cause) => setError(cause instanceof Error ? cause.message : "Statement sign-off failed."),
  });
  const reopenStatement = useMutation({
    mutationFn: async () => {
      if (!selected || profile?.role !== "manager") throw new Error("Management must reopen a statement.");
      const result = await requireSupabase().rpc("finance_reopen_bank_statement", {
        p_statement_id: selected.id, p_reason: closeReason.trim(),
      });
      if (result.error) throw result.error;
    },
    onSuccess: async () => { setError(""); setCloseReason(""); await qc.invalidateQueries({ queryKey: ["finance-bank-report", statementId] }); },
    onError: (cause) => setError(cause instanceof Error ? cause.message : "Could not reopen the statement."),
  });
  async function downloadReport() {
    if (!selected) return;
    setExportingReport(true); setError("");
    try {
      const latest = await report.refetch();
      if (!latest.data || latest.error) throw latest.error ?? new Error("Report data is unavailable.");
      const { downloadBankReconciliationPdf } = await import("./bank-reconciliation-pdf");
      downloadBankReconciliationPdf(latest.data);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not download reconciliation PDF."); }
    finally { setExportingReport(false); }
  }
  async function downloadSource(statement: Statement) {
    if (!statement.source_object_path) return;
    setDownloadingSource(true); setError("");
    try {
      const sb = requireSupabase();
      const session = await sb.auth.getSession();
      const token = session.data.session?.access_token;
      if (session.error || !token) throw new Error("Please sign in again.");
      const response = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/finance-bank-source?statementId=${encodeURIComponent(statement.id)}`, {
        headers: { Authorization: `Bearer ${token}`, apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "" },
        cache: "no-store",
      });
      if (!response.ok) {
        const failure = await response.json() as { error?: string };
        throw new Error(failure.error ?? "Source file is unavailable.");
      }
      const source = await response.blob();
      const digest = await crypto.subtle.digest("SHA-256", await source.arrayBuffer());
      const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
      if (hash !== statement.source_sha256)
        throw new Error("The archived CSV no longer matches its import checksum. Ask Finance to investigate before using it.");
      const url = URL.createObjectURL(source);
      const link = document.createElement("a");
      link.href = url;
      link.download = statement.source_name;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not download the private source CSV.");
    } finally { setDownloadingSource(false); }
  }
  if (access.isLoading || register.isLoading) return <p className="text-sm text-muted-foreground">Loading bank reconciliation…</p>;
  if (access.isError || register.isError || statementLines.isError) return <p role="alert" className="text-sm text-destructive">{access.error?.message ?? register.error?.message ?? statementLines.error?.message}</p>;
  if (!access.data?.allowed) return <p className="text-sm text-muted-foreground">Bank reconciliation is for Management and assigned Finance readers.</p>;
  return <div className="space-y-4">
    <div><h2 className="text-lg font-medium">Bank reconciliation</h2>
      <p className="text-sm text-muted-foreground">Import statement evidence, then match each bank item to an already posted vault movement. Importing does not post or change a balance.</p></div>
    {error && <p role="alert" className="rounded-md border border-destructive p-3 text-sm text-destructive">{error}</p>}
    <div className="grid gap-4 lg:grid-cols-2">
      <Card><CardHeader><CardTitle className="text-base">Statement register</CardTitle><CardDescription>Choose a statement to inspect unresolved bank items.</CardDescription></CardHeader>
        <CardContent className="space-y-2">
          <Label htmlFor="statement-filter-vault">Bank vault</Label>
          <select id="statement-filter-vault" value={filterVaultId} onChange={(event) => {
            setFilterVaultId(event.target.value); setRegisterPage(0); setStatementId(""); setReviewLineId(""); setActiveLineId(""); setBatchLineId(""); setBatchSelected([]);
          }} className="h-9 w-full rounded-md border bg-background px-3 text-sm">
            <option value="">All bank vaults</option>
            {register.data?.vaults.map((vault) => <option key={vault.id} value={vault.id}>{vault.name} · {vault.code}</option>)}
          </select>
          {register.data?.statements.map((item) => {
          const count = register.data?.status.find((status) => status.statement_id === item.id)?.unresolved_rows ?? 0;
          return <button key={item.id} type="button" onClick={() => { setStatementId(item.id); setActiveLineId(""); setBatchLineId(""); setBatchSelected([]); setReviewLineId(""); setCorrectionReason(""); setCloseReason(""); }} className={`w-full rounded-md border p-3 text-left text-sm hover:bg-muted ${statementId === item.id ? "border-primary" : ""}`}>
            <span className="font-medium">{register.data?.vaults.find((vault) => vault.id === item.vault_id)?.name ?? "Bank vault"}</span>
            <span className="block text-muted-foreground">{item.period_start} to {item.period_end} · {count} unresolved · {money(Number(item.closing_balance))} closing</span>
            <span className="block truncate text-xs text-muted-foreground">{item.source_name}</span>
          </button>;
        })}{register.isFetching && <p className="text-xs text-muted-foreground">Loading statements…</p>}
          {!register.isFetching && !register.data?.statements.length && <p className="text-sm text-muted-foreground">No bank statements in this selection.</p>}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 text-xs text-muted-foreground">
            <span>{register.data?.count ? `${registerPage * 20 + 1}–${Math.min((registerPage + 1) * 20, register.data.count)} of ${register.data.count}` : "0 statements"}</span>
            <div className="flex gap-2"><Button size="sm" variant="outline" disabled={registerPage === 0 || register.isFetching} onClick={() => { setRegisterPage((page) => page - 1); setStatementId(""); setActiveLineId(""); setBatchLineId(""); setBatchSelected([]); setReviewLineId(""); }}>Previous</Button>
              <Button size="sm" variant="outline" disabled={register.isFetching || (registerPage + 1) * 20 >= (register.data?.count ?? 0)} onClick={() => { setRegisterPage((page) => page + 1); setStatementId(""); setActiveLineId(""); setBatchLineId(""); setBatchSelected([]); setReviewLineId(""); }}>Next</Button></div>
          </div>
        </CardContent></Card>
      <Card><CardHeader><CardTitle className="text-base">Import CSV statement</CardTitle><CardDescription>Date,Description,Reference,Amount. Use negative amounts for withdrawals and two decimal places. The source CSV is kept in private storage for later review.</CardDescription></CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2">
          {!register.data?.vaults.length && <p className="rounded-md border bg-muted/40 p-3 text-sm sm:col-span-2">No bank vault is configured yet. Management can <a className="font-medium underline" href="/dashboard/finance?tab=vaults">set up a bank vault</a> before importing its statement.</p>}
          <div className="space-y-1 sm:col-span-2"><Label htmlFor="statement-vault">Bank vault</Label><select id="statement-vault" value={vaultId} onChange={(event) => setVaultId(event.target.value)} className="h-9 w-full rounded-md border bg-background px-3 text-sm"><option value="">Choose bank vault</option>{register.data?.vaults.map((vault) => <option key={vault.id} value={vault.id}>{vault.name} · {vault.code}</option>)}</select></div>
          <div className="space-y-1"><Label htmlFor="statement-start">Period start</Label><Input id="statement-start" type="date" value={start} onChange={(event) => setStart(event.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor="statement-end">Period end</Label><Input id="statement-end" type="date" value={end} onChange={(event) => setEnd(event.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor="statement-opening">Opening balance (GHS)</Label><Input id="statement-opening" inputMode="decimal" placeholder="0.00" value={opening} onChange={(event) => setOpening(event.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor="statement-closing">Closing balance (GHS)</Label><Input id="statement-closing" inputMode="decimal" placeholder="0.00" value={closing} onChange={(event) => setClosing(event.target.value)} /></div>
          <div className="space-y-1 sm:col-span-2"><Label htmlFor="statement-file">Bank CSV</Label><Input id="statement-file" type="file" accept=".csv,text/csv" disabled={!access.data?.canMatch || importStatement.isPending} onChange={async (event) => {
            const next = event.target.files?.[0] ?? null;
            event.currentTarget.value = "";
            setFile(null); setPreview([]); setError("");
            if (!next) return;
            if (next.size > 500_000) { setError("Choose a CSV smaller than 500 KB."); return; }
            try { const parsed = parseBankStatement(await next.text()); setFile(next); setPreview(parsed); }
            catch (cause) { setError(cause instanceof Error ? cause.message : "Could not read CSV."); }
          }} /></div>
          {preview.length > 0 && <p className="text-xs text-muted-foreground sm:col-span-2">{file?.name} · {preview.length} rows · net movement {money(preview.reduce((sum, row) => sum + Number(row.amount), 0))}</p>}
          <Button className="sm:col-span-2" disabled={!access.data?.canMatch || importStatement.isPending || !file || !vaultId || !preview.length} onClick={() => importStatement.mutate()}>Import statement</Button>
          {!access.data?.canMatch && <p className="text-xs text-muted-foreground sm:col-span-2">Only Management or an assigned Finance operator can import and match.</p>}
        </CardContent></Card>
    </div>
    {selected && <Card><CardHeader><div className="flex flex-wrap items-start justify-between gap-3">
      <div><CardTitle className="text-base">Reconciliation review</CardTitle>
        <CardDescription>Bank and book balances are separate. Review the balance bridge before signing off.</CardDescription></div>
      <Badge variant={isClosed ? report.data?.snapshot_current ? "default" : "destructive" : "secondary"}>
        {isClosed ? report.data?.snapshot_current ? "Signed off" : "Review required" : "Open · not signed off"}
      </Badge></div></CardHeader>
      <CardContent className="flex flex-col gap-4">
        {report.isLoading && <p className="text-sm text-muted-foreground">Calculating the bank and book position…</p>}
        {report.isError && <p role="alert" className="text-sm text-destructive">{report.error.message}</p>}
        {metrics && <><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-md border p-3"><p className="text-xs text-muted-foreground">Bank closing</p><p className="font-semibold tabular-nums">{money(Number(selected.closing_balance))}</p></div>
          <div className="rounded-md border p-3"><p className="text-xs text-muted-foreground">Posted book</p><p className="font-semibold tabular-nums">{money(Number(metrics.book_closing))}</p></div>
          <div className="rounded-md border p-3"><p className="text-xs text-muted-foreground">Uncleared net · {metrics.uncleared_count} rows</p><p className="font-semibold tabular-nums">{money(Number(metrics.uncleared_net))}</p></div>
          <div className="rounded-md border p-3"><p className="text-xs text-muted-foreground">Unexplained difference</p><p className="font-semibold tabular-nums">{money(Number(metrics.difference))}</p></div>
        </div>
          <p className="text-xs text-muted-foreground">Adjusted book = posted book minus uncleared net. A zero difference still requires the bank source, valid matches and independent review.</p>
          {blockers.length > 0 && <div role="status" className="rounded-md border p-3 text-sm"><p className="font-medium">Before sign-off</p>
            <ul className="mt-1 list-inside list-disc text-muted-foreground">{blockers.map((item) => <li key={item}>{item}</li>)}</ul></div>}
          {isClosed && report.data?.snapshot_current === false && <p role="alert" className="text-sm text-destructive">The current book, matches or source no longer agrees with the signed snapshot. Management must investigate and reopen before corrections.</p>}
          <div className="flex flex-wrap gap-2"><Button variant="outline" disabled={exportingReport || report.isLoading} onClick={downloadReport}>Download {isClosed ? "reconciliation" : "draft"} PDF</Button></div>
          {access.data?.canCorrect && <FieldGroup><Field>
            <FieldLabel htmlFor="bank-close-reason">{isClosed ? "Reason for reopening" : selfReview ? "Management self-review reason" : "Review note (optional)"}</FieldLabel>
            <Textarea id="bank-close-reason" maxLength={500} value={closeReason} onChange={(event) => setCloseReason(event.target.value)}
              placeholder={isClosed ? "Explain why the signed reconciliation must be corrected." : "Record the source and book evidence reviewed."} />
            <FieldDescription>{isClosed ? "Only Management can reopen. The earlier sign-off stays in the audit history." : selfReview ? "A different reviewer is preferred. Management must document any self-review exception." : "Closing records the reviewer, time and exact balance snapshot."}</FieldDescription>
          </Field>
            {isClosed ? profile?.role === "manager" && <Button variant="outline" disabled={reopenStatement.isPending || closeReason.trim().length < 15} onClick={() => reopenStatement.mutate()}>Reopen with reason</Button>
              : <Button disabled={closeStatement.isPending || !readyToClose || !pastPeriod || (selfReview && (profile?.role !== "manager" || closeReason.trim().length < 15))} onClick={() => closeStatement.mutate()}>Sign off reconciliation</Button>}
          </FieldGroup>}
          <div className="text-xs text-muted-foreground">{report.data?.close_events.length ? `${report.data.close_events.length} sign-off and reopening events retained in the PDF.` : "No sign-off has been recorded."}</div>
        </>}
      </CardContent></Card>}
    {selected && <Card><CardHeader><CardTitle className="text-base">{selected.period_start} to {selected.period_end} · {unresolved} unresolved</CardTitle>
      <CardDescription>Statement closing {money(Number(selected.closing_balance))}. Matching requires the same bank vault and signed amount within 31 days of the recorded movement.</CardDescription></CardHeader>
      {selected.source_object_path ? <div className="px-6 pb-3"><Button size="sm" variant="outline" disabled={downloadingSource} onClick={() => downloadSource(selected)}>Download source CSV</Button></div> : <p className="px-6 pb-3 text-xs text-muted-foreground">This earlier import has no archived source file. Retrieve it from the bank before sign-off.</p>}
      <CardContent className="space-y-2">{statementLines.isLoading && <p className="text-sm text-muted-foreground">Loading statement rows…</p>}{lines.map((line) => {
        const linked = report.data?.lines.find((item) => item.id === line.id);
        const grouped = linked?.book_lines ?? [];
        const alreadyMatched = Boolean(line.matched_vault_line_id || grouped.length);
        const selectedCents = batchSelected.reduce((sum, id) => sum + cents(batchCandidates.data?.find((book) => book.id === id)?.amount ?? 0), 0);
        return <div key={line.id} className="grid gap-2 rounded-md border p-3 text-sm md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
          <div className="min-w-0"><p className="font-medium">{line.transaction_date} · {money(Number(line.amount))}</p><p className="break-words text-muted-foreground">{line.description} {line.reference && `· ${line.reference}`}</p></div>
          <div className="flex flex-wrap items-center gap-2">
            {alreadyMatched ? <span className="text-xs text-emerald-700 dark:text-emerald-400">{grouped.length ? `Grouped · ${grouped.length} movements` : "Matched"}</span>
              : access.data?.canMatch && report.isSuccess && !isClosed ? <>
                <Button size="sm" variant="outline" onClick={() => { setActiveLineId(line.id); setBatchLineId(""); setBatchSelected([]); }}>Find exact match</Button>
                <Button size="sm" variant="outline" onClick={() => { setBatchLineId(line.id); setActiveLineId(""); setBatchSelected([]); }}>Match several</Button>
              </> : <span className="text-xs text-muted-foreground">Unresolved</span>}
            <Button size="sm" variant="ghost" onClick={() => { setReviewLineId(line.id); setCorrectionReason(""); }}>Review history</Button>
          </div>
          {activeLineId === line.id && !alreadyMatched && <div className="flex flex-wrap items-center gap-2 md:col-span-2">
            <select aria-label={`Book movement for statement row ${line.row_number}`} value={candidate[line.id] ?? ""}
              onChange={(event) => setCandidate((current) => ({ ...current, [line.id]: event.target.value }))}
              className="h-9 max-w-full rounded-md border bg-background px-2 text-xs">
              <option value="">{candidates.isLoading ? "Finding movements…" : "Choose recorded movement"}</option>
              {candidates.data?.map((book) => <option key={book.id} value={book.id}>{book.posted_at.slice(0, 10)} · {book.evidence_reference}</option>)}
            </select>
            <Button size="sm" disabled={!candidate[line.id] || match.isPending} onClick={() => match.mutate(line.id)}>Match</Button>
            <Button size="sm" variant="ghost" onClick={() => setActiveLineId("")}>Cancel</Button>
            {candidates.isError && <span role="alert" className="text-xs text-destructive">{candidates.error.message}</span>}
          </div>}
          {batchLineId === line.id && !alreadyMatched && <div className="space-y-3 rounded-md border bg-muted/30 p-3 md:col-span-2">
            <p className="font-medium">Choose recorded movements that add up to {money(Number(line.amount))}</p>
            <p className="text-xs text-muted-foreground">This only links existing book entries. It does not create or change a payment.</p>
            {batchCandidates.isLoading && <p className="text-xs text-muted-foreground">Finding eligible movements…</p>}
            {batchCandidates.isError && <p role="alert" className="text-xs text-destructive">{batchCandidates.error.message}</p>}
            {batchCandidates.isSuccess && !batchCandidates.data.length && <p className="text-xs text-muted-foreground">No eligible movements found for this bank and date window.</p>}
            <div className="max-h-64 space-y-1 overflow-y-auto">{batchCandidates.data?.map((book) => <label key={book.id} className="flex cursor-pointer items-start gap-2 rounded-md border bg-background p-2">
              <input type="checkbox" className="mt-1" checked={batchSelected.includes(book.id)}
                disabled={!batchSelected.includes(book.id) && batchSelected.length >= 20}
                onChange={(event) => setBatchSelected((current) => event.target.checked ? [...current, book.id] : current.filter((id) => id !== book.id))} />
              <span className="min-w-0 break-words">{book.posted_at.slice(0, 10)} · {book.evidence_reference}<span className="block font-medium">{money(Number(book.amount))}</span></span>
            </label>)}</div>
            <p className="tabular-nums">Selected {money(selectedCents / 100)} · remaining {money((cents(line.amount) - selectedCents) / 100)}</p>
            <div className="flex flex-wrap gap-2"><Button size="sm" disabled={batchSelected.length < 2 || selectedCents !== cents(line.amount) || matchBatch.isPending}
              onClick={() => matchBatch.mutate(line.id)}>Confirm grouped match</Button>
              <Button size="sm" variant="ghost" onClick={() => { setBatchLineId(""); setBatchSelected([]); }}>Cancel</Button></div>
          </div>}
        </div>;
      })}</CardContent></Card>}
    {reviewLine && <Card><CardHeader><CardTitle className="text-base">Match review · row {reviewLine.row_number}</CardTitle>
      <CardDescription>{reviewLine.transaction_date} · {money(Number(reviewLine.amount))} · {reviewLine.description}</CardDescription></CardHeader>
      <CardContent className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-2 text-sm"><p className="font-medium">Current book movement{reviewReportLine?.book_lines?.length ? "s" : ""}</p>
          {report.isLoading ? <p className="text-muted-foreground">Loading match history…</p> : report.isError ? <p role="alert" className="text-destructive">{report.error.message}</p>
            : reviewReportLine?.book_lines?.length ? <ol className="space-y-1">{reviewReportLine.book_lines.map((book) =>
              <li key={book.id} className="break-words rounded-md border p-2">{book.reference} · {book.date} · {money(Number(book.amount))}{book.reversed && " · Reversed; investigate"}</li>)}</ol>
              : reviewReportLine?.book_line_id ? <p className="break-words text-muted-foreground">{reviewReportLine.book_reference ?? "Recorded movement"} · {reviewReportLine.book_date ?? "Date unavailable"}{reviewReportLine.reversed && " · Reversed; investigate"}</p>
                : <p className="text-muted-foreground">No active match.</p>}
          <p className="font-medium">Dated history</p>
          {report.isSuccess && !reviewEvents.length && <p className="text-muted-foreground">No match changes recorded.</p>}
          <ol className="space-y-2">{reviewEvents.map((event, index) => <li key={`${event.at}-${event.book_line_id}-${index}`} className="rounded-md border p-2">
            <span className="font-medium">{event.action === "matched" ? "Matched" : "Match corrected"}</span>
            <span className="block text-xs text-muted-foreground">{new Date(event.at).toLocaleString("en-GH")} · {event.actor} · {event.book_reference}</span>
            {event.reason && <p className="mt-1 break-words">{event.reason}</p>}
          </li>)}</ol>
        </div>
        {(reviewReportLine?.book_line_id || reviewReportLine?.book_lines?.length) && access.data?.canCorrect && report.isSuccess && !isClosed && <div className="space-y-2">
          <Label htmlFor="bank-match-correction">Reason for correcting this match</Label>
          <Textarea id="bank-match-correction" maxLength={500} value={correctionReason} onChange={(event) => setCorrectionReason(event.target.value)} placeholder="Explain which evidence was wrong and how Finance will resolve it." />
          <p className="text-xs text-muted-foreground">The original match and all linked movements remain in the audit record. This returns the statement row to unresolved.</p>
          <Button variant="outline" disabled={unmatch.isPending || correctionReason.trim().length < 12} onClick={() => unmatch.mutate()}>Remove incorrect match</Button>
        </div>}
      </CardContent></Card>}
  </div>;
}




