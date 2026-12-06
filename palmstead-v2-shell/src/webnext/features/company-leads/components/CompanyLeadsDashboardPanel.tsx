"use client";

import { useScopedActivity, useScopedPayments, useScopedVisits } from "../../../shared/hooks/useScopedActivity";
import { EngagementDashboardPanel } from "../../../shared/ui/EngagementDashboardPanel";
import { EngagementUnavailable } from "../../../shared/ui/EngagementUnavailable";
import type { Lead } from "../../../types/domain";

export function CompanyLeadsDashboardPanel({ leads }: { leads: Lead[] | undefined }) {
  const activity = useScopedActivity(leads, "company");
  const visits = useScopedVisits(leads, "company");
  const payments = useScopedPayments(leads, "company");

  if (activity.isError || visits.isError || payments.isError) {
    return <EngagementUnavailable onRetry={() => {
      void activity.refetch();
      void visits.refetch();
      void payments.refetch();
    }} />;
  }
  return (
    <EngagementDashboardPanel
      leads={leads ?? []}
      activity={activity.data}
      visits={visits.data ?? []}
      payments={payments.data ?? []}
      cashVerified={payments.cashVerified}
      isLoading={!leads || activity.isPending || visits.isPending || payments.isPending}
    />
  );
}
