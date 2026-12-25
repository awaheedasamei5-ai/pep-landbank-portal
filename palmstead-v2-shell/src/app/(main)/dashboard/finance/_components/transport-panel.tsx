"use client";

import { useMemo, useState } from "react";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarDays, Download, Pencil, ShieldCheck } from "lucide-react";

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
import { TransportSettlementPanel } from "./transport-settlement-panel";
import { buildTransportCsv, previousTransportMonth } from "./transport-export";
import type { TransportPayee } from "./transport-instruction";
import type { TransportPdfInput, TransportPdfRow } from "./transport-pdf";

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
type TransportRun = {
  id: string; month: string; version: number; status: "draft" | "submitted" | "approved" | "rejected";
  total_pesewas: number; staff_count: number; week_count: number; created_by: string;
  created_at: string; submitted_at: string | null; reviewed_by: string | null;
  reviewed_at: string | null; review_note: string;
};
type Allocation = { id: string; profile_id: string; payout_date: string; amount_pesewas: number };
type RunEvent = { id: string; from_status: string | null; to_status: string; actor_id: string; note: string; created_at: string };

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

async function loadRun(month: string): Promise<{ run: TransportRun | null; allocations: Allocation[]; events: RunEvent[]; actor: string; names: Record<string, string> }> {
  const client = requireSupabase();
  const user = await client.auth.getUser();
  if (!user.data.user) throw new Error("Sign in to review transportation schedules.");
  const { data: runs, error } = await client.from("finance_transport_runs").select("*")
    .eq("month", `${month}-01`).order("version", { ascending: false }).limit(1);
  if (error) throw error;
  const run = (runs?.[0] ?? null) as TransportRun | null;
  if (!run) return { run: null, allocations: [], events: [], actor: user.data.user.id, names: {} };
  const [allocations, events] = await Promise.all([
    client.from("finance_transport_allocations").select("id,profile_id,payout_date,amount_pesewas")
      .eq("run_id", run.id).order("payout_date"),
    client.from("finance_transport_run_events").select("id,from_status,to_status,actor_id,note,created_at")
      .eq("run_id", run.id).order("created_at"),
  ]);
  if (allocations.error) throw allocations.error;
  if (events.error) throw events.error;
  const ids = [...new Set([run.created_by, run.reviewed_by,
    ...(allocations.data ?? []).map((item) => item.profile_id),
    ...(events.data ?? []).map((item) => item.actor_id)].filter((id): id is string => !!id))];
  const profiles = await client.from("profiles").select("id,name").in("id", ids);
  if (profiles.error) throw profiles.error;
  const names = Object.fromEntries((profiles.data ?? []).map((profile) => [profile.id, profile.name as string]));
  return { run, allocations: (allocations.data ?? []) as Allocation[],
    events: (events.data ?? []) as RunEvent[], actor: user.data.user.id, names };
}

