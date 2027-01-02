"use client";

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { invalidateHomeLeadViews } from '../../dashboard/lib/invalidateHomeLeadViews';
import { getDataSource } from '../../../data/source';
import { getSupabaseClient } from '../../../data/client';
import { isAttendedPipelineVisit, readAttendedPipelineVisits, type AttendedPipelineVisitRange } from '../lib/readAttendedPipelineVisits';
import { readVisitRegister } from '../lib/readVisitRegister';
import { isUpcomingRegisterVisit, type UpcomingVisitScope } from '../lib/upcomingVisitWindow';
import { mapSiteVisitRow } from '../../../data/mappers';
import { isMatchingSavedVisit } from '../lib/bookingOutcome';
import { useSessionStore } from '../../../auth/useSessionStore';
import { useConfig } from '../../manager/hooks/useConfigSettings';
import { VisitCancellationConflict } from '../lib/cancelVisit';
import { siteVisitClockValue, VisitRescheduleConflict, type VisitScheduleSnapshot } from '../lib/rescheduleVisit';
import { bookingTransportMessage } from '../lib/bookingTransportMessage';
import { fmtLongDate } from '../../site-visit-auth/lib/siteVisitAuthLogic';
import { isoPlusDays, today } from '../../../shared/lib/format';
import { visitEstateName } from '../../../shared/lib/estates';
import { isCatalogSalesPlotType } from '../../../shared/lib/plotSizeCatalog';
import type { NewSiteVisit, SalesPlotType } from '../../../types/domain';

export type NewVisitLead = {
  pool: 'personal' | 'company';
  plotType: SalesPlotType;
  noPlots: number;
  unitPrice: number;
  discount: number;
  netTotal: number;
  grandTotal: number;
};

export type SiteVisitBooking = NewSiteVisit & { newLead?: NewVisitLead; allowDuplicate?: boolean };

export function useSiteVisits({ enabled = true }: { enabled?: boolean } = {}) {
  const profile = useSessionStore((s) => s.profile);
  const demoMode = useSessionStore((s) => s.demoMode);
  const agentKey = profile?.key ?? '';

  return useQuery({
    queryKey: ['siteVisits', agentKey],
    enabled: Boolean(agentKey && enabled),
    queryFn: () => getDataSource(demoMode).siteVisits.listForAgent(agentKey),
  });
}

// User ask: "a section for site visit records for each staff, very
// detailed." Company-wide (real site_visits_sel RLS already scopes this
// to Management or site_visits.view_all, same fact useWeekSiteVisits relies
// on) -- SiteVisitsScreen uses this instead of useSiteVisits() when a
// manager picks "All staff" or a specific staff member.
export function useAllSiteVisits({ cancelled = false, enabled = true, upcoming, attendedPipeline }: {
  cancelled?: boolean; enabled?: boolean; upcoming?: UpcomingVisitScope; attendedPipeline?: AttendedPipelineVisitRange;
} = {}) {
  const demoMode = useSessionStore((s) => s.demoMode);
  const profile = useSessionStore((s) => s.profile);
  return useQuery({
    queryKey: ['siteVisitsAll', 'register', profile?.key, profile?.role, demoMode, cancelled, upcoming?.start, upcoming?.until, upcoming?.staffKey, attendedPipeline?.from, attendedPipeline?.to],
    enabled: !!profile?.key && enabled,
    retry: false,
    staleTime: 15_000,
    queryFn: async ({ signal }) => {
      if (demoMode) return (await getDataSource(true).siteVisits.listAll()).filter(visit =>
        attendedPipeline ? isAttendedPipelineVisit(visit, attendedPipeline) :
        upcoming ? isUpcomingRegisterVisit(visit, upcoming.start, upcoming) : Boolean(visit.deletedAt) === cancelled);
      const db = getSupabaseClient();
      if (!db) throw new Error('The Site Visit register is not connected.');
      if (attendedPipeline) return (await readAttendedPipelineVisits(db, attendedPipeline, signal)).map(mapSiteVisitRow);
      const rows = await readVisitRegister<Record<string, unknown>>((start, end) => {
        const query = db.from('site_visits').select(
          'id,agent_key,agent_name,name,contact,site,plot,visit_date,visit_time,lead_id,client_pool,attended,deleted_at,rescheduled_at,status',
          { count:'exact' },
        );
        if (upcoming) {
          // Mirror Home's date and attendance constraints while keeping full
          // register fields (and their existing RLS) for these rows only.
          query.is('deleted_at', null).is('attended', null)
            .gte('visit_date', upcoming.start).lte('visit_date', upcoming.until)
            .or('status.is.null,status.not.ilike.cancelled');
          if (upcoming.staffKey !== null) query.eq('agent_key', upcoming.staffKey);
        } else if (cancelled) query.not('deleted_at', 'is', null);
        else query.is('deleted_at', null);
        return query.order('visit_date', { ascending:false }).order('id').range(start,end).abortSignal(signal);
      }, row => typeof row.id === 'string' ? row.id : '');
      return rows.map(mapSiteVisitRow);
    },
  });
}

