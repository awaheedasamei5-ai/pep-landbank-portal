"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { requireSupabase } from "@/lib/supabase.client";
import { useAuthStore } from "@/stores/auth/auth-store";

type Vault = { id: string; name: string; code: string; kind: string; active: boolean };
type Statement = {
  id: string; vault_id: string; period_start: string; period_end: string;
  opening_balance: number; closing_balance: number; source_name: string;
  source_object_path: string | null; imported_at: string;
};
type BankLine = {
  id: string; statement_id: string; row_number: number; transaction_date: string;
  description: string; reference: string; amount: number; matched_vault_line_id: string | null;
};
type StatementStatus = { statement_id: string; total_rows: number; unresolved_rows: number };
type MatchCandidate = { id: string; posted_at: string; evidence_reference: string };
type ImportLine = { date: string; description: string; reference: string; amount: string };
const columns = ["date", "description", "reference", "amount"];

function parseCsv(source: string): string[][] {
  const rows: string[][] = []; let row: string[] = []; let cell = ""; let quoted = false;
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (char === '"') {
      if (quoted && source[i + 1] === '"') { cell += '"'; i++; }
      else quoted = !quoted;
    } else if (char === "," && !quoted) { row.push(cell); cell = ""; }
    else if ((char === "\n" || char === "\r") && !quoted) {
      if (char === "\r" && source[i + 1] === "\n") i++;
      row.push(cell); if (row.some((value) => value.trim())) rows.push(row);
      row = []; cell = "";
    } else cell += char;
  }
  if (quoted) throw new Error("The CSV has an unfinished quoted field.");
  row.push(cell); if (row.some((value) => value.trim())) rows.push(row);
  return rows;
}

