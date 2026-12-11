"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import Link from "@/app/(main)/dashboard/_components/portal-route-link";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireSupabase } from "@/lib/supabase.client";
import { useAuthStore } from "@/stores/auth/auth-store";
import type { HandoverOwner } from "./handover-routing";
import { pipelineForHandover } from "./handover-routing";
import { readHandoverArchive } from "./handover-archive-data";

const date = new Intl.DateTimeFormat("en-GH", { dateStyle: "medium", timeZone: "Africa/Accra" });
const pageSize = 25;

export function HandoverArchive({ owner }: { owner: HandoverOwner }) {
  const profile = useAuthStore(s => s.profile);
  const manager = profile?.role === "manager" && profile.active === true ? profile.key : null;
  const [page, setPage] = useState(0);
  const leads = useQuery({
    queryKey: ["staff-hub", "handover-archive", manager, owner.agentKey],
    enabled: !!manager,
    retry: false,
    gcTime: 0,
    refetchOnMount: "always",
    queryFn: async ({ signal }) => {
      const client = requireSupabase();
      const { data: auth, error: authError } = await client.auth.getUser();
      if (authError || !auth.user) throw new Error("Management access could not be verified.");
      const { data: viewer, error: profileError } = await client.from("profiles")
        .select("agent_key,role,active").eq("id", auth.user.id).abortSignal(signal).maybeSingle();
      if (profileError || !viewer || viewer.agent_key !== manager || viewer.active !== true || viewer.role !== "manager") {
        throw new Error("Management access could not be verified.");
      }
      return readHandoverArchive(owner.agentKey, async (key, offset, limit) => {
        const { data, error, count } = await client.from("leads")
          .select("id,agent_key,name,deleted_at,deleted_by_name", { count: "exact" })
          .eq("agent_key", key).not("deleted_at", "is", null)
          .order("deleted_at", { ascending: false }).order("id")
          .range(offset, offset + limit - 1).abortSignal(signal);
        if (error || !data) throw new Error("Archived leads could not be loaded.");
        return { rows: data, total: count };
      });
    },
  });
  const rows = manager && leads.isFetchedAfterMount && leads.isSuccess && !leads.isFetching && !leads.isPaused
    ? leads.data : undefined;
  const pageCount = rows ? Math.max(1, Math.ceil(rows.length / pageSize)) : 1;
  const current = Math.min(page, pageCount - 1);

  return <Card>
    <CardHeader>
      <CardTitle>Archived leads · {owner.name}</CardTitle>
      <CardDescription>Pipeline owner: {owner.name} · {owner.department || "Department not recorded"} · {owner.active ? "Active" : "Inactive"}. This view does not restore records or plot allocations.</CardDescription>
    </CardHeader>
    <CardContent className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <Button asChild variant="outline"><Link href="/dashboard/staff-hub/handover">Back to staff</Link></Button>
        <Button asChild variant="outline"><Link href={pipelineForHandover(owner.agentKey)}>Open active pipeline</Link></Button>
      </div>
      {!manager || leads.isError || leads.isPaused ? <div role="status" className="text-sm text-muted-foreground">
        Archived leads could not be verified. {manager && !leads.isPaused && <Button variant="link" onClick={() => void leads.refetch()}>Try again</Button>}
      </div> : !rows ? <p role="status" className="text-sm text-muted-foreground">Checking archived leads…</p> :
        rows.length === 0 ? <p role="status" className="text-sm text-muted-foreground">No archived leads were found for this owner.</p> :
        <>
          <p className="text-sm text-muted-foreground">{rows.length} archived {rows.length === 1 ? "lead" : "leads"}</p>
          <ul className="divide-y rounded-lg border">
            {rows.slice(current * pageSize, (current + 1) * pageSize).map(row => <li key={row.id} className="grid gap-1 px-3 py-2.5 sm:grid-cols-[minmax(0,1fr)_auto]">
              <span className="break-words text-sm font-medium">{row.name}</span>
              <span className="text-xs text-muted-foreground">Archived {date.format(new Date(row.deleted_at))}{row.deleted_by_name ? ` by ${row.deleted_by_name}` : ""}</span>
            </li>)}
          </ul>
          {pageCount > 1 && <nav aria-label="Archived lead pages" className="flex flex-wrap items-center gap-2">
            <Button variant="outline" disabled={current === 0} onClick={() => setPage(current - 1)}>Previous</Button>
            <span className="text-sm">Page {current + 1} of {pageCount}</span>
            <Button variant="outline" disabled={current + 1 >= pageCount} onClick={() => setPage(current + 1)}>Next</Button>
          </nav>}
        </>}
    </CardContent>
  </Card>;
}
