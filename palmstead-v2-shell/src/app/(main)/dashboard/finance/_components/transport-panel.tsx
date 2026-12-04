"use client";

import { useMemo, useState } from "react";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarDays, Pencil } from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireSupabase } from "@/lib/supabase.client";

import { payoutFridays, splitTransportTarget, type TransportWeek } from "./transport-split";

type Staff = { id: string; agent_key: string; name: string };
type Target = {
  id: string;
  profile_id: string;
  effective_month: string;
  amount_pesewas: number;
  version: number;
  reason: string;
  created_at: string;
};
type Row = { staff: Staff; target: Target | null; weeks: TransportWeek[]; warning: string | null };

function money(pesewas: number): string {
  return `GHS ${(pesewas / 100).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function parseCedis(value: string): number {
  const trimmed = value.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) throw new Error("Enter a Ghana cedi amount with at most two decimal places.");
  const [whole, cents = ""] = trimmed.split(".");
  const amount = Number(whole) * 100 + Number(cents.padEnd(2, "0"));
  if (!Number.isSafeInteger(amount) || amount > 1_000_000_000_000)
    throw new Error("The monthly target is outside the allowed range.");
  return amount;
}

function currentMonth(): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Africa/Accra", year: "numeric", month: "2-digit",
  }).formatToParts(new Date());
  return `${parts.find((part) => part.type === "year")?.value}-${parts.find((part) => part.type === "month")?.value}`;
}

async function loadTransport(): Promise<{ staff: Staff[]; targets: Target[] }> {
  const client = requireSupabase();
  const [staffResult, targetResult] = await Promise.all([
    client.from("profiles").select("id,agent_key,name").eq("active", true).not("agent_key", "is", null).order("name"),
    client.from("finance_transport_target_versions")
      .select("id,profile_id,effective_month,amount_pesewas,version,reason,created_at")
      .order("effective_month", { ascending: false }).order("version", { ascending: false }),
  ]);
  if (staffResult.error) throw staffResult.error;
  if (targetResult.error) throw targetResult.error;
  return { staff: (staffResult.data ?? []) as Staff[], targets: (targetResult.data ?? []) as Target[] };
}

export function TransportPanel() {
  const [month, setMonth] = useState(currentMonth);
  const [editing, setEditing] = useState<Staff | null>(null);
  const [cedis, setCedis] = useState("");
  const [reason, setReason] = useState("");
  const [notice, setNotice] = useState("");
  const queryClient = useQueryClient();
  const access = useQuery({
    queryKey: ["finance-transport-manage-access"],
    queryFn: async () => {
      const { data, error } = await requireSupabase().rpc("finance_transport_can_manage");
      if (error) throw error;
      return data === true;
    },
  });
  const transport = useQuery({
    queryKey: ["finance-transport-targets"],
    queryFn: loadTransport,
    enabled: access.data === true,
  });
  const save = useMutation({
    mutationFn: async () => {
      if (!editing) throw new Error("Choose a staff member.");
      const amount = parseCedis(cedis);
      const { error } = await requireSupabase().rpc("finance_set_transport_target", {
        p_profile_id: editing.id,
        p_effective_month: `${month}-01`,
        p_amount_pesewas: amount,
        p_reason: reason.trim(),
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      setEditing(null);
      setNotice("Monthly target saved. The weekly amounts remain a draft preview; no payment was made.");
      await queryClient.invalidateQueries({ queryKey: ["finance-transport-targets"] });
    },
  });
  const dates = useMemo(() => {
    try { return payoutFridays(month); } catch { return []; }
  }, [month]);
  const rows = useMemo<Row[]>(() => (transport.data?.staff ?? []).map((staff) => {
    const target = transport.data?.targets.find((item) =>
      item.profile_id === staff.id && item.effective_month <= `${month}-01`) ?? null;
    if (!target) return { staff, target: null, weeks: [], warning: null };
    try {
      return { staff, target, weeks: splitTransportTarget(Number(target.amount_pesewas), dates, staff.agent_key, month), warning: null };
    } catch (error) {
      return { staff, target, weeks: [], warning: error instanceof Error ? error.message : "The split could not be calculated." };
    }
  }), [transport.data, dates, month]);
  const configured = rows.filter((row) => row.target !== null).length;
  const planned = rows.reduce((sum, row) => sum + Number(row.target?.amount_pesewas ?? 0), 0);
  const weekTotals = dates.map((date, index) => ({
    date, amount: rows.reduce((sum, row) => sum + (row.weeks[index]?.amountPesewas ?? 0), 0),
  }));
  const maxWeek = Math.max(1, ...weekTotals.map((week) => week.amount));
  const selectedHistory = (transport.data?.targets ?? []).filter((item) => item.profile_id === editing?.id);

  if (access.isLoading) return <p role="status">Checking transportation access…</p>;
  if (access.error) return <p role="alert">Transportation access could not be checked. Try reloading this page.</p>;
  if (!access.data) return <Alert><AlertTitle>Transportation</AlertTitle><AlertDescription>
    Management is preparing the company schedule. Issued personal schedules will appear here after the approval and payment workflow is released.
  </AlertDescription></Alert>;

  return <section className="flex min-w-0 flex-col gap-5 pb-8" aria-label="Staff transportation">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <p className="text-muted-foreground text-sm">Accounting / staff transportation</p>
        <h2 className="font-semibold text-2xl">Transportation</h2>
        <p className="text-muted-foreground text-sm">Set monthly targets, then review a varied weekly draft before any approval or payment.</p>
      </div>
      <Field className="w-full sm:w-44">
        <FieldLabel htmlFor="transport-month">Schedule month</FieldLabel>
        <Input id="transport-month" type="month" min="2020-01" value={month} onChange={(event) => setMonth(event.target.value)} />
      </Field>
    </div>
    <Alert>
      <CalendarDays />
      <AlertTitle>Planning only</AlertTitle>
      <AlertDescription>These targets and weekly figures do not authorize a payout, reduce a vault balance, or mark anyone paid.</AlertDescription>
    </Alert>
    {notice && <p role="status" className="text-sm">{notice}</p>}
    {transport.isLoading && <p role="status">Loading the staff roster…</p>}
    {transport.error && <p role="alert" className="text-destructive text-sm">Could not load transportation targets: {String(transport.error)}</p>}
    {transport.data && <>
      <div className="grid gap-3 sm:grid-cols-3">
        <Card><CardHeader><CardDescription>Active staff</CardDescription><CardTitle>{rows.length}</CardTitle></CardHeader></Card>
        <Card><CardHeader><CardDescription>Targets set</CardDescription><CardTitle>{configured} / {rows.length}</CardTitle></CardHeader></Card>
        <Card><CardHeader><CardDescription>Monthly draft total</CardDescription><CardTitle>{money(planned)}</CardTitle></CardHeader></Card>
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.8fr)_minmax(260px,1fr)]">
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>Staff targets and weekly draft</CardTitle>
            <CardDescription>Every active staff member appears automatically. Friday dates are shown for {month}; blank targets are excluded from totals.</CardDescription>
          </CardHeader>
          <CardContent className="min-w-0">
            <div className="max-w-full overflow-x-auto">
              <Table className="min-w-[700px]">
                <TableHeader><TableRow>
                  <TableHead>Staff</TableHead><TableHead>Monthly target</TableHead>
                  {dates.map((date) => <TableHead key={date}>{new Date(`${date}T12:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", timeZone: "UTC" })}</TableHead>)}
                  <TableHead>Set</TableHead>
                </TableRow></TableHeader>
                <TableBody>{rows.map((row) => <TableRow key={row.staff.id}>
                  <TableCell className="font-medium">{row.staff.name}</TableCell>
                  <TableCell>{row.target ? money(Number(row.target.amount_pesewas)) : <Badge variant="outline">Not set</Badge>}</TableCell>
                  {dates.map((date, index) => <TableCell key={date}>{row.warning ? (index === 0 ? "Needs review" : "—") : row.target ? money(row.weeks[index]?.amountPesewas ?? 0) : "—"}</TableCell>)}
                  <TableCell><Button size="sm" variant="outline" aria-label={`Set transport target for ${row.staff.name}`} onClick={() => {
                    setEditing(row.staff); setCedis(row.target ? (Number(row.target.amount_pesewas) / 100).toFixed(2) : "");
                    setReason(""); save.reset();
                  }}><Pencil data-icon="inline-start" /> Set</Button></TableCell>
                </TableRow>)}</TableBody>
              </Table>
            </div>
            {rows.some((row) => row.warning) && <p role="alert" className="mt-3 text-destructive text-sm">
              Some targets cannot make a different positive amount every week. Adjust those targets before creating an approved schedule.
            </p>}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Weekly distribution</CardTitle><CardDescription>Draft company total by payout Friday. Each staff member's weekly amounts sum to their monthly target.</CardDescription></CardHeader>
          <CardContent className="flex flex-col gap-4">
            {weekTotals.map((week) => <div key={week.date} className="flex flex-col gap-1">
              <div className="flex justify-between gap-2 text-sm"><span>{week.date}</span><strong>{money(week.amount)}</strong></div>
              <div className="h-2 overflow-hidden rounded-full bg-muted" role="img" aria-label={`${week.date}: ${money(week.amount)} planned`}>
                <div className="h-full rounded-full bg-primary transition-all duration-500" style={{ width: `${Math.max(0, week.amount / maxWeek * 100)}%` }} />
              </div>
            </div>)}
            <div className="border-t pt-3 text-sm"><strong>Total: {money(weekTotals.reduce((sum, week) => sum + week.amount, 0))}</strong></div>
            <p className="text-muted-foreground text-xs">Targets too small to vary are omitted from this draft chart and flagged in the roster.</p>
          </CardContent>
        </Card>
      </div>
    </>}
    <Dialog open={editing !== null} onOpenChange={(open) => { if (!open) setEditing(null); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>Monthly transport target</DialogTitle></DialogHeader>
        <p className="text-muted-foreground text-sm">{editing?.name} · effective {month}. A revised amount creates a new history entry.</p>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="transport-amount">Monthly amount (GHS)</FieldLabel>
            <Input id="transport-amount" inputMode="decimal" value={cedis} onChange={(event) => setCedis(event.target.value)} placeholder="e.g. 600.00" />
            <FieldDescription>Enter 0.00 to suspend the target. An empty target stays unset.</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="transport-reason">Reason for revision</FieldLabel>
            <Input id="transport-reason" value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} placeholder="Required when changing an existing month" />
          </Field>
        </FieldGroup>
        {selectedHistory.length > 0 && <div className="max-h-36 overflow-y-auto border-t pt-2 text-sm">
          <strong>Target history</strong>
          {selectedHistory.map((item) => <p key={item.id} className="text-muted-foreground">
            {item.effective_month.slice(0, 7)} · v{item.version} · {money(Number(item.amount_pesewas))} · {new Date(item.created_at).toLocaleDateString("en-GB")}
            {item.reason ? ` · ${item.reason}` : ""}
          </p>)}
        </div>}
        {save.error && <p role="alert" className="text-destructive text-sm">{String(save.error)}</p>}
        <DialogFooter><Button variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
          <Button disabled={save.isPending || !cedis.trim()} onClick={() => save.mutate()}>
            {save.isPending ? "Saving…" : "Save target"}
          </Button></DialogFooter>
      </DialogContent>
    </Dialog>
  </section>;
}

