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
    className="relative inline-flex size-11 shrink-0 items-center justify-center rounded-xl border bg-card text-violet-700 hover:bg-violet-50 focus-visible:outline-2 focus-visible:outline-offset-2 dark:text-violet-200 dark:hover:bg-violet-900/20">
    <Phone size={17} aria-hidden="true" />
    {count!==null&&<span aria-hidden="true" className="absolute -top-1 -right-1 grid min-w-4 place-items-center rounded-full bg-violet-700 px-1 text-[10px] leading-4 font-semibold text-white tabular-nums">{count>99?"99+":count}</span>}
  </Link>;
}
