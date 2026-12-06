"use client";

import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/page-header";
import { usePipelineRegister, useScopedActivity, useScopedVisits, useScopedPayments } from "../../../shared/hooks/useScopedActivity";
import { EngagementUnavailable } from "../../../shared/ui/EngagementUnavailable";
import { EngagementAnalyticsTabs } from "../../../shared/ui/EngagementAnalyticsTabs";

// docs/plans/29-company-leads-full-system-blueprint.md Section 7.3 -- thin
// Company-Leads-scoped wrapper around the shared EngagementAnalyticsTabs.
export function CompanyLeadsAnalyticsScreen() {
  const workspace = "company";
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
        <Link href="/dashboard/company-leads">
          <ArrowLeft />
          Company Leads
        </Link>
      </Button>

      <div className="mb-4">
        <PageHeader title="Company Leads Analytics" description="Day, month and year comparisons -- calls, active days, site visits and cash, scoped to Company Leads clients only." />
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
