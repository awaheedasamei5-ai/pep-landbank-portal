"use client";

import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/page-header";
import { usePipelineRegister, useScopedActivity, useScopedVisits, useScopedPayments } from "../../../shared/hooks/useScopedActivity";
import { EngagementUnavailable } from "../../../shared/ui/EngagementUnavailable";
import { useSessionStore } from "../../../auth/useSessionStore";
import { EngagementAnalyticsTabs } from "../../../shared/ui/EngagementAnalyticsTabs";

// docs/plans/29-company-leads-full-system-blueprint.md, generalized --
// same real Day/Month/Year Analytics every Company Leads client gets,
// scoped to My Pipeline (own leads) or Master Pipeline (company-wide),
// same role-derived branch PipelineListScreen itself already uses.
export function PipelineAnalyticsScreen() {
  const profile = useSessionStore((s) => s.profile);
  const isMaster = profile?.role === "manager";
  const workspace = isMaster ? "master" : "staff";
  const register = usePipelineRegister(workspace);
  const leads = register.data;
  const activity = useScopedActivity(leads, workspace);
  const visits = useScopedVisits(leads, workspace);
  const payments = useScopedPayments(leads, workspace);
  const incomplete = register.isError || activity.isError || visits.isError || payments.isError;
  const loading = !leads || activity.isPending || visits.isPending || payments.isPending;

  return (
    <div>
      <Button asChild variant="ghost" size="sm" className="mb-2">
        <Link href="/dashboard/pipeline">
          <ArrowLeft />
          {isMaster ? "Master Pipeline" : "My Pipeline"}
        </Link>
      </Button>

      <div className="mb-4">
        <PageHeader
          title={isMaster ? "Master Pipeline Analytics" : "My Pipeline Analytics"}
          description={`Day, month and year comparisons -- calls, active days, site visits and cash${isMaster ? ", company-wide" : ", scoped to your own pipeline"}.`}
        />
      </div>

      {incomplete ? (
        <EngagementUnavailable register={register.isError} onRetry={() => {
          void register.refetch();
          if (leads) {
            void activity.refetch();
            void visits.refetch();
            void payments.refetch();
          }
        }} />
      ) : (
        <EngagementAnalyticsTabs
          leads={leads ?? []}
          activity={activity.data}
          visits={visits.data ?? []}
          payments={payments.data ?? []}
          cashVerified={payments.cashVerified}
          isLoading={loading}
        />
      )}
    </div>
  );
}
