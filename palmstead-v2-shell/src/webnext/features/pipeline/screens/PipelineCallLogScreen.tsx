"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/page-header";
import { usePipelineRegister, useScopedActivity, useScopedVisits } from "../../../shared/hooks/useScopedActivity";
import { EngagementUnavailable } from "../../../shared/ui/EngagementUnavailable";
import { useSessionStore } from "../../../auth/useSessionStore";
import { DailySalesProgressCard } from "../components/DailySalesProgressCard";
import { EngagementCallLogPanel } from "../../../shared/ui/EngagementCallLogPanel";

import { useStaffDirectory } from "../../memos/hooks/useMemos";
import { callAuthorOptions } from "../../../shared/lib/callAuthorFilter";

// docs/plans/29-company-leads-full-system-blueprint.md, generalized --
// the real Call Log (every real call, outcome, follow-up, period trends,
// visited/bought cohort) Company Leads got, scoped to My Pipeline (own
// leads) or Master Pipeline (company-wide), same role-derived branch
// PipelineListScreen itself already uses.
export function PipelineCallLogScreen() {
  const profile = useSessionStore((s) => s.profile);
  const isMaster = profile?.role === "manager";
  const [selectedAuthor, setSelectedAuthor] = useState("");
  const workspace = isMaster ? "master" : "staff";
  const register = usePipelineRegister(workspace);
  const leads = register.data;
  const activity = useScopedActivity(leads, workspace);
  const visits = useScopedVisits(leads, workspace);
  const incomplete = register.isError || activity.isError || visits.isError || register.isPaused || activity.isPaused || visits.isPaused;
  const loading = !leads || activity.isPending || visits.isPending;
  const dailyState =
    register.isError || register.isPaused || activity.isError || activity.isPaused
      ? "unavailable"
      : !leads || !activity.isSuccess || register.isFetching || activity.isFetching ? "checking" : "ready";

  return (
    <div>
      <Button asChild variant="ghost" size="sm" className="mb-2">
        <Link href="/dashboard/pipeline">
          <ArrowLeft />
          {isMaster ? "Master Pipeline" : "My Pipeline"}
        </Link>
      </Button>

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <PageHeader
          title="Call Log"
          description={`Calls, messages and contact attempts recorded${isMaster ? " company-wide" : " for your own pipeline"}.`}
        />
        {isMaster && <ManagementCallAuthorFilter activity={activity.data} value={selectedAuthor} onChange={setSelectedAuthor} disabled={dailyState !== "ready"} />}
      </div>

      {profile?.active && (isMaster || profile.role === "agent") && (
        <DailySalesProgressCard
          staffKey={isMaster ? selectedAuthor : profile.key}
          manager={isMaster}
          leads={leads ?? []}
          activity={activity.data}
          state={dailyState}
        />
      )}

      {incomplete ? (
        <EngagementUnavailable register={register.isError || register.isPaused} onRetry={() => {
          void register.refetch();
          if (leads) {
            void activity.refetch();
            void visits.refetch();
          }
        }} />
      ) : (
        <EngagementCallLogPanel
          leads={leads ?? []}
          activity={activity.data}
          visits={visits.data ?? []}
          isLoading={loading}
          viewerKey={profile?.key}
          authorKey={isMaster ? selectedAuthor : undefined}
          detailBasePath="/dashboard/pipeline"
          clientLabel={isMaster ? "clients company-wide" : "your clients"}
        />
      )}
    </div>
  );
}

function ManagementCallAuthorFilter({ activity, value, onChange, disabled }: {
  activity: Parameters<typeof callAuthorOptions>[1];
  value: string;
  onChange: (key: string) => void;
  disabled: boolean;
}) {
  const { data: staff } = useStaffDirectory();
  const options = useMemo(() => callAuthorOptions(staff ?? [], activity), [staff, activity]);
  return <label className="grid min-w-52 gap-1.5 text-sm font-medium">
    <span>Logged by staff</span>
    <select className="min-h-11 max-w-full rounded-lg border bg-card px-3 text-sm focus-visible:outline-2 focus-visible:outline-ring" value={value} disabled={disabled} onChange={event => onChange(event.target.value)}>
      <option value="">All staff</option>
      {value && !options.some(person => person.key === value) && <option value={value}>Selected staff member</option>}
      {options.map(person => <option key={person.key} value={person.key}>{person.name}</option>)}
    </select>
  </label>;
}
