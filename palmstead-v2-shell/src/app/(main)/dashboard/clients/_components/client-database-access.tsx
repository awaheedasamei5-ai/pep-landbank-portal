"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { requireSupabase } from "@/lib/supabase.client";
import { useAuthStore } from "@/stores/auth/auth-store";

export function ClientDatabaseAccess({ children }: { children: ReactNode }) {
  const profile = useAuthStore(state => state.profile);
  const key = profile?.key;
  const mayBeManager = Boolean(key && profile?.role === "manager" && profile.active === true);
  const access = useQuery({
    queryKey: ["client-database-app-access", key],
    enabled: mayBeManager,
    retry: false,
    refetchOnMount: "always",
    queryFn: async () => {
      const client = requireSupabase();
      const { data: auth, error: authError } = await client.auth.getUser();
      if (authError) throw authError;
      if (!auth.user) return false;
      const { data: actual, error } = await client.from("profiles").select("agent_key,role,active")
        .eq("id", auth.user.id).maybeSingle();
      if (error) throw error;
      return !!actual && actual.agent_key === key && actual.role === "manager" && actual.active === true;
    },
  });

  // Gate all children before mounting their reads, including nested client,
  // call log and analytics routes. Shared lead and payment RLS is unchanged.
  if (!mayBeManager || (access.isFetchedAfterMount && access.isSuccess && !access.data)) {
    return <section className="rounded-xl border bg-card p-5">
      <h1 className="text-lg font-semibold">Client Database is Management-only</h1>
      <p className="mt-1 text-sm text-muted-foreground">Use My Pipeline to work with your own clients.</p>
      <Link href="/dashboard/pipeline?view=register" className="mt-2 inline-flex min-h-11 items-center font-medium text-primary underline">Open My Pipeline</Link>
    </section>;
  }
  if (access.isError || access.isPaused) {
    return <section className="rounded-xl border bg-card p-5">
      <h1 className="text-lg font-semibold">Client Database access unavailable</h1>
      <p className="mt-1 text-sm text-muted-foreground">Your Management access could not be verified.</p>
      <button type="button" className="mt-2 min-h-11 font-medium text-primary underline" onClick={() => { void access.refetch(); }}>Try again</button>
    </section>;
  }
  if (!access.isFetchedAfterMount || !access.isSuccess) return <p role="status" className="py-4 text-sm text-muted-foreground">Checking Management access…</p>;
  return <>{children}</>;
}