// Master Spec 9.3: "Prevent duplicate booking for the same client/date
// unless Management explicitly allows it." Scoped to the CURRENT agent's
// own visits (the same real RLS shape listForAgent already uses) rather
// than a company-wide check -- the realistic case this catches is the
// same staff member re-submitting for a client they already booked, and
// avoiding a broader cross-agent query means no new permission surface.
// Returns the clashing visit, or null.
export function findDuplicateVisit<T extends { name: string; contact: string; visitDate: string; deletedAt: string | null }>(existing: T[], name: string, contact: string, visitDate: string) {
  const n = name.trim().toLowerCase();
  const c = contact.replace(/[^0-9]/g, '').slice(-9);
  return existing.find((v) => !v.deletedAt && v.visitDate === visitDate && v.contact.replace(/[^0-9]/g, '').slice(-9) === c && v.name.trim().toLowerCase() === n) ?? null;
}

// Confirmation SMS to the client -- real user ask: "the sms should also
// state the pickup location that was filled and the time", not just a
// generic "we'll confirm shortly" (v1's own message, index.html:3738,
// never actually included either). Also notifies Management in-app + SMS
// (Master Spec 9.3 -- "staff" here is the agent submitting the form
// themselves, who already sees their own confirmation screen). Real
// production v1 (`lrahgcnftetnyxunaljs`) has no manager-role profile with
// a phone at all -- Management's real number lives on `app_config.
// company_phone` instead (confirmed live, 0544330390) -- so that's
// included alongside any manager-role profile phone, deduped, rather
// than assuming a profile row is the only place a number can live.
export function useCreateSiteVisit() {
  const profile = useSessionStore((s) => s.profile);
  const demoMode = useSessionStore((s) => s.demoMode);
  const { data: config } = useConfig();
  const agentKey = profile?.key ?? '';
  const agentName = profile?.name ?? '';
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (input: SiteVisitBooking) => {
      const ds = getDataSource(demoMode);
      let rec;
      if (input.newLead && !demoMode) {
        const client = getSupabaseClient();
        if (!client) throw new Error('Site Visit booking is not connected. Try again later.');
        const { data, error } = await client.rpc('create_site_visit_with_lead', {
          p_visit: input,
          p_lead: input.newLead,
        });
        if (error) throw error;
        rec = mapSiteVisitRow(data as Record<string, unknown>);
      } else if (input.newLead) {
        const lead = await ds.leads.create(input.newLead.pool === 'company' ? 'company' : agentKey, {
          name: input.name,
          contact: input.contact,
          plotType: input.newLead.plotType,
          ...(isCatalogSalesPlotType(input.newLead.plotType) ? { salesEstateKey: visitEstateName(input.site) === 'Royal Palm Enclave' ? 'royal-palm' : 'nova-royal' } : {}),
          noPlots: input.newLead.noPlots,
          unitPrice: input.newLead.unitPrice,
          discount: input.newLead.discount,
          netTotal: input.newLead.netTotal,
          grandTotal: input.newLead.grandTotal,
          paymentPlan: 'Full Payment',
          amtPaid: 0,
          leadSource: 'Site visit',
        });
        rec = await ds.siteVisits.create(agentKey, agentName, { ...input, leadId: lead.id });
      } else {
        rec = await ds.siteVisits.create(agentKey, agentName, input);
      }
      if (!isMatchingSavedVisit(rec, input, agentKey, Boolean(input.newLead))) {
        throw new Error('The saved visit did not match the reviewed booking. No confirmation was sent.');
      }
      if (input.contact) {
        ds.sms
          .send(
            input.contact,
            bookingTransportMessage({ ...rec, visitTime: siteVisitClockValue(rec.visitTime) || null }, fmtLongDate(rec.visitDate), 'request'),
            'site_visit_requested',
            agentKey || null
          )
          .catch(() => {});
      }
      // A delayed address-book lookup is not a delayed booking. The write
      // has returned its saved row; preserve the existing best-effort notices
      // without holding the visit confirmation open for a notification read.
      void (async () => {
        const managers = await ds.staff.list().catch(() => []);
        const toManagers = managers.filter((m) => m.role === 'manager' && m.key !== agentKey);
        if (toManagers.length > 0) {
          const body = `${agentName} logged a site visit for ${rec.name} on ${rec.visitDate}${rec.visitTime ? ' (' + rec.visitTime + ')' : ''}.`;
          ds.notifications.notify(agentKey, agentName, toManagers.map((m) => m.key), body, 'site_visit_logged', 'site_visit', rec.id).catch(() => {});
          const phones = new Set(toManagers.map((m) => m.phone).filter((p): p is string => !!p));
          if (config?.companyPhone) phones.add(config.companyPhone);
          for (const phone of phones) ds.sms.send(phone, body, 'site_visit_logged', agentKey).catch(() => {});
        } else if (config?.companyPhone) {
          const body = `${agentName} logged a site visit for ${rec.name} on ${rec.visitDate}${rec.visitTime ? ' (' + rec.visitTime + ')' : ''}.`;
          ds.sms.send(config.companyPhone, body, 'site_visit_logged', agentKey).catch(() => {});
        }
      })().catch(() => {});
      return rec;
    },
    retry: false,
    onError: (_error, input) => {
      if (!input.newLead) return;
      void invalidateHomeLeadViews(queryClient);
      void queryClient.invalidateQueries({ queryKey: ['leads'] });
      void queryClient.invalidateQueries({ queryKey: ['leadsAll'] });
      void queryClient.invalidateQueries({ queryKey: ['companyLeads'] });
    },
    onSuccess: (rec, input) => {
      if (input.newLead) void invalidateHomeLeadViews(queryClient);
      queryClient.invalidateQueries({ queryKey: ['siteVisits', agentKey] });
      queryClient.invalidateQueries({ queryKey: ['siteVisitsAll'] });
      queryClient.invalidateQueries({ queryKey: ['weekSiteVisits'] });
      queryClient.invalidateQueries({ queryKey: ['siteVisitCostReview'] });
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      queryClient.invalidateQueries({ queryKey: ['leadsAll'] });
      queryClient.invalidateQueries({ queryKey: ['companyLeads'] });
      if (rec.leadId) queryClient.invalidateQueries({ queryKey: ['siteVisitsForLead', rec.leadId] });
      if (input.newLead?.pool === 'personal') {
        getDataSource(demoMode).scheduleItems.createTask(agentKey, agentName, {
          title: `Follow up with ${rec.name}`, category: 'Follow-up', priority: 'Medium',
          assignedTo: agentKey, assignedToName: agentName, dueDate: isoPlusDays(today(), 3),
        }).catch(() => {});
        queryClient.invalidateQueries({ queryKey: ['tasks', agentKey] });
      }
    },
  });
}

