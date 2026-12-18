"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowLeft, CalendarPlus, Clock3 } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useSessionStore } from "../../../auth/useSessionStore";
import { leavePlanningDay } from "../lib/leavePlanningDates";
import { useConfig } from "../../manager/hooks/useConfigSettings";
import { LeavePlanExport } from "../components/LeavePlanExport";
import { LeaveBalanceCard } from "../components/LeaveBalanceCard";
import { PlannedLeaveRow } from "../components/LeaveRequestRow";
import { useLeaveRequests } from "../hooks/useLeaveRequests";
import { leaveDaysConfirmedUsed, leaveDaysRemaining, leaveDaysReserved } from "../lib/leaveLogic";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function LeavePlanScreen() {
  const now = leavePlanningDay();
  const currentYear = Number(now.slice(0, 4));
  const requestedYear = useSearchParams().get("year");
  if (requestedYear && /^\d{4}$/.test(requestedYear) && Number(requestedYear) >= 1900 && Number(requestedYear) < currentYear) {
    return (
      <div className="min-w-0 space-y-5">
        <Button asChild variant="ghost" size="sm"><Link href="/dashboard/leave"><ArrowLeft />Leave dashboard</Link></Button>
        <PageHeader title={`${requestedYear} leave history`}
          description={`Planning for ${requestedYear} has ended. Your saved requests and letters are still in My Requests.`} />
        <div className="flex flex-wrap gap-2">
          <Button asChild><Link href={`/dashboard/leave/requests?year=${requestedYear}`}>View ${requestedYear} requests</Link></Button>
          <Button asChild variant="outline"><Link href={`/dashboard/leave/plan?year=${currentYear}`}>Go to ${currentYear} planning</Link></Button>
        </div>
      </div>
    );
  }
  const nextYear = requestedYear === String(currentYear + 1);
  return <ActiveLeavePlan now={now} currentYear={currentYear} nextYear={nextYear} />;
}

function ActiveLeavePlan({ now, currentYear, nextYear }: { now: string; currentYear: number; nextYear: boolean }) {
  const profile = useSessionStore((s) => s.profile);
  const { data: config } = useConfig();
  const requests = useLeaveRequests();
  const key = profile?.key ?? "";
  const year = currentYear + Number(nextYear);
  const month = nextYear ? 0 : Number(now.slice(5, 7)) - 1;
  const unavailable = requests.isError || requests.isPaused;
  const verified = requests.isSuccess && !unavailable;
  const all = verified ? requests.data : [];
  const planned = all.filter((r) => r.agentKey === key && r.year === year && r.status === "planned")
    .toSorted((a, b) => (a.dates[0] ?? "").localeCompare(b.dates[0] ?? ""));
  const sent = all.filter((r) => r.agentKey === key && r.year === year && r.status === "pending").length;
  const monthCounts = MONTHS.map((_, i) => planned.flatMap((r) => r.dates).filter((d) => Number(d.slice(5, 7)) === i + 1).length);
  const formLink = (m: number) => `/dashboard/leave/requests/new?intent=plan&month=${m}&year=${year}`;

  return (
    <div className="min-w-0 space-y-5">
      <Button asChild variant="ghost" size="sm"><Link href="/dashboard/leave"><ArrowLeft />Leave dashboard</Link></Button>
      <PageHeader title={`${year} annual leave plan`}
        description="Reserve the working days you expect to take off. Add separate blocks for trips or breaks that need different review dates."
        action={<div className="flex flex-wrap gap-2"><LeavePlanExport year={year} /><Button asChild><Link href={formLink(month)}><CalendarPlus />Add planned leave</Link></Button></div>} />
      <div className="flex flex-wrap items-center gap-2" aria-label="Planning year">
        {[currentYear, currentYear + 1].map((y) => (
          <Button variant={year === y ? "default" : "outline"} asChild key={y}>
            <Link aria-current={y === year ? "page" : undefined} href={`/dashboard/leave/plan?year=${y}`}>{y}</Link>
          </Button>
        ))}
      </div>
      <div className="flex flex-wrap items-start gap-3 rounded-xl border border-blue-300/50 bg-blue-500/5 p-4 text-sm">
        <Clock3 className="mt-0.5 size-4 shrink-0 text-blue-600" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="font-medium">Management reviews your plan before leave starts</p>
          <p className="mt-1 text-muted-foreground">Save each block at least seven calendar days ahead so Palmstead can send it and its letter with a full week’s notice. You can plan early-January leave in December by choosing the next year. A planned or pending request is not approved leave.</p>
        </div>
      </div>
      {unavailable && <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border p-3 text-sm">
        Your leave plan could not be verified. <Button size="sm" variant="outline" disabled={requests.isFetching || requests.isPaused} onClick={() => void requests.refetch()}>Retry plan</Button>
      </div>}
      <div className="grid min-w-0 gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <div className="grid min-w-0 content-start gap-5">
          {verified && config && <LeaveBalanceCard total={config.leaveTotalDays} reserved={leaveDaysReserved(all, key, year)}
            remaining={leaveDaysRemaining(config, all, key, year)} confirmedUsed={leaveDaysConfirmedUsed(all, key, year, now)} />}
          <Card>
            <CardHeader><CardTitle>Choose a month</CardTitle></CardHeader>
            <CardContent className="grid grid-cols-3 gap-2 sm:grid-cols-4">
              {MONTHS.map((name, i) => (
                <Link key={name} href={formLink(i)} className="rounded-lg border px-2 py-2.5 text-center text-sm hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring">
                  <span className="block font-medium">{name}</span>
                  {verified && monthCounts[i] > 0 && <span className="text-xs text-muted-foreground">{monthCounts[i]} planned</span>}
                </Link>
              ))}
            </CardContent>
          </Card>
        </div>
        <Card>
          <CardHeader>
            <CardTitle>Planned blocks</CardTitle>
            {verified && sent > 0 && <Link href={`/dashboard/leave/requests?year=${year}&status=pending`} className="text-sm text-primary underline">{sent} awaiting Management</Link>}
          </CardHeader>
          <CardContent className="grid gap-3">
            {!verified && !unavailable && <p role="status" className="text-sm text-muted-foreground">Loading planned leave…</p>}
            {verified && !planned.length && <p className="text-sm text-muted-foreground">No blocks planned for {year} yet. Choose a month to get started.</p>}
            {planned.map((r) => <PlannedLeaveRow key={r.id} request={r} />)}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
