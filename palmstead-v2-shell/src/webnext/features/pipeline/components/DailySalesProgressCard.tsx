"use client";

import Link from "next/link";
import { ArrowUpRight, Phone, Target } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useGhanaAttendanceDay } from "../../attendance/hooks/useGhanaAttendanceDay";
import type { ActivityLogEntry, Lead } from "../../../types/domain";
import { DAILY_LEAD_GOAL, dailySalesProgress } from "../lib/dailySalesProgress";

const dayLabel = new Intl.DateTimeFormat("en-GH", {
  timeZone: "Africa/Accra", weekday: "short", day: "numeric", month: "short",
});

export function DailySalesProgressCard({
  staffKey,
  manager,
  leads,
  activity,
  state,
}: {
  staffKey?: string;
  manager: boolean;
  leads: readonly Lead[];
  activity: readonly ActivityLogEntry[];
  state: "ready" | "checking" | "unavailable";
}) {
  const day = useGhanaAttendanceDay();
  const personKey = staffKey === "company" ? undefined : staffKey;
  const progress = personKey && state === "ready" && dailySalesProgress({ staffKey: personKey, day, leads, activity });

  return (
    <Card className="mb-4 border border-primary/15">
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="space-y-1">
            <CardTitle className="flex items-center gap-2">
              <Target size={17} aria-hidden="true" />
              Daily sales activity
            </CardTitle>
            <CardDescription>{dayLabel.format(new Date(`${day}T00:00:00Z`))} · Ghana time · Personal Pipeline</CardDescription>
          </div>
          {!manager && <Button asChild size="sm" variant="outline" className="min-h-10">
            <Link href="/dashboard/pipeline/new">Add lead <ArrowUpRight size={14} aria-hidden="true" /></Link>
          </Button>}
        </div>
      </CardHeader>
      <CardContent>
        {!personKey && manager ? (
          <p className="text-sm text-muted-foreground">Choose a staff member in “Logged by staff” to see their daily activity.</p>
        ) : !progress ? (
          <p role="status" className="text-sm text-muted-foreground">
            {state === "unavailable" ? "Daily figures couldn’t be verified. Retry the Call Log below." : "Checking today’s leads and call logs…"}
          </p>
        ) : (
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
              <div className="rounded-lg border bg-primary/5 p-3">
                <div className="flex flex-wrap items-baseline justify-between gap-1">
                  <p className="text-sm font-medium">New leads in this pipeline</p>
                  <p className="text-xl font-semibold tabular-nums">{progress.leads} / {DAILY_LEAD_GOAL}</p>
                </div>
                <progress aria-label="Daily lead goal" aria-valuetext={`${progress.leads} leads of ${DAILY_LEAD_GOAL}`}
                  className="mt-2 h-2 w-full accent-primary" value={Math.min(progress.leads, DAILY_LEAD_GOAL)} max={DAILY_LEAD_GOAL} />
                <p className="mt-1 text-xs text-muted-foreground">
                  {progress.remaining ? `${progress.remaining} more to the daily goal` : "Daily lead goal reached"}
                </p>
              </div>
              <div className="rounded-lg border p-3">
                <p className="flex items-center gap-2 text-sm font-medium"><Phone size={15} aria-hidden="true" /> Calls logged today</p>
                <p className="text-xl font-semibold tabular-nums">{progress.calls}</p>
                <p className="text-xs text-muted-foreground">Recorded in this pipeline, including unanswered calls.</p>
              </div>
            </div>
            <p className="text-xs text-muted-foreground">
              Lead progress uses the saved Date added in the current register. Imports and transfers can change it.
            </p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