// Master Spec 9.4: soft cancel (never a hard delete) -- see the
// DataSource siteVisits.cancel() comment in data/source.ts.
//
// Real gap fixed 2026-09-06: cancelling a visit here (Site Visit
// Authorization, usually Management acting on someone else's logged
// visit) never told the staff member who actually logged it -- they'd
// only find out by noticing the visit missing from their own list, with
// no idea why or by whom. Same in-app-notify + best-effort-SMS pattern
// every other cross-staff state change in this app already uses.
export function useCancelSiteVisit() {
  const profile = useSessionStore((s) => s.profile);
  const demoMode = useSessionStore((s) => s.demoMode);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ expected, reason }: { expected: VisitScheduleSnapshot; reason: string }) => {
      const ds = getDataSource(demoMode);
      const updated = await ds.siteVisits.cancel(expected, reason, profile?.key ?? '', profile?.name ?? '');
      if (updated.agentKey && updated.agentKey !== profile?.key) {
        const body = `${profile?.name || 'A manager'} cancelled the site visit for ${updated.name} on ${fmtLongDate(updated.visitDate)}. Reason: ${reason}`;
        ds.notifications.notify(profile?.key ?? '', profile?.name ?? '', [updated.agentKey], body, 'site_visit_cancelled', 'site_visit', updated.id).catch(() => {});
        ds.staff
          .list()
          .then((staff) => {
            const phone = staff.find((s) => s.key === updated.agentKey)?.phone;
            if (phone) ds.sms.send(phone, body, 'site_visit_cancelled', profile?.key ?? null).catch(() => {});
          })
          .catch(() => {});
      }
      return updated;
    },
    retry: false,
    onSettled: (updated, error, input) => {
      if (!updated && !(error instanceof VisitCancellationConflict)) return;
      for (const key of ['siteVisits', 'siteVisitsAll', 'siteVisitCostReview', 'weekSiteVisits', 'siteVisitsForLead']) {
        void queryClient.invalidateQueries({ queryKey: [key] });
      }
      void queryClient.invalidateQueries({ queryKey: ['site-visit-detail', input.expected.id] });
    },
  });
}

