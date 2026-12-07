"use client";

import { useMemo, useState } from "react";
import type { ActivityLogEntry, Lead, Payment, SiteVisit } from "../../types/domain";
import { getOpenFollowUps, type OpenFollowUp } from "../lib/callActivityLogic";
import { isCallActivity } from "../lib/callTiming";
import {
  activeDaysCount,
  avgPerActiveDay,
  bucketByDayOfMonth,
  bucketByMonthOfYear,
  defaultPeriodFilter,
  filterDatesInRange,
  inRange,
  periodToRange,
  type PeriodFilter,
} from "../lib/engagementPeriod";
import { today } from "../lib/format";
import { summarizeRegisterBalances } from "../lib/scopedEngagementRead";

// Phase A, docs/plans/43-site-manager-report-and-client-id-integration-master-plan.md
// -- the dashboard already filters by period; what's missing is exposing the
// real underlying rows behind each tile's number so a click can drill into
// them. One discriminated union per tile so the UI can render each kind's
// own real columns without `any`.
export type EngagementDrillDownEntry =
  | { kind: "activity"; label: string; rows: ActivityLogEntry[] }
  | { kind: "visits"; label: string; rows: SiteVisit[] }
  | { kind: "leads"; label: string; rows: Lead[] }
  | { kind: "payments"; label: string; rows: Payment[] }
  | { kind: "followUps"; label: string; rows: OpenFollowUp[] };

export type EngagementDrillDownKey =
  | "callsLogged"
  | "avgCallsPerActiveDay"
  | "siteVisitsInPeriod"
  | "clientsEverVisited"
  | "boughtClients"
  | "notYetBought"
  | "cashInPeriod"
  | "outstandingBalance"
  | "clientsInRegister"
  | "openFollowUpsDue"
  | "activeDeals"
  | "callDaysInPeriod";

// docs/plans/29-company-leads-full-system-blueprint.md, generalized for
// Pipeline (My + Master) and Client Database -- the real
// UNIFIED_CUSTOMER_ENGAGEMENT_SYSTEM.xlsx Dashboard tab (12 period-aware
// KPI tiles + day-by-day/calls-by-month charts), as a pure function of
// already-fetched, already-scoped data. The CALLER decides scope (a
// staff member's own leads, every company lead, every lead company-wide
// for a manager) by what it passes in here -- this hook holds no
// data-fetching or RLS assumptions of its own.
export function useEngagementDashboard(leads: Lead[], activity: ActivityLogEntry[], visits: SiteVisit[], payments: Payment[], reportingPeriod?: PeriodFilter) {
  const [localFilter, setFilter] = useState<PeriodFilter>(defaultPeriodFilter);
  const filter = reportingPeriod ?? localFilter;

  // Use the same recorded-call rule as Call Log; reminders still use all contact activity.
  const callEntries = useMemo(() => activity.filter(isCallActivity), [activity]);
  const metrics = useMemo(() => {
    const leadIds = new Set(leads.map((l) => l.id));
    const allVisits = visits.filter((v) => v.leadId && leadIds.has(v.leadId));
    const allPayments = payments.filter((p) => p.leadId && leadIds.has(p.leadId) && (p.status ?? "approved") === "approved");

    const range = periodToRange(filter);
    const callsInPeriod = callEntries.filter((e) => inRange(e.createdAt, range));
    const callDates = callsInPeriod.map((e) => e.createdAt);
    const callDays = activeDaysCount(callDates);
    const visitsInPeriod = allVisits.filter((v) => v.attended === true && inRange(v.visitDate, range));
    const cashInPeriod = allPayments.filter((p) => inRange(p.date, range)).reduce((s, p) => s + p.amount, 0);

    const visitedLeadIds = new Set((reportingPeriod ? visitsInPeriod : allVisits.filter((v) => v.attended === true)).map((v) => v.leadId as string));
    const purchased = leads.filter((l) => l.grandTotal > 0 && l.amtPaid >= l.grandTotal);
    const boughtCount = purchased.length;
    const notBoughtCount = leads.length - boughtCount;

    const outstandingBalance = summarizeRegisterBalances(leads).outstanding;
    const activeDeals = leads.filter((l) => l.amtPaid > 0 && l.amtPaid < l.grandTotal).length;

    const openFollowUps = getOpenFollowUps(activity);
    const todayIso = today();
    const followUpsDueList = openFollowUps.filter((f) => f.follow <= todayIso && (!reportingPeriod || inRange(f.follow, range)));

    const dayChart = filter.month === "all" ? bucketByMonthOfYear(filterDatesInRange(callDates, range), filter.year) : bucketByDayOfMonth(callDates, filter.year, filter.month);
    const monthChart = bucketByMonthOfYear(
      callEntries.map((e) => e.createdAt),
      filter.year,
    );

    const cashPaymentsInPeriod = allPayments.filter((p) => inRange(p.date, range));
    const visitedLeads = leads.filter((l) => visitedLeadIds.has(l.id));
    const notBoughtLeads = leads.filter((l) => !(l.grandTotal > 0 && l.amtPaid >= l.grandTotal));
    const outstandingLeads = leads.filter((l) => l.grandTotal - l.amtPaid > 0);
    const activeDealLeads = leads.filter((l) => l.amtPaid > 0 && l.amtPaid < l.grandTotal);

    const drilldown: Record<EngagementDrillDownKey, EngagementDrillDownEntry> = {
      callsLogged: { kind: "activity", label: "Calls logged", rows: callsInPeriod },
      avgCallsPerActiveDay: { kind: "activity", label: "Calls logged", rows: callsInPeriod },
      siteVisitsInPeriod: { kind: "visits", label: "Confirmed visits in period", rows: visitsInPeriod },
      clientsEverVisited: { kind: "leads", label: "Clients with confirmed visit", rows: visitedLeads },
      boughtClients: { kind: "leads", label: "Bought clients", rows: purchased },
      notYetBought: { kind: "leads", label: "Not yet bought", rows: notBoughtLeads },
      cashInPeriod: { kind: "payments", label: "Cash in — period", rows: cashPaymentsInPeriod },
      outstandingBalance: { kind: "leads", label: "Outstanding balance", rows: outstandingLeads },
      clientsInRegister: { kind: "leads", label: "Clients in register", rows: leads },
      openFollowUpsDue: { kind: "followUps", label: "Open follow-ups due", rows: followUpsDueList },
      activeDeals: { kind: "leads", label: "Active deals", rows: activeDealLeads },
      callDaysInPeriod: { kind: "activity", label: "Calls logged", rows: callsInPeriod },
    };

    return {
      metrics: {
        callsLogged: callsInPeriod.length,
        avgCallsPerActiveDay: avgPerActiveDay(callsInPeriod.length, callDays),
        siteVisitsInPeriod: visitsInPeriod.length,
        clientsEverVisited: visitedLeadIds.size,
        boughtClients: boughtCount,
        notYetBought: notBoughtCount,
        cashInPeriod,
        outstandingBalance,
        clientsInRegister: leads.length,
        openFollowUpsDue: followUpsDueList.length,
        activeDeals,
        callDaysInPeriod: callDays,
        dayChart,
        monthChart,
      },
      drilldown,
    };
  }, [leads, activity, callEntries, visits, payments, filter, reportingPeriod]);

  return { filter, setFilter, metrics: metrics.metrics, drilldown: metrics.drilldown, activityDates: activity.map((e) => e.createdAt), callDates: callEntries.map((e) => e.createdAt) };
}

export type EngagementDashboardMetrics = ReturnType<typeof useEngagementDashboard>["metrics"];
