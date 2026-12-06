"use client";

import { useMemo, useState } from "react";
import type { ActivityLogEntry, Lead, SiteVisit } from "../../types/domain";
import { accraDayKey } from "../lib/callTiming";
import { computeVisitCohort } from "../lib/callActivityLogic";
import { bucketByGranularity, inRange, periodToRange, type PeriodFilter } from "../lib/engagementPeriod";

// docs/plans/29-company-leads-full-system-blueprint.md Section 7.4,
// generalized for Pipeline and Client Database -- the real Call Log
// "Trends" strip: a period-aware calls-by-granularity chart plus the
// real visited/bought/not-bought cohort. Takes already-scoped data, same
// pattern as useEngagementDashboard/useEngagementAnalytics.
export function useEngagementTrends(leads: Lead[], activity: ActivityLogEntry[], visits: SiteVisit[]) {
  const [filter, setFilter] = useState<PeriodFilter>(() => {
    const day = accraDayKey(new Date());
    return { granularity: "month", year: Number(day.slice(0, 4)), month: Number(day.slice(5, 7)) };
  });

  const leadIds = useMemo(() => new Set(leads.map((l) => l.id)), [leads]);
  const allVisits = useMemo(() => visits.filter((v) => v.leadId && leadIds.has(v.leadId)), [visits, leadIds]);

  const cohort = useMemo(() => computeVisitCohort(leads, allVisits), [leads, allVisits]);

  const activityDates = useMemo(
    () => activity.map((entry) => accraDayKey(entry.createdAt)).filter(Boolean),
    [activity],
  );
  const chartData = useMemo(() => {
    const points = bucketByGranularity(activityDates, filter);
    return points.map((p) => ({ label: p.label, calls: p.count }));
  }, [activityDates, filter]);

  const siteVisitsInPeriod = useMemo(() => {
    const range = periodToRange(filter);
    return allVisits.filter((v) => v.attended === true && inRange(v.visitDate, range)).length;
  }, [allVisits, filter]);

  return { filter, setFilter, chartData, cohort, siteVisitsInPeriod, activityDates };
}
