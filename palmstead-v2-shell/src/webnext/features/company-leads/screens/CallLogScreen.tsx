"use client";

import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/page-header";
import { usePipelineRegister, useScopedActivity, useScopedVisits } from "../../../shared/hooks/useScopedActivity";
import { EngagementUnavailable } from "../../../shared/ui/EngagementUnavailable";
import { useSessionStore } from "../../../auth/useSessionStore";
import { EngagementCallLogPanel } from "../../../shared/ui/EngagementCallLogPanel";

// docs/plans/28-company-leads-engagement-upgrade-plan.md Phase 1 -- the
// real company-wide Call Log, now a thin Company-Leads-scoped wrapper
// around the shared EngagementCallLogPanel. Every row is a real
// activity_log entry; "Log a call" writes a real one. Manager sees every
// company lead's calls, a staff member sees their own (real
// activity_log_sel RLS, unchanged).
export function CallLogScreen() {
  const profile = useSessionStore((s) => s.profile);
  const workspace = "company";
  const register = usePipelineRegister(workspace);
  const leads = register.data;
  const activity = useScopedActivity(leads, workspace);
  const visits = useScopedVisits(leads, workspace);
  const incomplete = register.isError || activity.isError || visits.isError;
  const loading = !leads || activity.isPending || visits.isPending;

  return (
    <div>
      <Button asChild variant="ghost" size="sm" className="mb-2">
        <Link href="/dashboard/company-leads">
          <ArrowLeft />
          Company Leads
        </Link>
      </Button>

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <PageHeader title="Call Log" description="Every real call, message and contact attempt logged for Company Leads clients." />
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
          detailBasePath="/dashboard/company-leads"
          clientLabel="Company Leads clients"
        />
      )}
    </div>
  );
}
