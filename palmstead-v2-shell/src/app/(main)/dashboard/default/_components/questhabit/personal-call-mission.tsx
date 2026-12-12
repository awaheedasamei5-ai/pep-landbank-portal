"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, Phone } from "lucide-react";
import Link from "@/app/(main)/dashboard/_components/portal-route-link";
import { requireSupabase } from "@/lib/supabase.client";
import { homeStaffCallCountKey, readHomeStaffCallCount } from "../home-staff-call-count";

export function PersonalCallMission({ staffKey, day }: { staffKey: string; day: string }) {
  const scope = { staffKey, day };
  const query = useQuery({
    queryKey: homeStaffCallCountKey(scope),
    queryFn: ({ signal }) => readHomeStaffCallCount(requireSupabase(), scope, signal),
    staleTime: 15_000,
    retry: false,
  });
  return (
    <section className="quest qh-call-activity" aria-label="Client follow-up mission">
      <span className="quest-icon" aria-hidden="true"><Phone size={16} /></span>
      <div className="quest-body">
        <h3 className="quest-title">Client follow-ups</h3>
        {query.isError || query.isPaused
          ? <p className="muted text-xs" role="status">Call count unavailable. <button type="button" className="qh-inline" onClick={() => void query.refetch()}>Retry call count</button></p>
          : <p className="muted text-xs" role="status">{query.data === undefined
            ? "Checking your call log…"
            : `${query.data} ${query.data === 1 ? "call" : "calls"} logged today`}</p>}
        <p className="muted text-xs">Staff-entered entries in My Pipeline. Not a count of answered calls.</p>
      </div>
      <Link className="qh-inline inline-flex min-h-11 items-center gap-1.5 text-xs" href="/dashboard/pipeline/calls" prefetch={false}>
        Open Call Log <ArrowUpRight size={14} aria-hidden="true" />
      </Link>
    </section>
  );
}
