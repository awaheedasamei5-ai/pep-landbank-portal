"use client";

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getDataSource } from '../../../data/source';
import { getSupabaseClient } from '../../../data/client';
import { useSessionStore } from '../../../auth/useSessionStore';
import { weekEndIso } from '../lib/siteVisitAuthLogic';
import { authorizationViewerScope, readAuthorizationVisits } from '../lib/siteVisitAuthReadPlan';
import type { WeeklyVisitForm, WeeklyVisitFormCostPatch } from '../../../types/domain';

// The calendar is open to signed-in staff. Approval/finance review retain
// their own Management-only UI and the database's existing authorization.
export function useCanViewSiteVisitAuth(): boolean {
  return !!useSessionStore((s) => s.profile);
}

function useAuthorizationScope() {
  const profile = useSessionStore((s) => s.profile);
  const demoMode = useSessionStore((s) => s.demoMode);
  return authorizationViewerScope(profile, demoMode);
}

type ViewerScope = ReturnType<typeof authorizationViewerScope>;

function formKey(weekStart: string, visitDate: string, scope: ViewerScope) {
  return ['weeklyVisitForm', weekStart, visitDate, ...scope] as const;
}

export function useWeeklyVisitForm(weekStart: string, visitDate: string, dayKnown: boolean) {
  const scope = useAuthorizationScope();
  return useQuery({
    queryKey: formKey(weekStart, visitDate, scope),
    enabled: !!scope[0] && dayKnown,
    queryFn: () => getDataSource(scope[2]).weeklyVisitForms.get(weekStart, visitDate),
  });
}

// Ask the database for the chosen Monday–Sunday week, rather than downloading
// years of visit details and silently losing older weeks at the API row cap.
export function useWeekSiteVisits(weekStart: string) {
  const scope = useAuthorizationScope();
  return useQuery({
    queryKey: ['weekSiteVisits', weekStart, ...scope],
    enabled: !!scope[0],
    staleTime: 30_000,
    queryFn: () => {
      const client = getSupabaseClient();
      if (!client) throw new Error('Sign in again to load site visits.');
      return readAuthorizationVisits(client, { start: weekStart, end: weekEndIso(weekStart) });
    },
  });
}

function useWeeklyAuthorizationMutation<T>(
  run: (forms: ReturnType<typeof getDataSource>['weeklyVisitForms'], args: T) => Promise<WeeklyVisitForm>,
) {
  const scope = useAuthorizationScope();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (args: T) => run(getDataSource(scope[2]).weeklyVisitForms, args),
    onSuccess: async (form) => {
      const queryKey = formKey(form.weekStart, form.visitDate, scope);
      await qc.cancelQueries({ queryKey, exact: true });
      qc.setQueryData(queryKey, form);
      void qc.invalidateQueries({ queryKey: ['siteVisitCostReview'] });
      void qc.invalidateQueries({ queryKey: ['legacy-cost-evidence'] });
    },
  });
}

export function useStartWeeklyVisitForm() {
  return useWeeklyAuthorizationMutation((forms, { weekStart, visitDate }: { weekStart: string; visitDate: string }) =>
    forms.getOrCreate(weekStart, visitDate));
}

export function useSaveWeeklyVisitCosts() {
  return useWeeklyAuthorizationMutation((forms, { id, patch, expectedUpdatedAt }: { id: string; patch: WeeklyVisitFormCostPatch; expectedUpdatedAt: string | null }) =>
    forms.saveCosts(id, patch, expectedUpdatedAt));
}

export function useApproveWeeklyVisitEstimate() {
  return useWeeklyAuthorizationMutation((forms, id: string) => forms.approveEstimate(id));
}

export function useSubmitWeeklyVisitActual() {
  return useWeeklyAuthorizationMutation((forms, { id, zeroCostReason }: { id: string; zeroCostReason: string | null }) =>
    forms.submitActual(id, zeroCostReason));
}

export function useFinalizeWeeklyVisitForm() {
  return useWeeklyAuthorizationMutation((forms, id: string) => forms.finalize(id));
}
