"use client";

import { useSearchParams } from "react-router";
import { pipelineDrilldownSearch } from "@/lib/palmstead/home-drilldown";
import { useSessionStore } from "../../../auth/useSessionStore";
import { LeadClientScreen } from "../../../shared/ui/LeadClientScreen";

// docs/plans/29-company-leads-full-system-blueprint.md Section 7.5,
// generalized -- thin My/Master Pipeline wrapper around the shared
// LeadClientScreen (same real Overview/Payment History/Site Visits &
// Allocation/Contract of Sale tabs Company Leads clients already get).
// Both roles share the one /dashboard/pipeline route, so backHref is the
// same either way, preserving the selected register filters.
export function PipelineClientScreen() {
  const profile = useSessionStore((s) => s.profile);
  const isMaster = profile?.role === "manager";
  const [search] = useSearchParams();
  const backHref = `/dashboard/pipeline${pipelineDrilldownSearch(search, isMaster)}`;
  return <LeadClientScreen workspace="pipeline" backHref={backHref} eyebrow={isMaster ? "Master Pipeline Lead" : "Pipeline Lead"} />;
}
