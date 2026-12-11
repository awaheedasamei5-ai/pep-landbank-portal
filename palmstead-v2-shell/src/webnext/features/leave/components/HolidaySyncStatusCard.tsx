"use client";

import { CalendarCheck2, ExternalLink, RefreshCw } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireSupabase } from "@/lib/supabase.client";
import { useSessionStore } from "../../../auth/useSessionStore";
import { fmtLongDate } from "../../../shared/lib/format";
import { leavePlanningDay } from "../lib/leavePlanningDates";

const officialUrl = /^https:\/\/mint\.gov\.gh\/(documents|media\/press-releases)\/[a-z0-9-]+$/;
const timestamp = z.string().refine((value) => Number.isFinite(Date.parse(value)));
const snapshot = z.object({
  activation_enabled: z.boolean(),
  checked_years: z.array(z.object({
    year: z.number().int(),
    status: z.enum(["not_checked", "unavailable", "verified"]),
    last_checked_at: timestamp.nullable(),
    last_verified_at: timestamp.nullable(),
    check_due: z.boolean(),
  })).length(2).refine(([first, next]) => first.year + 1 === next.year),
  awaiting_review: z.number().int().nonnegative(),
  staged: z.number().int().nonnegative(),
  items: z.array(z.object({
    name: z.string().min(1).max(120),
    observed_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    source_url: z.string().regex(officialUrl),
    status: z.enum(["review", "staged"]),
    reason: z.string().nullable(),
  })).max(12),
}).refine((data) => data.items.length === Math.min(12, data.awaiting_review + data.staged));

const ghanaTime = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Accra",
});
function timeLabel(value: string | null) {
  return value ? ghanaTime.format(new Date(value)) + " GMT" : "Not yet";
}

export function HolidaySyncStatusCard() {
  const profile = useSessionStore((s) => s.profile);
  const isManager = Boolean(profile?.key && profile.role === "manager");
  const year = leavePlanningDay().slice(0, 4);
  const query = useQuery({
    queryKey: ["leave", "holiday-sync", profile?.key, year],
    enabled: isManager,
    queryFn: async ({ signal }) => {
      const { data, error } = await requireSupabase().rpc("get_ghana_holiday_sync_status").abortSignal(signal);
      if (error) throw error;
      return snapshot.parse(data);
    },
    retry: false,
    staleTime: 45_000,
  });
  if (!isManager) return null;
  const verified = query.isSuccess && !query.isPaused ? query.data : undefined;
  return (
    <Card className="mb-6">
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <CardTitle role="heading" aria-level={2} className="flex items-center gap-2">
              <CalendarCheck2 className="size-4 text-primary" aria-hidden="true" /> Ghana holiday sync
            </CardTitle>
            <CardDescription className="mt-1">Official holiday notices for Leave, Attendance, and Site Visits.</CardDescription>
          </div>
          {verified && <Badge variant={verified.activation_enabled ? "outline" : "secondary"}>
            {verified.activation_enabled ? "Automatic updates enabled" : "Automatic updates paused"}
          </Badge>}
        </div>
      </CardHeader>
      <CardContent className="grid gap-4" aria-busy={query.isFetching}>
        {query.isPending && !query.isPaused && <p role="status" className="text-sm">Checking holiday sync status…</p>}
        {(query.isError || query.isPaused) && (
          <div role="alert" className="flex flex-wrap items-center gap-3">
            <p className="text-sm">Sync status is unavailable. This check does not change configured dates.</p>
            <Button variant="outline" size="sm" disabled={query.isFetching || query.isPaused} onClick={() => void query.refetch()}>
              <RefreshCw aria-hidden="true" /> Retry status
            </Button>
          </div>
        )}
        {verified && <>
          <div className="grid gap-3 sm:grid-cols-2">
            {verified.checked_years.map((entry) => <section key={entry.year} aria-label={String(entry.year)} className="rounded-lg border p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">{entry.year}</h3>
                <Badge variant="outline">{entry.status === "not_checked" ? "Not checked yet"
                  : entry.status === "unavailable" ? "Source unavailable"
                    : entry.check_due ? "Check overdue" : "Evidence verified"}</Badge>
              </div>
              <dl className="mt-2 grid gap-1 text-xs text-muted-foreground">
                <div><dt className="inline">Last check: </dt><dd className="inline">{timeLabel(entry.last_checked_at)}</dd></div>
                <div><dt className="inline">Last verified: </dt><dd className="inline">{timeLabel(entry.last_verified_at)}</dd></div>
              </dl>
              {entry.status === "unavailable" && <p className="mt-2 text-xs">Previously verified dates are kept.</p>}
            </section>)}
          </div>
          <p className="text-xs text-muted-foreground">Verified notices may not cover every holiday. Company closures stay separate from the official source.</p>
          <div className="grid gap-2">
            <h3 className="text-sm font-semibold">Dates not applied by the sync</h3>
            <p className="text-xs text-muted-foreground">{verified.awaiting_review} need review · {verified.staged} staged</p>
            {verified.items.length === 0 && <p className="text-sm text-muted-foreground">No staged or review dates to show.</p>}
            <ul className="grid gap-2">
              {verified.items.map((entry) => <li key={entry.source_url + entry.observed_date + entry.name} className="rounded-lg border px-3 py-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-medium">{entry.name} · {fmtLongDate(entry.observed_date)}</p>
                  <Badge variant={entry.status === "review" ? "outline" : "secondary"}>{entry.status === "review" ? "Needs review" : "Staged"}</Badge>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">{entry.reason ?? "Verified evidence, not yet applied by the sync."}</p>
                <a href={entry.source_url} target="_blank" rel="noreferrer noopener" className="mt-1 inline-flex items-center gap-1 text-xs text-primary underline">
                  Ministry source <ExternalLink className="size-3" aria-hidden="true" />
                </a>
              </li>)}
            </ul>
            {verified.awaiting_review + verified.staged > verified.items.length && <p className="text-xs text-muted-foreground">Showing the first {verified.items.length} dates.</p>}
          </div>
        </>}
      </CardContent>
    </Card>
  );
}
