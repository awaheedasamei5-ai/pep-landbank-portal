"use client";

import { useQuery } from "@tanstack/react-query";
import { requireSupabase } from "@/lib/supabase.client";
import { describePlanCompletion, parsePlanCompletion, planCompletionKey } from "./plan-completion-evidence";

export function PlanCompletionDetails({ staffKey, day }: { staffKey: string; day: string }) {
  const query = useQuery({
    queryKey: planCompletionKey(staffKey, day),
    staleTime: 0,
    retry: false,
    refetchInterval: 15_000,
    queryFn: async ({ signal }) => {
      const { data, error } = await requireSupabase().rpc("read_staff_plan_completion").abortSignal(signal);
      if (error) throw error;
      return parsePlanCompletion(data, day);
    },
  });
  const failed = query.isError || query.isPaused;
  const text = !failed && !query.isFetching && query.data ? describePlanCompletion(query.data) : null;
  if (query.data?.status === "off" && !failed) return null;
  return (
    <div className="mt-2 space-y-1 border-t pt-2">
      <p className="font-semibold text-foreground">Confirmed plan completion</p>
      <p role="status">
        {failed ? "Couldn’t verify completed work." : text ?? "Verifying completed work…"}
      </p>
      {failed ? <button type="button" className="underline" onClick={() => void query.refetch()}>Retry verification</button>
        : <p>Evidence only. No streak day or reward is issued yet.</p>}
    </div>
  );
}
