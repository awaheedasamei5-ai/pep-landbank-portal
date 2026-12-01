import Link from "next/link";
import { ArrowLeft } from "lucide-react";

import { Button } from "@/components/ui/button";

/** A stable section exit even when the page was opened from a saved link. */
export function SiteVisitBackLink({ className }: { className?: string }) {
  return (
    <Button asChild variant="ghost" className={`min-h-11 self-start ${className ?? ""}`}>
      <Link href="/dashboard/site-visits">
        <ArrowLeft aria-hidden="true" data-icon="inline-start" />
        Back to Site Visits
      </Link>
    </Button>
  );
}
