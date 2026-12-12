"use client";

import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireSupabase } from "@/lib/supabase.client";
import { useAuthStore } from "@/stores/auth/auth-store";
import { SiteVisitRouteLink } from "@/webnext/features/site-visits/components/SiteVisitRouteLink";
import { bands, categories, displayMonth, parseManagementMeter, staffSatisfactionEnabled } from "../lib/meterSummary";

export function StaffSatisfactionReport() {
  const profile = useAuthStore((s) => s.profile);
  const manager = profile?.role === "manager" && profile.active === true;
  const query = useQuery({
    queryKey: ["management-staff-satisfaction", profile?.key],
    enabled: manager && staffSatisfactionEnabled,
    retry: false,
    staleTime: 60_000,
    queryFn: async ({ signal }) => {
      const { data, error } = await requireSupabase().rpc("read_sve_management_meter").abortSignal(signal);
      if (error) throw error;
      return parseManagementMeter(data);
    },
  });
  const view = manager && query.isSuccess && !query.isPaused ? query.data : null;
  return (
    <section aria-labelledby="management-satisfaction-title" className="mx-auto max-w-5xl space-y-5 p-4 sm:p-6">
      <SiteVisitRouteLink className="inline-flex min-h-9 items-center text-sm font-medium underline"
        href="/dashboard/site-visits/experience">Back to Site Visit Experience</SiteVisitRouteLink>
      <header className="space-y-2">
        <h1 id="management-satisfaction-title" className="text-2xl font-semibold tracking-tight">Staff Satisfaction</h1>
        <p className="text-sm text-muted-foreground">Closed-month customer feedback by staff member. No individual responses or rankings.</p>
      </header>
      {!manager ? <p className="text-sm text-muted-foreground">This report is only available to Management.</p>
        : !staffSatisfactionEnabled || view?.status === "off" ? <p className="text-sm text-muted-foreground">Staff satisfaction reports are not enabled.</p>
        : view?.status === "collecting" ? <p className="text-sm text-muted-foreground">The first report will appear after the month closes and enough feedback is verified.</p>
        : view?.status === "ready" ? (
          <Card>
            <CardHeader>
              <CardTitle>{view.month ? displayMonth(view.month) : "Active staff"}</CardTitle>
              <CardDescription>{view.month ? view.monthClosed ? "Closed Ghana calendar month · reviewed customer responses only" : "This reporting period is not closed" : "No published customer ratings"}</CardDescription>
            </CardHeader>
            <CardContent>
              {!view.publicationEnabled && <p className="mb-3 text-sm text-muted-foreground">Verified sales-contact scores are not available yet. Ordinary visit reviews are kept separate.</p>}
              {view.publicationEnabled && !view.monthClosed && (
                <p className="mb-3 text-sm text-muted-foreground">The first summaries will appear after the month closes, if enough verified feedback is available. No individual ratings or rankings are shown.</p>
              )}
              {view.staff.length === 0 ? <p className="text-sm text-muted-foreground">No active staff to show.</p> : (
                <ul aria-label="Staff satisfaction summaries" className="divide-y">
                  {view.staff.map((row) => (
                    <li key={row.staffKey} className="grid min-w-0 gap-1 py-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
                      <span className="break-words font-medium">{row.name}{" "}
                        <span className="font-normal text-sm text-muted-foreground">({row.staffKey})</span>
                      </span>
                      {row.status === "published" ? (
                        <span className="text-sm"><strong className="font-medium">{categories[row.category]}</strong>
                          <span className="block text-muted-foreground">{bands[row.responseBand]} verified responses</span>
                        </span>
                      ) : <span className="text-sm text-muted-foreground">{view.monthClosed ? "Not enough verified feedback to show a score." : "No published summary."}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        ) : query.isError || query.isPaused ? (
          <div role="status" className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            Could not check Staff satisfaction.
            <Button type="button" size="sm" variant="outline" onClick={() => void query.refetch()}>Retry report</Button>
          </div>
        ) : <p role="status" className="text-sm text-muted-foreground">Checking Staff satisfaction…</p>}
    </section>
  );
}
