"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { archiveForHandover, pipelineForHandover } from "../../../staff-hub/handover/_components/handover-routing";

type ReviewStaff = Readonly<{ name: string; agent_key: string; role: string }>;

export function StaffHandoverReview({ person }: { person: ReviewStaff }) {
  const [open, setOpen] = useState(false);
  const details = useId();
  const key = person.agent_key;
  if (person.role !== "agent" || !key || key === "company") return null;
  return (
    <div className="grid min-w-0 gap-2">
      <Button type="button" variant="outline" size="sm" className="min-h-11 w-fit whitespace-normal"
        aria-label={`Review work handover for ${person.name}`} aria-expanded={open} aria-controls={details}
        onClick={() => setOpen(!open)}>
        {open ? "Hide work handover" : "Review work handover"}
      </Button>
      <div id={details} hidden={!open}>
        {open && <div className="grid gap-2 rounded-md border p-3 text-sm">
          <p className="text-muted-foreground">Review open work before changing access. Opening these pages doesn’t reassign anything.</p>
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline" size="sm" className="min-h-11"><Link href={pipelineForHandover(key)}>Open Pipeline</Link></Button>
            <Button asChild variant="outline" size="sm" className="min-h-11"><Link href={archiveForHandover(key)}>Archived leads</Link></Button>
            <Button asChild variant="outline" size="sm" className="min-h-11"><Link href="/dashboard/site-visits/duties">Site Visit Duties</Link></Button>
          </div>
          <p className="text-muted-foreground">Site Visit Duties opens the full roster. Check any upcoming visits for this person there.</p>
        </div>}
      </div>
    </div>
  );
}
