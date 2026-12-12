"use client";

import Link from "next/link";

import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ClipboardCheck, RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireSupabase } from "@/lib/supabase.client";
import { useSessionStore } from "@/webnext/auth/useSessionStore";

import { parseManagementPlanStreaks } from "./plan-streak-data";

const dayFormatter = new Intl.DateTimeFormat("en-GH", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "Africa/Accra",
});
const clockFormatter = new Intl.DateTimeFormat("en-GH", {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "Africa/Accra",
});
const formatDay = (day: string) => dayFormatter.format(new Date(day + "T00:00:00Z"));

export function ManagementPlanStreaks() {
  const profile = useSessionStore((state) => state.profile);
  const canRead = profile?.role === "manager" && profile.active === true;
  const query = useQuery({
    queryKey: ["management-confirmed-plan-streaks", profile?.key],
    enabled: canRead,
    staleTime: 0,
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) => {
      const { data, error } = await requireSupabase().rpc("read_management_confirmed_plan_streaks").abortSignal(signal);
      if (error) throw error;
      return parseManagementPlanStreaks(data);
    },
  });
  if (!canRead) return <p className="p-4">Management access is required to view team plan streaks.</p>;

  const data = !query.isError && !query.isPaused ? query.data : undefined;
  const names = new Map(data?.staff.map((staff) => [staff.id, staff.name]));

  return (
    <div className="flex min-w-0 flex-col gap-5 pb-8">
      <Button asChild size="sm" variant="ghost" className="self-start">
        <Link href="/dashboard/pipeline/daily-reports">
          <ArrowLeft /> Back to daily reports
        </Link>
      </Button>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <ClipboardCheck aria-hidden="true" size={22} />
            <h1 className="font-semibold text-2xl">Confirmed plan streaks</h1>
          </div>
          <p className="mt-1 text-muted-foreground text-sm">
            Verified daily plan submissions for active staff with Operations access, in Ghana time.
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={query.isFetching && !query.isPaused}
          onClick={() => void query.refetch()}
        >
          <RefreshCw /> {query.isFetching && !query.isPaused ? "Checking…" : "Refresh"}
        </Button>
      </header>
      {!data ? (
        <Card>
          <CardContent className="text-sm">
            {query.isError || query.isPaused ? (
              <p role="alert">Could not verify team plan submissions. Select Refresh to try again.</p>
            ) : (
              <p role="status">Checking confirmed plan submissions…</p>
            )}
          </CardContent>
        </Card>
      ) : (
        <>
          <Card>
            <CardHeader>
              <CardTitle>Latest verified runs</CardTitle>
              <CardDescription>
                {formatDay(data.windowStart)} through {formatDay(data.day)}. Recorded holidays, weekends and approved
                leave are skipped. Unconfirmed days are not marked missed. These are not completion scores or streak
                rewards.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {data.staff.length === 0 ? (
                <p className="text-muted-foreground text-sm">No eligible active staff.</p>
              ) : (
                <ul className="divide-y divide-border">
                  {data.staff.map((staff) => (
                    <li key={staff.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3">
                      <span className="min-w-0 break-words font-medium text-sm">{staff.name}</span>
                      {staff.start && staff.latest ? (
                        <div className="text-sm">
                          <strong className="tabular-nums">
                            {staff.run} {staff.run === 1 ? "workday" : "workdays"}
                          </strong>
                          <span className="ml-2 text-muted-foreground text-xs">
                            {staff.start === staff.latest
                              ? formatDay(staff.latest)
                              : `${formatDay(staff.start)} to ${formatDay(staff.latest)}`}
                          </span>
                        </div>
                      ) : (
                        <span className="text-muted-foreground text-sm">No confirmed plan in this window</span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Recent confirmed submissions</CardTitle>
              <CardDescription>
                {formatDay(data.recentStart)} through {formatDay(data.day)} · Ghana time
              </CardDescription>
            </CardHeader>
            <CardContent>
              {data.submissions.length === 0 ? (
                <p className="text-muted-foreground text-sm">No confirmed submissions in this period.</p>
              ) : (
                <ul className="divide-y divide-border">
                  {data.submissions.map((receipt) => (
                    <li
                      key={receipt.id + receipt.workDay}
                      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3 text-sm"
                    >
                      <div className="min-w-0">
                        <p className="break-words font-medium">{names.get(receipt.id)}</p>
                        <p className="text-muted-foreground text-xs">{formatDay(receipt.workDay)} workday</p>
                      </div>
                      <p className="tabular-nums">
                        {receipt.taskCount} planned {receipt.taskCount === 1 ? "task" : "tasks"}
                        <span className="ml-2 text-muted-foreground text-xs">
                          Submitted{" "}
                          <time dateTime={receipt.submittedAt}>
                            {clockFormatter.format(new Date(receipt.submittedAt))}
                          </time>
                        </span>
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