// Real user ask (2026-09-12): Site Visit Authorization's delete icon
// should offer "Remove completely" (cancel, above) or "Reschedule" --
// moving the same visit to a new date/time instead of cancelling it.
// Notifies whoever logged it (same pattern as cancel above) so a
// staff member finds out their client's visit moved, not just that it
// vanished from today's list. site_visits.lead_id already ties this
// row to Pipeline/Company Leads/Client Database's own per-lead Site
// Visits section (SiteVisitsSection in PipelineDetailScreen.tsx), so
// the "Rescheduled" tag + new date show up there automatically once
// the row itself is updated -- no separate write needed.
export function useRescheduleSiteVisit() {
  const profile = useSessionStore((s) => s.profile);
  const demoMode = useSessionStore((s) => s.demoMode);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ expected, newDate, newTime }: { expected: VisitScheduleSnapshot; newDate: string; newTime: string | null }) => {
      const ds = getDataSource(demoMode);
      const updated = await ds.siteVisits.reschedule(expected, newDate, newTime, profile?.key ?? '', profile?.name ?? '');
      const clientSmsRequested = Boolean(updated.contact);
      if (updated.contact) {
        void ds.sms.send(
          updated.contact,
          bookingTransportMessage(updated, fmtLongDate(updated.visitDate), 'reschedule'),
          'site_visit_rescheduled_client',
          profile?.key ?? null,
        ).catch(() => false);
      }
      if (updated.agentKey && updated.agentKey !== profile?.key) {
        const body = `${profile?.name || 'A manager'} rescheduled the site visit for ${updated.name} to ${fmtLongDate(updated.visitDate)}${updated.visitTime ? ' (' + updated.visitTime + ')' : ''}.`;
        ds.notifications.notify(profile?.key ?? '', profile?.name ?? '', [updated.agentKey], body, 'site_visit_rescheduled', 'site_visit', updated.id).catch(() => {});
        ds.staff
          .list()
          .then((staff) => {
            const phone = staff.find((s) => s.key === updated.agentKey)?.phone;
            if (phone) ds.sms.send(phone, body, 'site_visit_rescheduled', profile?.key ?? null).catch(() => {});
          })
          .catch(() => {});
      }
      return { ...updated, clientSmsRequested };
    },
    retry: false,
    onError: (error, input) => {
      if (error instanceof VisitRescheduleConflict) {
        void queryClient.invalidateQueries({ queryKey: ['weekSiteVisits'] });
        void queryClient.invalidateQueries({ queryKey: ['site-visit-detail', input.expected.id] });
      }
    },
    onSuccess: (updated) => {
      queryClient.invalidateQueries({ queryKey: ['siteVisits'] });
      queryClient.invalidateQueries({ queryKey: ['siteVisitsAll'] });
      queryClient.invalidateQueries({ queryKey: ['siteVisitCostReview'] });
      queryClient.invalidateQueries({ queryKey: ['weekSiteVisits'] });
      queryClient.invalidateQueries({ queryKey: ['site-visit-detail', updated.id] });
      queryClient.invalidateQueries({ queryKey: ['siteVisitsForLead'] });
      if (updated.leadId) queryClient.invalidateQueries({ queryKey: ['siteVisitsForLead', updated.leadId] });
    },
  });
}

// docs/plans/41-complete-system-findings-and-phased-fix-plan.md Phase 5
// (C2.1) -- 69 real walk-in site visits had no way to ever become a
// Pipeline lead; this is the other half of that fix (the first half is
// AddLeadScreen's new `siteVisitIdToLink` prefill field, which calls this
// right after a real lead is created). Plain FK set -- SiteVisitsSection
// on the lead detail page already reads site_visits.lead_id directly, so
// the newly-linked visit appears there with no separate write.
export function useLinkSiteVisitToLead() {
  const demoMode = useSessionStore((s) => s.demoMode);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, leadId }: { id: string; leadId: string }) => getDataSource(demoMode).siteVisits.linkToLead(id, leadId),
    onSuccess: (updated) => {
      queryClient.invalidateQueries({ queryKey: ['siteVisits'] });
      queryClient.invalidateQueries({ queryKey: ['siteVisitsAll'] });
      if (updated.leadId) queryClient.invalidateQueries({ queryKey: ['siteVisitsForLead', updated.leadId] });
    },
  });
}
