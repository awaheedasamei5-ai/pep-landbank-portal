"use client";

import { useQuery } from "@tanstack/react-query";
import { Phone } from "lucide-react";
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
  const count = query.isSuccess && !query.isPaused ? query.data : null;
  const label = count===null ? "Open Call Log" : `Open Call Log, ${count} ${count===1?"call":"calls"} logged today`;
  return <Link href="/dashboard/pipeline/calls" prefetch={false} aria-label={label}
    title={count===null?"Client follow-ups":`${count} staff-entered calls logged today`}
    className="inline-flex h-11 min-w-0 w-full items-center justify-between gap-2 rounded-full border border-blue-700 bg-blue-700 px-[.72rem] text-[.8rem] font-medium text-white hover:bg-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 dark:border-blue-400/35 dark:bg-blue-700 dark:hover:bg-blue-600">
    <span className="inline-flex items-center gap-2"><Phone size={15} aria-hidden="true" />Call</span>
    <span aria-hidden="true" className="min-w-6 rounded-full bg-white/20 px-1.5 py-0.5 text-center text-xs font-semibold tabular-nums">{count===null?"—":count>99?"99+":count}</span>
  </Link>;
}