export function TransportPanel() {
  const [month, setMonth] = useState(currentMonth);
  const [editing, setEditing] = useState<Staff | null>(null);
  const [cedis, setCedis] = useState("");
  const [reason, setReason] = useState("");
  const [notice, setNotice] = useState("");
  const [reviewNote, setReviewNote] = useState("");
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
  const runQuery = useQuery({
    queryKey: ["finance-transport-run", month],
    queryFn: () => loadRun(month),
    enabled: access.data === true,
  });
  const mySchedule = useQuery({
    queryKey: ["finance-my-transport", month],
    queryFn: async () => {
      const client = requireSupabase();
      const { data, error } = await client.rpc("finance_my_transport_reconciliation", { p_month: `${month}-01` });
      if (error) throw error;
      const user = await client.auth.getUser();
      if (!user.data.user) throw new Error("Sign in to view your schedule.");
      const profile = await client.from("profiles").select("name").eq("id", user.data.user.id).single();
      if (profile.error) throw profile.error;
      return { name: profile.data.name as string, weeks: (data ?? []) as Array<{
        payout_date: string; amount_pesewas: number; paid_pesewas: number;
      }> };
    },
    enabled: access.data === false,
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
  const priorMonth = /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? previousTransportMonth(month) : "";
  const previousTargets = Object.fromEntries(rows.map((row) => [row.staff.id,
    transport.data?.targets.find((item) => item.profile_id === row.staff.id && item.effective_month <= `${priorMonth}-01`)?.amount_pesewas ?? null])) as Record<string, number | null>;
  const previousConfigured = Object.values(previousTargets).filter((value) => value !== null).length;
  const previousPlanned = Object.values(previousTargets).reduce<number>((sum, value) => sum + Number(value ?? 0), 0);
  const weekTotals = dates.map((date, index) => ({
    date, amount: rows.reduce((sum, row) => sum + (row.weeks[index]?.amountPesewas ?? 0), 0),
  }));
  const maxWeek = Math.max(1, ...weekTotals.map((week) => week.amount));
  const selectedHistory = (transport.data?.targets ?? []).filter((item) => item.profile_id === editing?.id);
  const activeRun = runQuery.data?.run ?? null;
  const canCreate = !runQuery.isLoading && !runQuery.error && rows.length > 0 && configured === rows.length && !rows.some((row) => row.warning)
    && (!activeRun || activeRun.status === "rejected");
  const createRun = useMutation({
    mutationFn: async () => {
      if (!canCreate) throw new Error("Set valid targets for every active staff member first.");
      const allocations = rows.flatMap((row) => row.weeks.map((week) => ({
        profile_id: row.staff.id, payout_date: week.date, amount_pesewas: week.amountPesewas,
      })));
      const { error } = await requireSupabase().rpc("finance_create_transport_run", {
        p_month: `${month}-01`, p_allocations: allocations,
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      setNotice("Schedule draft saved. A separate reviewer must approve it before it can be issued.");
      await queryClient.invalidateQueries({ queryKey: ["finance-transport-run", month] });
    },
  });
  const advanceRun = useMutation({
    mutationFn: async (action: "submit" | "approve" | "reject") => {
      if (!activeRun) throw new Error("Choose a saved schedule.");
      const { error } = await requireSupabase().rpc("finance_advance_transport_run", {
        p_run_id: activeRun.id, p_action: action, p_note: reviewNote.trim(),
      });
      if (error) throw error;
      return action;
    },
    onSuccess: async (action) => {
      setReviewNote("");
      setNotice(`Schedule ${action === "submit" ? "submitted for independent review" : action === "approve" ? "approved and issued" : "rejected for revision"}. No payment was made.`);
      await queryClient.invalidateQueries({ queryKey: ["finance-transport-run", month] });
    },
  });
  async function prepareManagerReport(): Promise<{ report: TransportPdfInput; previous: Record<string, number | null> }> {
      const saved = runQuery.data?.run;
      if (!transport.data || !runQuery.data || runQuery.error) throw new Error("Wait for the transport schedule to finish loading, then try again.");
      if (!dates.length) throw new Error("Choose a valid transport month.");
      const runData = runQuery.data;
      const reportDates = saved
        ? [...new Set(runData.allocations.map((item) => item.payout_date))].sort()
        : dates;
      const reportRows: TransportPdfRow[] = saved
        ? [...new Set(runData.allocations.map((item) => item.profile_id))].map((profileId) => {
          const amounts = reportDates.map((date) => Number(runData.allocations.find((item) =>
            item.profile_id === profileId && item.payout_date === date)?.amount_pesewas ?? 0));
          return { profileId, name: runData.names[profileId] ?? `Staff ${profileId.slice(0, 8)}`,
            targetPesewas: amounts.reduce((sum, amount) => sum + amount, 0), weeklyPesewas: amounts };
        }).sort((a, b) => a.name.localeCompare(b.name))
        : rows.map((row) => ({ profileId: row.staff.id, name: row.staff.name,
          targetPesewas: row.target ? Number(row.target.amount_pesewas) : null,
          weeklyPesewas: dates.map((_, index) => row.weeks[index]?.amountPesewas ?? 0),
          exception: row.warning }));
      if (saved?.status === "approved") {
        const client = requireSupabase();
        const allocationIds = runData.allocations.map((item) => item.id);
        if (!allocationIds.length) throw new Error("The approved schedule has no allocations.");
        const payments = await client.from("finance_transport_payments")
          .select("id,allocation_id,amount_pesewas").in("allocation_id", allocationIds);
        if (payments.error) throw payments.error;
        const paymentIds = (payments.data ?? []).map((item) => item.id);
        const reversals = paymentIds.length ? await client.from("finance_transport_payment_reversals")
          .select("payment_id").in("payment_id", paymentIds) : null;
        if (reversals?.error) throw reversals.error;
        const reversed = new Set((reversals?.data ?? []).map((item) => item.payment_id));
        const paidByAllocation = new Map<string, number>();
        for (const payment of payments.data ?? []) {
          if (!reversed.has(payment.id)) paidByAllocation.set(payment.allocation_id,
            (paidByAllocation.get(payment.allocation_id) ?? 0) + Number(payment.amount_pesewas));
        }
        for (const row of reportRows) {
          if (!row.profileId) continue;
          row.paidWeeklyPesewas = reportDates.map((date) => {
            const allocation = runData.allocations.find((item) => item.profile_id === row.profileId && item.payout_date === date);
            return allocation ? paidByAllocation.get(allocation.id) ?? 0 : 0;
          });
        }
      }
      const previous = Object.fromEntries(reportRows.map((row) => [row.profileId ?? "", row.profileId
        ? transport.data.targets.find((item) => item.profile_id === row.profileId && item.effective_month <= `${priorMonth}-01`)?.amount_pesewas ?? null
        : null])) as Record<string, number | null>;
      const priorValues = Object.values(previous);
      const report: TransportPdfInput = { month, dates: reportDates, rows: reportRows, status: saved?.status ?? "planning",
        reference: saved?.id, generatedBy: runData.names[runData.actor] ?? rows.find((row) => row.staff.id === runData.actor)?.staff.name ?? "Finance",
        scope: "management", comparison: { month: priorMonth, totalPesewas: priorValues.reduce<number>((sum, value) => sum + Number(value ?? 0), 0),
          configured: priorValues.filter((value) => value !== null).length, roster: reportRows.length },
        events: runData.events.map((event) => ({
          at: event.created_at,
          actor: runData.names[event.actor_id] ?? "Finance reviewer",
          action: event.to_status, note: event.note,
        })) };
      return { report, previous };
  }
  async function downloadReport() {
    try {
      const { buildTransportPdf } = await import("./transport-pdf");
      if (!access.data) {
        const weeks = mySchedule.data?.weeks ?? [];
        if (!weeks.length) return;
        buildTransportPdf({ month, dates: weeks.map((week) => week.payout_date),
          rows: [{ name: mySchedule.data?.name || "Staff member",
            targetPesewas: weeks.reduce((sum, week) => sum + Number(week.amount_pesewas), 0),
            weeklyPesewas: weeks.map((week) => Number(week.amount_pesewas)),
            paidWeeklyPesewas: weeks.map((week) => Number(week.paid_pesewas)) }],
          status: "approved", generatedBy: mySchedule.data?.name || "Staff member", scope: "staff" })
          .save(`Transport-statement-${month}.pdf`);
        return;
      }
      const { report } = await prepareManagerReport();
      buildTransportPdf(report).save(`Transportation-control-${month}.pdf`);
    } catch (error) {
      setNotice(`Could not create the transport PDF: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  async function downloadCsv() {
    try {
      if (!access.data) return;
      const { report, previous } = await prepareManagerReport();
      const content = buildTransportCsv(report, previous);
      const url = URL.createObjectURL(new Blob([content], { type: "text/csv;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `Transportation-control-${month}.csv`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      setNotice(`Could not create the transport CSV: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  async function downloadPaymentPreparation() {
    try {
      if (!access.data || activeRun?.status !== "approved" || !transport.data) return;
      const { report } = await prepareManagerReport();
      const result = await requireSupabase().from("payroll_staff")
        .select("profile_key,bank_name,bank_account_number").eq("active", true);
      if (result.error) throw result.error;
      const byKey = new Map((result.data ?? []).map((payee) => [payee.profile_key, payee as TransportPayee]));
      const payees = Object.fromEntries(transport.data.staff.map((staff) => [staff.id, byKey.get(staff.agent_key)]));
      const { buildTransportInstructionPdf } = await import("./transport-instruction-pdf");
      buildTransportInstructionPdf(report, payees).save(`Transportation-payment-preparation-${month}.pdf`);
    } catch (error) {
      setNotice(`Could not create the payment preparation PDF: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  if (access.isLoading) return <p role="status">Checking transportation access…</p>;
  if (access.error) return <p role="alert">Transportation access could not be checked. Try reloading this page.</p>;
  if (!access.data) return <section className="space-y-4" aria-label="My transportation">
    <div><h2 className="text-2xl font-semibold">My transportation</h2><p className="text-muted-foreground text-sm">Only your approved schedule is shown here. A scheduled amount does not mean it has been paid.</p></div>
    <Field className="max-w-44"><FieldLabel htmlFor="my-transport-month">Month</FieldLabel>
      <Input id="my-transport-month" type="month" min="2020-01" value={month} onChange={(event) => setMonth(event.target.value)} /></Field>
    {mySchedule.isLoading && <p role="status">Checking your issued schedule…</p>}
    {mySchedule.error && <p role="alert" className="text-destructive">Could not load your schedule. Please reload.</p>}
    {mySchedule.data?.weeks.length === 0 && <Alert><AlertTitle>No issued schedule</AlertTitle><AlertDescription>Management has not approved a transportation schedule for this month.</AlertDescription></Alert>}
    {!!mySchedule.data?.weeks.length && <Card><CardHeader><CardTitle>Approved weekly schedule</CardTitle><CardDescription>These are planned amounts, not payment confirmations.</CardDescription></CardHeader>
      <CardContent><div className="space-y-2">{mySchedule.data.weeks.map((week) => <div key={week.payout_date} className="flex flex-wrap justify-between gap-3 border-b py-2 text-sm"><span>{week.payout_date}</span><span className="text-right"><strong>{money(Number(week.amount_pesewas))} scheduled</strong><br /><span className="text-muted-foreground">{money(Number(week.paid_pesewas))} recorded paid</span></span></div>)}</div>
        <p className="pt-4 font-semibold">Monthly total: {money(mySchedule.data.weeks.reduce((sum, week) => sum + Number(week.amount_pesewas), 0))}</p>
        <p className="text-sm text-muted-foreground">Recorded paid: {money(mySchedule.data.weeks.reduce((sum, week) => sum + Number(week.paid_pesewas), 0))}. Contact Finance if an external payment is missing.</p>
        <Button className="mt-3" variant="outline" onClick={downloadReport}><Download data-icon="inline-start" /> Download my statement</Button>
      </CardContent></Card>}
  </section>;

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
      {priorMonth && <p className="text-muted-foreground text-sm">Compared with {priorMonth} for the current roster: {money(previousPlanned)} across {previousConfigured}/{rows.length} targets. Change in planned total: {planned >= previousPlanned ? "+" : "−"}{money(Math.abs(planned - previousPlanned))}.</p>}
      <div className="flex flex-wrap gap-2"><Button variant="outline" disabled={runQuery.isLoading || !!runQuery.error || !dates.length} onClick={downloadReport}><Download data-icon="inline-start" /> Download transport report</Button>
        <Button variant="outline" disabled={runQuery.isLoading || !!runQuery.error || !dates.length} onClick={downloadCsv}><Download data-icon="inline-start" /> Export CSV</Button>
        {activeRun?.status === "approved" && <Button variant="outline" onClick={downloadPaymentPreparation}><Download data-icon="inline-start" /> Payment preparation PDF</Button>}
        <span className="self-center text-muted-foreground text-xs">Exports distinguish planning from an approved schedule and recorded payments. Neither is a bank receipt.</span></div>
      <Card><CardHeader><CardTitle className="flex items-center gap-2"><ShieldCheck className="size-5" /> Schedule review</CardTitle>
        <CardDescription>Save a draft, submit it, then have another authorized finance reviewer approve it. Approval issues the schedule; payment remains a separate future step.</CardDescription></CardHeader>
        <CardContent className="space-y-3">
          {runQuery.isLoading && <p role="status">Loading schedule review…</p>}
          {runQuery.error && <p role="alert" className="text-destructive">Could not load the saved schedule. Please reload.</p>}
          {!activeRun && <p className="text-muted-foreground text-sm">No saved schedule for {month}.</p>}
          {activeRun && <div className="space-y-2 text-sm">
            <p><Badge variant="outline">Version {activeRun.version} · {activeRun.status}</Badge> <strong>{money(Number(activeRun.total_pesewas))}</strong> across {activeRun.staff_count} staff and {activeRun.week_count} Fridays.</p>
            <p className="text-muted-foreground">Created {new Date(activeRun.created_at).toLocaleString("en-GB")} by {transport.data.staff.find((staff) => staff.id === activeRun.created_by)?.name ?? "Finance reviewer"}.</p>
            {activeRun.reviewed_at && <p className="text-muted-foreground">Reviewed {new Date(activeRun.reviewed_at).toLocaleString("en-GB")}: {activeRun.review_note || activeRun.status}.</p>}
            <details><summary className="cursor-pointer">Review weekly allocations</summary><div className="mt-2 max-h-60 overflow-auto rounded-md border p-3">
              {activeRun && runQuery.data?.allocations.map((item, index) => <p key={`${item.profile_id}-${item.payout_date}`} className={index ? "border-t py-1" : "py-1"}>
                {transport.data.staff.find((staff) => staff.id === item.profile_id)?.name ?? "Staff"} · {item.payout_date} · {money(Number(item.amount_pesewas))}</p>)}</div></details>
            <details><summary className="cursor-pointer">Approval history</summary><div className="mt-2 space-y-1 text-muted-foreground">
              {runQuery.data?.events.map((event) => <p key={event.id}>{new Date(event.created_at).toLocaleString("en-GB")} · {event.to_status} · {transport.data.staff.find((staff) => staff.id === event.actor_id)?.name ?? "Finance reviewer"}{event.note ? ` · ${event.note}` : ""}</p>)}</div></details>
          </div>}
          {canCreate && <Button disabled={createRun.isPending} onClick={() => createRun.mutate()}>Save this schedule as draft</Button>}
          {activeRun?.status === "draft" && activeRun.created_by === runQuery.data?.actor && <Button disabled={advanceRun.isPending} onClick={() => advanceRun.mutate("submit")}>Submit for review</Button>}
          {activeRun?.status === "submitted" && activeRun.created_by !== runQuery.data?.actor && <Button disabled={advanceRun.isPending} onClick={() => advanceRun.mutate("approve")}>Approve and issue schedule</Button>}
          {activeRun?.status === "submitted" && activeRun.created_by === runQuery.data?.actor && <p className="text-muted-foreground text-sm">Waiting for another authorized finance reviewer. Assign a finance head or payroll administrator in Accounting Settings if needed.</p>}
          {activeRun && (activeRun.status === "draft" || activeRun.status === "submitted") && <div className="flex flex-wrap items-end gap-2">
            <Field className="max-w-sm"><FieldLabel htmlFor="transport-review-note">Reason to reject</FieldLabel><Input id="transport-review-note" maxLength={1000} value={reviewNote} onChange={(event) => setReviewNote(event.target.value)} placeholder="Explain the revision needed" /></Field>
            <Button variant="outline" disabled={advanceRun.isPending || reviewNote.trim().length < 8} onClick={() => advanceRun.mutate("reject")}>Reject draft</Button>
          </div>}
          {(createRun.error || advanceRun.error) && <p role="alert" className="text-destructive text-sm">{String(createRun.error ?? advanceRun.error)}</p>}
          {!canCreate && !activeRun && <p className="text-muted-foreground text-sm">Set a valid target for every active staff member before saving a schedule.</p>}
        </CardContent>
      </Card>
      {activeRun?.status === "approved" && runQuery.data && <TransportSettlementPanel
        month={month} run={activeRun} actor={runQuery.data.actor}
        allocations={runQuery.data.allocations} names={runQuery.data.names} />}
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
