"use client";

import {
  usePipelineRegister,
  useScopedActivity,
  useScopedPayments,
  useScopedVisits,
} from "../../../shared/hooks/useScopedActivity";
import { inRange, periodToRange, type PeriodFilter } from "../../../shared/lib/engagementPeriod";
import { PipelineEngagement, type EvidenceStatus } from "../../pipeline/components/PipelineEngagement";
import { PipelineFinancialOverview } from "../../pipeline/components/PipelineFinancialOverview";
import { PipelineReportingPeriod } from "../../pipeline/components/PipelineReportingPeriod";
import { writePipelineReportingPeriod } from "../../pipeline/lib/pipelineDashboardPeriod";
import { computePipelineKpis } from "../../pipeline/lib/pipelineListLogic";

function status(query: { isError: boolean; isPaused: boolean; isPending: boolean }): EvidenceStatus {
  return query.isError || query.isPaused ? "unavailable" : query.isPending ? "loading" : "ready";
}

export function CompanyLeadsDashboardPanel({
  register, period, cohort, search, onSearchChange, highPriorityHref, allocationReadyHref,
}: {
  register: ReturnType<typeof usePipelineRegister>;
  period: PeriodFilter;
  cohort: boolean;
  search: URLSearchParams;
  onSearchChange: (next: URLSearchParams) => void;
  highPriorityHref: string;
  allocationReadyHref: string;
}) {
  const leads = status(register) === "ready" ? register.data : undefined;
  const activity = useScopedActivity(leads, "company");
  const visits = useScopedVisits(leads, "company");
  const payments = useScopedPayments(leads, "company");
  const range = periodToRange(period);
  const siteVisits = status(visits) === "ready" ? visits.data : undefined;
  const attended = siteVisits?.filter((visit) => visit.attended === true && inRange(visit.visitDate, range)).length ?? null;
  const figures = leads ? computePipelineKpis(cohort ? leads.filter((lead) => inRange(lead.date, range)) : leads, 0) : null;
  const reportingDates = [range.from, ...activity.data.map((entry) => entry.createdAt),
    ...(siteVisits ?? []).map((visit) => visit.visitDate), ...(leads ?? []).map((lead) => lead.date)]
    .filter((value): value is string => typeof value === "string");

  function retry() {
    void register.refetch();
    if (leads) {
      void activity.refetch();
      void visits.refetch();
      void payments.refetch();
    }
  }

  return <section aria-label="Company Leads dashboard" className="space-y-5">
    <PipelineFinancialOverview
      kpis={figures}
      siteVisits={attended}
      visitsLabel="Attended site visits"
      loading={register.isPending && !register.isPaused}
      scopeLabel="Company Leads"
      cohort={cohort}
      highPriorityHref={highPriorityHref}
      allocationReadyHref={allocationReadyHref}
      periodControl={<PipelineReportingPeriod
        filter={period}
        onChange={(next) => onSearchChange(writePipelineReportingPeriod(search, next, true))}
        dates={reportingDates}
        cohort={cohort}
        setCohort={(active) => onSearchChange(writePipelineReportingPeriod(search, period, active))}
      />}
    />
    {/* Site Visits does not accept a Company Leads-only reporting route.
        Show the exact scoped visits in the engagement sheet instead. */}
    <PipelineEngagement
      leadRows={leads ?? []}
      activity={activity.data}
      visits={siteVisits ?? []}
      payments={payments.data ?? []}
      states={{
        register: status(register),
        calls: status(activity),
        visits: status(visits),
        cash: payments.isSuccess && !payments.cashVerified ? "unavailable" : status(payments),
      }}
      scope="Company Leads"
      onRetry={retry}
      filter={period}
      cashMismatch={payments.isSuccess && !payments.cashVerified}
    />
  </section>;
}
