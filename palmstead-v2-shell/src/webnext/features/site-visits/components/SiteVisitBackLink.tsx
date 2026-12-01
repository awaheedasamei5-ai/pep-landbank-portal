import { ArrowLeft } from "lucide-react";

import { Button } from "@/components/ui/button";

import { SiteVisitRouteLink } from "./SiteVisitRouteLink";

/** A stable section exit even when the page was opened from a saved link. */
export function SiteVisitBackLink({ className }: { className?: string }) {
  return (
    <Button asChild variant="ghost" className={`min-h-11 self-start ${className ?? ""}`}>
      <SiteVisitRouteLink href="/dashboard/site-visits">
        <ArrowLeft aria-hidden="true" data-icon="inline-start" />
        Back to Site Visits
      </SiteVisitRouteLink>
    </Button>
  );
}
