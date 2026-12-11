"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { ArrowLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/page-header";
import { usePipelineRegister, useScopedActivity, useScopedVisits, useScopedPayments } from "../../../shared/hooks/useScopedActivity";
import { EngagementUnavailable } from "../../../shared/ui/EngagementUnavailable";
import { defaultPeriodFilter } from "../../../shared/lib/engagementPeriod";
import { useSessionStore } from "../../../auth/useSessionStore";
import { PipelineAnalyticsSummary } from "../components/PipelineAnalyticsSummary";

const EngagementAnalyticsTabs = dynamic(
  () => import("../../../shared/ui/EngagementAnalyticsTabs").then(module => module.EngagementAnalyticsTabs),
  { loading: () => <p className="text-sm text-muted-foreground" role="status">Loading engagement reports…</p> },
);

export function PipelineAnalyticsScreen() {
  const profile = useSessionStore((s) => s.profile);
  const isMaster = profile?.role === "manager";
  const workspace = isMaster ? "master" : "staff";
  const [filter, setFilter] = useState(defaultPeriodFilter);
  const [engagementRequested, setEngagementRequested] = useState(false);
  const register = usePipelineRegister(workspace);
  const leads = register.isPaused ? undefined : register.data;
  // Lead totals depend only on the complete register. Do not fetch every
  // client's activity, visits and receipts just to show the main dashboard.
  const engagementLeads = engagementRequested ? leads : undefined;
  const activity = useScopedActivity(engagementLeads, workspace);
  const visits = useScopedVisits(engagementLeads, workspace);
  const payments = useScopedPayments(engagementLeads, workspace);
  const registerUnavailable = register.isError || register.isPaused;
  const incomplete = registerUnavailable || activity.isError || activity.isPaused
    || visits.isError || visits.isPaused || payments.isError || payments.isPaused;
  const loading = !engagementLeads || activity.isPending || visits.isPending || payments.isPending;

  return (
    <div className="min-w-0">
      <Button asChild variant="ghost" size="sm" className="mb-2">
        <Link href="/dashboard/pipeline">
          <ArrowLeft />
          {isMaster ? "Master Pipeline" : "My Pipeline"}
        </Link>
      </Button>

      <div className="mb-4">
        <PageHeader
          title={isMaster ? "Master Pipeline Analytics" : "My Pipeline Analytics"}
          description={isMaster
            ? "Lead generation, staff outcomes and engagement across your company."
            : "Lead generation, outcomes and engagement for your own pipeline."}
        />
      </div>

      <PipelineAnalyticsSummary leads={leads} filter={filter} setFilter={setFilter} isMaster={isMaster}
        unavailable={registerUnavailable} onRetry={() => void register.refetch()} />

      <details className="group mt-5 rounded-xl border bg-card px-4" onToggle={(event) => {
        if (event.currentTarget.open) setEngagementRequested(true);
      }}>
        <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 rounded font-semibold focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
          Engagement and collections reports
          <ChevronRight className="size-5 group-open:rotate-90 motion-safe:transition-transform" aria-hidden="true" />
        </summary>
        {engagementRequested && <div className="pb-4">
          <p className="mb-3 text-sm text-muted-foreground">Calls, visit activity and approved collections. Use the report’s date controls below.</p>
          {incomplete ? (
            <EngagementUnavailable register={registerUnavailable} onRetry={() => {
              void register.refetch();
              if (engagementLeads) {
                void activity.refetch();
                void visits.refetch();
                void payments.refetch();
              }
            }} />
          ) : (
            <EngagementAnalyticsTabs
              leads={engagementLeads ?? []}
              activity={activity.data}
              visits={visits.data ?? []}
              payments={payments.data ?? []}
              cashVerified={payments.cashVerified}
              isLoading={loading}
            />
          )}
        </div>}
      </details>
    </div>
  );
}