function parseStatement(source: string): ImportLine[] {
  const rows = parseCsv(source.replace(/^\uFEFF/, ""));
  const header = rows.shift()?.map((value) => value.trim().toLowerCase());
  if (!header || header.length !== columns.length || columns.some((name, index) => header[index] !== name))
    throw new Error("Use the CSV columns Date, Description, Reference, Amount in that order.");
  if (!rows.length || rows.length > 500) throw new Error("A statement needs 1–500 transaction rows.");
  return rows.map((row, index) => {
    const [date, description, reference, amount] = row.map((value) => value.trim());
    const parsedDate = /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T00:00:00Z`) : null;
    if (row.length !== 4 || !/^\d{4}-\d{2}-\d{2}$/.test(date)
      || !parsedDate || Number.isNaN(parsedDate.getTime())
      || parsedDate.toISOString().slice(0, 10) !== date || description.length < 2
      || description.length > 500 || reference.length > 200
      || !/^-?\d{1,15}\.\d{2}$/.test(amount) || Number(amount) === 0)
      throw new Error(`Check CSV row ${index + 2}. Dates must be YYYY-MM-DD; signed amounts need two decimals.`);
    return { date, description, reference, amount };
  });
}

function cents(value: string | number) { return Math.round(Number(value) * 100); }
function money(value: number) {
  return new Intl.NumberFormat("en-GH", { style: "currency", currency: "GHS" }).format(value);
}

export function BankReconciliationPanel() {
  const profile = useAuthStore((state) => state.profile);
  const qc = useQueryClient();
  const [vaultId, setVaultId] = useState("");
  const [statementId, setStatementId] = useState("");
  const [start, setStart] = useState(""); const [end, setEnd] = useState("");
  const [opening, setOpening] = useState(""); const [closing, setClosing] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ImportLine[]>([]);
  const [error, setError] = useState("");
  const [candidate, setCandidate] = useState<Record<string, string>>({});
  const [activeLineId, setActiveLineId] = useState("");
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
      return { allowed: Boolean(allowed.data), canMatch: profile?.role === "manager"
        || (roles.data ?? []).some((role) => ["finance_head", "finance_operator"].includes(role.finance_role)) };
    },
  });
  const register = useQuery({
    queryKey: ["finance-bank-register"], enabled: access.data?.allowed === true,
    queryFn: async () => {
      const sb = requireSupabase();
      const [vaults, statements, status] = await Promise.all([
        sb.from("finance_vaults").select("id,name,code,kind,active").eq("kind", "bank").eq("active", true).order("name"),
        sb.from("finance_bank_statements").select("id,vault_id,period_start,period_end,opening_balance,closing_balance,source_name,source_object_path,imported_at").order("imported_at", { ascending: false }).limit(100),
        sb.rpc("finance_bank_statement_status"),
      ]);
      for (const result of [vaults, statements, status]) if (result.error) throw result.error;
      return { vaults: (vaults.data ?? []) as Vault[], statements: (statements.data ?? []) as Statement[],
        status: (status.data ?? []) as StatementStatus[] };
    },
  });
  const selected = register.data?.statements.find((item) => item.id === statementId);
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
  const lines = statementLines.data ?? [];
  const unresolved = register.data?.status.find((item) => item.statement_id === statementId)?.unresolved_rows ?? 0;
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
      const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
      const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
      const sb = requireSupabase();
      const user = await sb.auth.getUser();
      if (user.error || !user.data.user) throw new Error("Please sign in again.");
      const path = `${user.data.user.id}/${crypto.randomUUID()}.csv`;
      const upload = await sb.storage.from("finance-bank-statements").upload(path, file, {
        contentType: "text/csv", upsert: false,
      });
      if (upload.error) throw upload.error;
      const result = await sb.rpc("finance_import_bank_statement", {
        p_vault_id: vaultId, p_period_start: start, p_period_end: end,
        p_opening_balance: opening, p_closing_balance: closing,
        p_source_name: file.name, p_source_sha256: hash, p_source_object_path: path, p_lines: preview,
      });
      if (result.error) {
        const cleanup = await sb.storage.from("finance-bank-statements").remove([path]);
        if (cleanup.error) throw new Error(`${result.error.message} The private upload also needs cleanup: ${cleanup.error.message}`);
        throw result.error;
      }
      return result.data as string;
    },
    onSuccess: async (id) => {
      setError(""); setFile(null); setPreview([]); setStatementId(id);
      await Promise.all([qc.invalidateQueries({ queryKey: ["finance-bank-register"] }),
        qc.invalidateQueries({ queryKey: ["finance-bank-lines"] })]);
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
      qc.invalidateQueries({ queryKey: ["finance-bank-lines"] })]); },
    onError: (cause) => setError(cause instanceof Error ? cause.message : "The match failed."),
  });
  async function downloadSource(statement: Statement) {
    if (!statement.source_object_path) return;
    setDownloadingSource(true); setError("");
    try {
      const result = await requireSupabase().storage.from("finance-bank-statements").download(statement.source_object_path);
      if (result.error || !result.data) throw result.error ?? new Error("Source file is unavailable.");
      const url = URL.createObjectURL(result.data);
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
        <CardContent className="space-y-2">{register.data?.statements.map((item) => {
          const count = register.data?.status.find((status) => status.statement_id === item.id)?.unresolved_rows ?? 0;
          return <button key={item.id} type="button" onClick={() => { setStatementId(item.id); setActiveLineId(""); }} className={`w-full rounded-md border p-3 text-left text-sm hover:bg-muted ${statementId === item.id ? "border-primary" : ""}`}>
            <span className="font-medium">{register.data?.vaults.find((vault) => vault.id === item.vault_id)?.name ?? "Bank vault"}</span>
            <span className="block text-muted-foreground">{item.period_start} to {item.period_end} · {count} unresolved · {money(Number(item.closing_balance))} closing</span>
            <span className="block truncate text-xs text-muted-foreground">{item.source_name}</span>
          </button>;
        })}{!register.data?.statements.length && <p className="text-sm text-muted-foreground">No bank statements imported yet.</p>}</CardContent></Card>
      <Card><CardHeader><CardTitle className="text-base">Import CSV statement</CardTitle><CardDescription>Date,Description,Reference,Amount. Use negative amounts for withdrawals and two decimal places. The source CSV is kept in private storage for later review.</CardDescription></CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2">
          {!register.data?.vaults.length && <p className="rounded-md border bg-muted/40 p-3 text-sm sm:col-span-2">No bank vault is configured yet. Management can <a className="font-medium underline" href="/dashboard/finance?tab=vaults">set up a bank vault</a> before importing its statement.</p>}
          <div className="space-y-1 sm:col-span-2"><Label htmlFor="statement-vault">Bank vault</Label><select id="statement-vault" value={vaultId} onChange={(event) => setVaultId(event.target.value)} className="h-9 w-full rounded-md border bg-background px-3 text-sm"><option value="">Choose bank vault</option>{register.data?.vaults.map((vault) => <option key={vault.id} value={vault.id}>{vault.name} · {vault.code}</option>)}</select></div>
          <div className="space-y-1"><Label htmlFor="statement-start">Period start</Label><Input id="statement-start" type="date" value={start} onChange={(event) => setStart(event.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor="statement-end">Period end</Label><Input id="statement-end" type="date" value={end} onChange={(event) => setEnd(event.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor="statement-opening">Opening balance (GHS)</Label><Input id="statement-opening" inputMode="decimal" placeholder="0.00" value={opening} onChange={(event) => setOpening(event.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor="statement-closing">Closing balance (GHS)</Label><Input id="statement-closing" inputMode="decimal" placeholder="0.00" value={closing} onChange={(event) => setClosing(event.target.value)} /></div>
          <div className="space-y-1 sm:col-span-2"><Label htmlFor="statement-file">Bank CSV</Label><Input id="statement-file" type="file" accept=".csv,text/csv" disabled={!access.data?.canMatch} onChange={async (event) => {
            const next = event.target.files?.[0] ?? null; setFile(null); setPreview([]); setError("");
            if (!next) return;
            if (next.size > 500_000) { setError("Choose a CSV smaller than 500 KB."); return; }
            try { const parsed = parseStatement(await next.text()); setFile(next); setPreview(parsed); }
            catch (cause) { setError(cause instanceof Error ? cause.message : "Could not read CSV."); }
          }} /></div>
          {preview.length > 0 && <p className="text-xs text-muted-foreground sm:col-span-2">{preview.length} rows · net movement {money(preview.reduce((sum, row) => sum + Number(row.amount), 0))}</p>}
          <Button className="sm:col-span-2" disabled={!access.data?.canMatch || importStatement.isPending || !file || !vaultId || !preview.length} onClick={() => importStatement.mutate()}>Import statement</Button>
          {!access.data?.canMatch && <p className="text-xs text-muted-foreground sm:col-span-2">Only Management or an assigned Finance operator can import and match.</p>}
        </CardContent></Card>
    </div>
    {selected && <Card><CardHeader><CardTitle className="text-base">{selected.period_start} to {selected.period_end} · {unresolved} unresolved</CardTitle>
      <CardDescription>Statement closing {money(Number(selected.closing_balance))}. Matching requires the same bank vault and signed amount within 31 days of the recorded movement.</CardDescription></CardHeader>
      {selected.source_object_path ? <div className="px-6 pb-3"><Button size="sm" variant="outline" disabled={downloadingSource} onClick={() => downloadSource(selected)}>Download source CSV</Button></div> : <p className="px-6 pb-3 text-xs text-muted-foreground">This earlier import has no archived source file. Retrieve it from the bank before sign-off.</p>}
      <CardContent className="space-y-2">{statementLines.isLoading && <p className="text-sm text-muted-foreground">Loading statement rows…</p>}{lines.map((line) => {
        return <div key={line.id} className="grid gap-2 rounded-md border p-3 text-sm md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
          <div className="min-w-0"><p className="font-medium">{line.transaction_date} · {money(Number(line.amount))}</p><p className="break-words text-muted-foreground">{line.description} {line.reference && `· ${line.reference}`}</p></div>
          {line.matched_vault_line_id ? <span className="text-xs text-emerald-700">Matched</span> : access.data?.canMatch ? <div className="flex min-w-0 flex-wrap gap-2">{activeLineId !== line.id ? <Button size="sm" variant="outline" onClick={() => setActiveLineId(line.id)}>Find matches</Button> : <><select aria-label={`Book movement for statement row ${line.row_number}`} value={candidate[line.id] ?? ""} onChange={(event) => setCandidate((current) => ({ ...current, [line.id]: event.target.value }))} className="h-9 max-w-full rounded-md border bg-background px-2 text-xs"><option value="">{candidates.isLoading ? "Finding movements…" : "Choose recorded movement"}</option>{candidates.data?.map((book) => <option key={book.id} value={book.id}>{book.posted_at.slice(0, 10)} · {book.evidence_reference}</option>)}</select><Button size="sm" disabled={!candidate[line.id] || match.isPending} onClick={() => match.mutate(line.id)}>Match</Button>{candidates.isError && <span role="alert" className="text-xs text-destructive">{candidates.error.message}</span>}</>}</div> : <span className="text-xs text-muted-foreground">Unresolved</span>}
        </div>;
      })}</CardContent></Card>}
  </div>;
}


