import { ArrowLeft } from "lucide-react";

import { Button } from "@/components/ui/button";

import { pipelineVisitsHref, type PipelineVisitContext } from "../../../shared/lib/pipelineVisitsLink";
import { SiteVisitRouteLink } from "./SiteVisitRouteLink";

/** A stable section exit even when the page was opened from a saved link. */
export function SiteVisitBackLink({ className, attended }: { className?: string; attended?: PipelineVisitContext | null }) {
  const href = attended ? pipelineVisitsHref(attended.range, attended.staffKey) : "/dashboard/site-visits";
  return (
    <Button asChild variant="ghost" className={`min-h-11 self-start ${className ?? ""}`}>
      <SiteVisitRouteLink href={href}>
        <ArrowLeft aria-hidden="true" data-icon="inline-start" />
        {attended ? "Back to attended visits" : "Back to Site Visits"}
      </SiteVisitRouteLink>
    </Button>
  );
}
