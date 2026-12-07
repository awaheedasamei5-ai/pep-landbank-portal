"use client";

import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "next/navigation";
import { useAuthStore } from "@/stores/auth/auth-store";
import { requireSupabase } from "@/lib/supabase.client";
import { completeHomeRows } from "@/lib/palmstead/home-reporting-period";
import { homeGhanaDay, previousHomeDateScope, resolveHomeDateScope, sumHomeDateScope, type HomeDateScope } from "./reference-period";

export function useReferenceCollections() {
  const params = useSearchParams();
  const profile = useAuthStore(state => state.profile);
  const isManager = profile?.role === "manager";
  const today = homeGhanaDay();
  const { from, to } = resolveHomeDateScope(params, today);
  const preset = params.get("period");
  const comparePeriod = previousHomeDateScope({ from, to }, today, preset);
  const staffKey = profile?.key;
  const readPeriod = async ({from, to}: HomeDateScope, signal: AbortSignal) => {
    const read = requireSupabase().from("payments").select("payment_date,amount", {count:"exact"})
      .eq("status","approved").gte("payment_date",from).lte("payment_date",to).abortSignal(signal);
    if (!isManager) read.eq("agent_key",staffKey!);
    return sumHomeDateScope({from,to},completeHomeRows<{payment_date:string;amount:string|number}>(await read));
  };
  const query = useQuery({
    queryKey: ["homeOverview", profile?.key, isManager, "collections", from, to],
    enabled: Boolean(profile?.key),
    queryFn: ({signal}) => readPeriod({from,to},signal),
  });
  const comparison = useQuery({
    queryKey: ["homeOverview", staffKey, isManager, "collections", comparePeriod?.from, comparePeriod?.to],
    enabled: Boolean(staffKey && comparePeriod && query.isSuccess && !query.isPaused),
    queryFn: ({signal}) => readPeriod(comparePeriod!,signal),
  });
  return {...query, comparison, comparePeriod, preset, from, to, isManager};
}
