"use client";

import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/page-header";
import { usePipelineRegister, useScopedActivity, useScopedVisits } from "../../../shared/hooks/useScopedActivity";
import { EngagementUnavailable } from "../../../shared/ui/EngagementUnavailable";
import { useSessionStore } from "../../../auth/useSessionStore";
import { EngagementCallLogPanel } from "../../../shared/ui/EngagementCallLogPanel";

// docs/plans/29-company-leads-full-system-blueprint.md, generalized --
// the real Call Log (every real call, outcome, follow-up, period trends,
// visited/bought cohort) Company Leads got, scoped to My Pipeline (own
// leads) or Master Pipeline (company-wide), same role-derived branch
// PipelineListScreen itself already uses.
export function PipelineCallLogScreen() {
  const profile = useSessionStore((s) => s.profile);
  const isMaster = profile?.role === "manager";
  const workspace = isMaster ? "master" : "staff";
  const register = usePipelineRegister(workspace);
  const leads = register.data;
  const activity = useScopedActivity(leads, workspace);
  const visits = useScopedVisits(leads, workspace);
  const incomplete = register.isError || activity.isError || visits.isError;
  const loading = !leads || activity.isPending || visits.isPending;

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
          description={`Every real call, message and contact attempt logged${isMaster ? " company-wide" : " for your own pipeline"}.`}
        />
      </div>

      {incomplete ? (
        <EngagementUnavailable register={register.isError} onRetry={() => {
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
          detailBasePath="/dashboard/pipeline"
          clientLabel={isMaster ? "clients company-wide" : "your clients"}
        />
      )}
    </div>
  );
}
