"use client";

import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "next/navigation";
import { useAuthStore } from "@/stores/auth/auth-store";
import { requireSupabase } from "@/lib/supabase.client";
import { completeHomeRows } from "@/lib/palmstead/home-reporting-period";
import { homeGhanaDay, resolveHomeDateScope, sumHomeDateScope } from "./reference-period";

export function useReferenceCollections() {
  const params = useSearchParams();
  const profile = useAuthStore(state => state.profile);
  const isManager = profile?.role === "manager";
  const { from, to } = resolveHomeDateScope(params, homeGhanaDay());
  const query = useQuery({
    queryKey: ["homeOverview", profile?.key, isManager, "collections", from, to],
    enabled: Boolean(profile?.key),
    queryFn: async ({signal}) => {
      const read = requireSupabase().from("payments").select("payment_date,amount", {count:"exact"})
        .eq("status","approved").gte("payment_date",from).lte("payment_date",to).abortSignal(signal);
      if (!isManager) read.eq("agent_key",profile!.key);
      const rows = completeHomeRows<{payment_date:string;amount:string|number}>(await read);
      return sumHomeDateScope({from,to},rows);
    },
  });
  return {...query, from, to, isManager};
}
