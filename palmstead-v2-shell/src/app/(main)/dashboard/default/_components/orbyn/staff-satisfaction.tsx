"use client";

import { useQuery } from "@tanstack/react-query";
import { MessageSquareHeart } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireSupabase } from "@/lib/supabase.client";

import { bands, categories, displayMonth, parseMeter, staffSatisfactionEnabled } from "@/webnext/features/sve-management/lib/meterSummary";

export function StaffSatisfaction({ staffKey }: { staffKey: string }) {
  const meter = useQuery({
    queryKey: ["staff-satisfaction-meter", staffKey],
    enabled: staffSatisfactionEnabled,
    retry: false,
    staleTime: 60_000,
    queryFn: async ({ signal }) => {
      const { data, error } = await requireSupabase().rpc("read_sve_personal_meter").abortSignal(signal);
      if (error) throw error;
      return parseMeter(data);
    },
  });
  const view = meter.isSuccess && !meter.isPaused ? meter.data : null;
  if (!staffSatisfactionEnabled || view?.status === "off") return null;
  return (
    <Card role="region" aria-labelledby="staff-satisfaction-heading" className="min-w-0">
      <CardHeader>
        <CardTitle id="staff-satisfaction-heading" className="flex items-center gap-2">
          <MessageSquareHeart className="size-4 text-primary" aria-hidden="true" />
          Customer Satisfaction
        </CardTitle>
        <CardDescription>{view && "month" in view ? displayMonth(view.month) : "Verified customer feedback"}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-2 min-w-0">
        {view?.status === "published" ? (
          <>
            <p className="text-2xl font-semibold tracking-tight text-foreground">{categories[view.category]}</p>
            <p className="text-sm text-muted-foreground">{bands[view.responseBand]} verified customer responses</p>
          </>
        ) : view?.status === "setup" ? (
          <p className="text-sm text-muted-foreground">Scores aren’t live yet. Verified feedback will appear here once reporting is enabled.</p>
        ) : view?.status === "collecting" ? (
          <p className="text-sm text-muted-foreground">The first report will appear after the month closes and enough feedback is verified.</p>
        ) : view?.status === "withheld" ? (
          <p className="text-sm text-muted-foreground">Not enough verified feedback to show a score.</p>
        ) : meter.isError || meter.isPaused ? (
          <div role="status" className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            Could not check customer feedback.
            <Button type="button" size="sm" variant="outline" onClick={() => void meter.refetch()}>Retry feedback</Button>
          </div>
        ) : <p role="status" className="text-sm text-muted-foreground">Checking feedback…</p>}
      </CardContent>
    </Card>
  );
}
