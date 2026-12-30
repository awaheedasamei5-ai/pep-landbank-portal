"use client";

import { useEffect, useMemo, useRef } from 'react';
import { feedbackVisitInviteMessage } from '../../../shared/lib/sveEstate';
import { sameDayReportEstates } from '../lib/dayReportEstate';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getDataSource } from '../../../data/source';
import { mapSiteVisitRow, mapSveSubmissionRow } from '../../../data/mappers';
import { resolveSveReportLink } from '../../../data/sveReportClient';
import { getSupabaseClient } from '../../../data/client';
import { useAuthStore } from '@/stores/auth/auth-store';
import { useSessionStore } from '../../../auth/useSessionStore';
import { useConfig } from '../../manager/hooks/useConfigSettings';
import { useStaffDirectory } from '../../memos/hooks/useMemos';
import { redactPII } from '../../../shared/lib/redact';
import { friendlyFunctionsInvokeError } from '../../../shared/lib/friendlyError';
import { loadImageAsDataUri } from '../../../shared/lib/image';
import { arrayBufferToDataUri, downloadBlob } from '../../../shared/lib/download';
import { useLogDownload } from '../../../shared/hooks/useLogDownload';
import { inPeriodRange, type PeriodRange } from '../../../shared/lib/periodFilter';
import { conversionReadState } from '../lib/conversionReadState';
import { readSveConversionVisits, sveConversionVisitsKey, sveFeedbackVisitsKey } from '../lib/sveVisitReadPlan';
import type { ApprovedDayCost } from '../lib/visitCostStatus';
import { allPages, readByIds } from '../../site-visits/lib/reportPaging';
import { buildSvePerformanceRows, performanceLeadIds, reportChargeGroup, scopedPerformanceVisits, type PerformanceAllocation, type PerformanceIdentity, type PerformanceLead } from '../lib/svePerformanceCohorts';
import type { SveReportAttendance, SveReportCostAllocation } from '../lib/sveReportPdf';
import { mapSveDayReportSummary, readSveDayReportSummaries } from '../lib/readSveDayReportSummaries';
import { downloadOriginalSveReport } from '../lib/downloadOriginalSveReport';
import { svePublishReadiness } from '../lib/svePublishReadiness';
import { APP_ORIGIN } from '../../../shared/lib/appOrigin';
import { sveInviteEligibility } from '../lib/inviteEligibility';
import type { SiteVisit, SveDayReport, SveDayReportEntry, SveDayReportPatch, SveSubmissionRecord } from '../../../types/domain';

async function loadReportAttendance(report: SveDayReport, demoMode: boolean): Promise<Record<string, SveReportAttendance>> {
  const ids = report.entries.map((entry) => entry.siteVisitId).filter(Boolean);
  if (!ids.length) return {};
  const rows = demoMode
    ? (await getDataSource(true).siteVisits.listAll()).filter((visit) => ids.includes(visit.id)).map((visit) => ({ id: visit.id, attended: visit.attended, deleted_at: visit.deletedAt }))
    : await (async () => {
      const client = getSupabaseClient();
      if (!client) throw new Error('Site visits are unavailable.');
      const { data, error } = await client.from('site_visits').select('id,attended,deleted_at').in('id', ids);
      if (error) throw error;
      return data ?? [];
    })();
  return Object.fromEntries(rows.map((row) => [row.id, row.deleted_at ? 'cancelled' : row.attended === true ? 'attended' : row.attended === false ? 'no-show' : 'unconfirmed']));
}

async function loadReportSubmissions(report: SveDayReport, demoMode: boolean): Promise<Record<string, SveSubmissionRecord>> {
  const ids = [...new Set(report.entries.map((entry) => entry.submissionId).filter((id): id is string => !!id))];
  if (!ids.length) return {};
  if (demoMode) {
    const rows = await getDataSource(true).sve.listVisitsWithStatus();
    return Object.fromEntries(rows.filter((row) => row.submission && ids.includes(row.submission.id)).map((row) => [row.submission!.id, row.submission!]));
  }
  const client = getSupabaseClient();
  if (!client) throw new Error('Client feedback is unavailable.');
  const results: SveSubmissionRecord[] = [];
  for (let index = 0; index < ids.length; index += 100) {
    const { data, error } = await client.from('site_visit_experience_submissions').select('*').in('id', ids.slice(index, index + 100));
    if (error) throw error;
    results.push(...(data ?? []).map(mapSveSubmissionRow));
  }
  return Object.fromEntries(results.map((row) => [row.id, row]));
}

async function loadReportCostAllocations(report: SveDayReport, demoMode: boolean): Promise<SveReportCostAllocation[]> {
  if (demoMode) return report.entries.map((entry) => ({ visitId: entry.siteVisitId, clientName: entry.clientName, agentName: 'Demo staff', amount: null, linkedLead: false, attendance: 'unconfirmed' as const }));
  const client = getSupabaseClient();
  if (!client) throw new Error('Approved site-visit costs are unavailable.');
  const form = report.weeklyVisitForm;
  const approved = form?.status === 'Finalized' && !!form.approvedBy && !!form.actualSubmittedAt;
  const visitRows = await allPages<{
    id: string; name: string; agent_name: string | null; agent_key: string; lead_id: string | null;
    attended: boolean | null; client_pool: SiteVisit['clientPool'];
  }>('bookings on this date', (row) => row.id, (from, to, count) => client.from('site_visits')
    .select('id,name,agent_name,agent_key,lead_id,attended,client_pool', count ? { count: 'exact' } : undefined)
    .eq('visit_date', report.visitDate).is('deleted_at', null).order('id').range(from, to),
  );
  const ids = visitRows.filter((visit) => visit.attended === true).map((visit) => visit.id);
  const allocationRows = approved ? await readByIds(ids, (chunk) => allPages<PerformanceAllocation>(
    'approved daily allocations', (row) => row.visit_id, (from, to, count) => client.from('site_visit_cost_allocations')
      .select('visit_id,amount,charge_pool,charge_agent_key', count ? { count: 'exact' } : undefined)
      .eq('form_id', form.id).in('visit_id', chunk).order('visit_id').range(from, to),
  )) : [];
  const costByVisit = new Map(allocationRows.map((row) => [row.visit_id, row]));
  return visitRows.map((visit) => {
    const allocation = costByVisit.get(visit.id);
    const recorderName = visit.agent_name || visit.agent_key || 'Unassigned';
    return {
      visitId: visit.id, clientName: visit.name, agentName: recorderName,
      chargeGroup: reportChargeGroup({ agentKey: visit.agent_key, leadId: visit.lead_id, clientPool: visit.client_pool }, recorderName, allocation),
      amount: allocation ? Number(allocation.amount) : null, linkedLead: !!visit.lead_id,
      attendance: visit.attended === true ? 'attended' : visit.attended === false ? 'no-show' : 'unconfirmed',
    };
  });
}

async function sveFeedbackThankYouTemplate(): Promise<string | null> {
  try {
    const client = getSupabaseClient();
    if (!client) return null;
    const { data } = await client.from('sms_templates').select('body_template').eq('kind', 'sve_feedback_thank_you').maybeSingle();
    return (data?.body_template as string | undefined) ?? null;
  } catch {
    return null;
  }
}

export function useSveVisits({ enabled = true }: { enabled?: boolean } = {}) {
  const demoMode = useSessionStore((s) => s.demoMode);
  const profile = useSessionStore((s) => s.profile);
  return useQuery({
    queryKey: sveFeedbackVisitsKey(profile?.key, profile?.role, demoMode),
    enabled: enabled && !!profile?.key,
    queryFn: () => getDataSource(demoMode).sve.listVisitsWithStatus(),
    retry: false,
  });
}

function useSveConversionVisits() {
  const profile = useSessionStore((s) => s.profile);
  const demoMode = useSessionStore((s) => s.demoMode);
  return useQuery({
    // Keep the existing prefix so attendance edits and realtime events
    // continue to refresh Performance, without sharing incompatible data.
    queryKey: sveConversionVisitsKey(profile?.key, profile?.role, demoMode),
    enabled: !!profile?.key,
    queryFn: async () => {
      if (demoMode) return (await getDataSource(true).sve.listVisitsWithStatus()).map(({ siteVisit }) => siteVisit);
      const client = getSupabaseClient();
      if (!client) throw new Error('Site visits are unavailable.');
      return (await readSveConversionVisits(client)).map(mapSiteVisitRow);
    },
  });
}

// Real user ask (2026-09-06): "one of the requirements for all the apps
// was real time intelligence" -- a real gap: this screen only ever loaded
// site_visits/invites/submissions/day-reports once per mount, so a visit
// logged from another screen (or another staff member's device) never
// showed up here until a manual reload, even though this same screen's
// own "1 client visited, build report" summary made it look live. Same
// postgres_changes pattern useDashboardRealtime already established --
// the 4 tables here were just added to the supabase_realtime publication
// (they weren't in it at all before), so this actually fires now.
export function useSveRealtime() {
  const demoMode = useSessionStore((s) => s.demoMode);
  const queryClient = useQueryClient();

  useEffect(() => {
    if (demoMode) return;
    const client = getSupabaseClient();
    if (!client) return;

    const invalidateVisits = () => {
      void queryClient.invalidateQueries({ queryKey: ['sveVisits'] });
      void queryClient.invalidateQueries({ queryKey: ['sveDayReport'] });
    };
    const invalidateReports = () => {
      queryClient.invalidateQueries({ queryKey: ['sveDayReports'] });
      queryClient.invalidateQueries({ queryKey: ['sveDayReport'] });
    };

    const channel = client
      .channel('sve-management')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'site_visits' }, invalidateVisits)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'site_visit_experience_invites' }, invalidateVisits)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'site_visit_experience_submissions' }, invalidateVisits)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'sve_day_reports' }, invalidateReports)
      .subscribe();

    return () => {
      client.removeChannel(channel);
    };
  }, [demoMode, queryClient]);
}

// Real gap closed here: createInvite() only ever wrote the invite row --
// nothing ever actually sent the client the link, so every "sent" invite
// was really unsent. Matches index.html's real message/link shape
// (index.html:15412-15416) -- location.origin/pathname + '?sve=' there is
// this app's own real public route, /visit-feedback/:token (router.tsx).
//
// Real bug fixed 2026-09-06: the SMS send result was silently discarded
// (`.catch(() => {})` on a call that never actually rejects -- ds.sms.send
// always resolves to a boolean, it doesn't throw) -- so a real Arkesel
// failure (bad number, no credit, provider outage) looked IDENTICAL in
// the UI to a genuine successful send: the invite card just said "Awaiting
// response" either way, with no sign the client was never actually
// texted. Since SMS is the ONLY channel a client (who has no app account)
// can receive this link through, silently losing that failure meant
// staff had no way to know the client needed the Copy Link fallback
// instead. Now the real send result comes back on the mutation so the
// screen can warn immediately.
export function useSendSveInvite() {
  const demoMode = useSessionStore((s) => s.demoMode);
  const profile = useSessionStore((s) => s.profile);
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ siteVisitId }: { siteVisitId: string }) => {
      const visit = demoMode
        ? (await getDataSource(true).siteVisits.listAll()).find((row) => row.id === siteVisitId)
        : await (async () => {
          const client = getSupabaseClient();
          if (!client) throw new Error('Site visits are unavailable.');
          const { data, error } = await client.from('site_visits')
            .select('name,contact,site,attended,deleted_at,visit_date')
            .eq('id', siteVisitId).maybeSingle();
          if (error) throw error;
          return data ? {
            name: data.name as string, contact: data.contact as string, site: data.site as string | null,
            attended: data.attended as boolean | null,
            deletedAt: data.deleted_at as string | null,
            visitDate: data.visit_date as string,
          } : null;
        })();
      if (!visit) throw new Error('This visit is no longer available. Refresh the list.');
      const eligibility = sveInviteEligibility(visit);
      if (!eligibility.allowed) throw new Error(`${eligibility.reason}. Refresh the visit before sending feedback.`);
      const clientName = visit.name;
      const clientContact = visit.contact;
      // Reuse a pending invitation when staff retries a failed SMS. Creating a
      // second token would invalidate the link that may already be with the client.
      const existing = demoMode
        ? (await getDataSource(true).sve.listVisitsWithStatus()).find((row) => row.siteVisit.id === siteVisitId)?.invite
        : await (async () => {
          const client = getSupabaseClient();
          if (!client) throw new Error('Site visit invitations are unavailable.');
          const { data, error } = await client.from('site_visit_experience_invites')
            .select('token').eq('site_visit_id', siteVisitId).order('created_at', { ascending: false }).limit(1).maybeSingle();
          if (error) throw error;
          return data;
        })();
      const invite = existing ?? await getDataSource(demoMode).sve.createInvite(siteVisitId, clientName, clientContact, profile?.key ?? '');
      let smsSent = false;
      if (clientContact) {
        const link = `${APP_ORIGIN}/visit-feedback/${invite.token}`;
        const template = await sveFeedbackThankYouTemplate();
        const msg = feedbackVisitInviteMessage(clientName, visit.site, link, template);
        smsSent = await getDataSource(demoMode)
          .sms.send(clientContact, msg, 'site_visit_experience_invite', profile?.key ?? null)
          .catch(() => false);
      }
      return { invite, smsSent };
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['sveVisits'] }),
  });
}

// Real user ask (2026-09-05): "the report isn't supposed to be for a
// single client after client but a full report after every site visit."
// One SveDayReport per real site-visit day, covering every client
// visited that day -- getOrCreate mirrors weeklyVisitForms' own shape
// exactly (open the day, get back either the existing draft or a freshly
// seeded one built from that day's real site visits).
export function useSveDayReport(visitDate: string | null) {
  const demoMode = useSessionStore((s) => s.demoMode);
  return useQuery({
    queryKey: ['sveDayReport', visitDate],
    queryFn: () => getDataSource(demoMode).sve.getOrCreateDayReport(visitDate as string),
    enabled: !!visitDate,
  });
}

export function useSaveSveDayReport() {
  const demoMode = useSessionStore((s) => s.demoMode);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: SveDayReportPatch }) => getDataSource(demoMode).sve.saveDayReport(id, patch),
    onSuccess: (updated) => {
      queryClient.setQueryData(['sveDayReport', updated.visitDate], updated);
      queryClient.invalidateQueries({ queryKey: ['sveDayReports'] });
    },
  });
}

export function useSveDayReportsList(canManage: boolean) {
  const demoMode = useSessionStore((s) => s.demoMode);
  const profile = useSessionStore((s) => s.profile);
  return useQuery({
    queryKey: ['sveDayReports', 'summary', profile?.key, profile?.role, demoMode, canManage],
    enabled: !!profile?.key,
    retry: false,
    queryFn: async ({ signal }) => {
      if (demoMode) return (await getDataSource(true).sve.listDayReports())
        .filter(report => canManage || report.status === 'sent').map(mapSveDayReportSummary);
      const client = getSupabaseClient();
      if (!client) throw new Error('Day reports are unavailable.');
      return readSveDayReportSummaries(client, canManage, signal);
    },
  });
}

// Stage 1 of the two-stage AI pass, real user ask: "the ai analyzes all
// the submission, then build it into client after client feedback
// section with what each client is saying." One call per client (not one
// big batched call) -- same proven "one focused call, plain text back"
// pattern every other AI-draft feature in this app already uses, rather
// than asking the model to return structured JSON for several clients at
// once and hoping it parses. The client's real name/contact are NEVER
// sent to the model, same redaction discipline as the old per-submission
// draft this replaces.
export function useGenerateClientFeedback() {
  return useMutation({
    mutationFn: async (submission: SveSubmissionRecord) => {
      const client = getSupabaseClient();
      if (!client) return '';
      const { data, error } = await client.functions.invoke('ai-insights', {
        body: {
          kind: 'sve_client_feedback_summary',
          context: {
            journeyRating: submission.journeyRating,
            relationshipRating: submission.relationshipRating,
            siteDescriptionRating: submission.siteDescriptionRating,
            overallRating: submission.overallRating,
            npsScore: submission.npsScore,
            purchaseIntent: submission.purchaseIntent,
            handlingFeedbackRedacted: redactPII(submission.handlingFeedback ?? ''),
            belowExpectationReasonRedacted: redactPII(submission.belowExpectationReason ?? ''),
            improvementSuggestionsRedacted: redactPII(submission.improvementSuggestions ?? ''),
            additionalCommentsRedacted: redactPII(submission.additionalComments ?? ''),
          },
        },
      });
      if (error) throw Object.assign(new Error(await friendlyFunctionsInvokeError(error, 'Could not generate feedback right now.')), { friendly: true });
      return (data as { message?: string } | null)?.message ?? '';
    },
  });
}

// Stage 2 of the two-stage AI pass, real user ask: "after he writes the
// summary, the ai can help him rephrase the tenses or rewrite it into a
// professional summary make sure that the ai doesn't write just normal
// English that doesn't make any technical sense." Rewrites the site
// manager's OWN typed text (day-level or one client's notes) rather than
// composing anything new -- `scope` tells the model which of the two it
// is.
export function usePolishManagerNarrative() {
  return useMutation({
    mutationFn: async ({ scope, rawNotes }: { scope: 'day' | 'client'; rawNotes: string }) => {
      const client = getSupabaseClient();
      if (!client) return '';
      const { data, error } = await client.functions.invoke('ai-insights', {
        body: { kind: 'sve_manager_narrative_polish', context: { scope, rawNotesRedacted: redactPII(rawNotes) } },
      });
      if (error) throw Object.assign(new Error(await friendlyFunctionsInvokeError(error, 'Could not polish this text right now.')), { friendly: true });
      return (data as { message?: string } | null)?.message ?? '';
    },
  });
}

// Real user ask: "the system will compile all the parts to a carefully
// designed professional pdf file ... that pdf is submitted to management
// via an sms link they can click and view and also the staff can also
// download it via download report button ... use the company number to
// send to management." Same tokenized-share + notify pattern the old
// per-submission flow already used, just pointed at the day report.
export function useSendSveDayReport() {
  const profile = useSessionStore((s) => s.profile);
  const demoMode = useSessionStore((s) => s.demoMode);
  const { data: config } = useConfig();
  const queryClient = useQueryClient();
  const logDownload = useLogDownload();
  return useMutation({
    mutationFn: async (saved: SveDayReport) => {
      const ds = getDataSource(demoMode);
      const report = demoMode ? saved : await ds.sve.getOrCreateDayReport(saved.visitDate);
      if (report.id !== saved.id || report.status !== 'draft') throw new Error('This report is no longer a draft. Refresh to open the latest report.');
      if (!demoMode && !sameDayReportEstates(saved.entries, report.entries)) {
        await queryClient.invalidateQueries({ queryKey: ['sveDayReport', saved.visitDate] });
        throw new Error('The bookings or their estates changed. Review the updated report before publishing.');
      }
      let logo: string | null = null;
      try {
        // Real user rule (2026-09-11): "the green logo featuring the
        // house and key, is for internal docs ... like reports" -- this
        // report goes to Management, never the client, so it gets the
        // internal green logo, not the orange client-facing one every
        // other PDF in this app uses.
        logo = await loadImageAsDataUri('/logo.png');
      } catch {
        // Missing/blocked logo shouldn't stop the report from generating.
      }
      const [attendance, submissions, allocations] = await Promise.all([loadReportAttendance(report, demoMode), loadReportSubmissions(report, demoMode), loadReportCostAllocations(report, demoMode)]);
      const publishBlocker = svePublishReadiness(report, attendance);
      if (publishBlocker) throw new Error(publishBlocker);
      const { buildSveDayReportPdf, sveDayReportFilename } = await import('../lib/sveReportPdf');
      const doc = buildSveDayReportPdf(report, logo, profile?.name, attendance, submissions, allocations);
      const blob = doc.output('blob');
      const token = await ds.sve.issueDayReportLink(report.id, blob, profile?.key ?? '', profile?.name ?? '');
      const link = `${APP_ORIGIN}/sve-report/${token}`;
      const body = `Site Visit Experience report ready for ${report.site} (${report.visitDate}), ${report.entries.length} client${report.entries.length === 1 ? '' : 's'}. View it: ${link}`;

      const managers = await ds.staff.list().catch(() => []);
      const toManagers = managers.filter((m) => m.role === 'manager' && m.key !== profile?.key);
      const notificationSent = toManagers.length > 0
        ? await ds.notifications.notify(profile?.key ?? '', profile?.name ?? '', toManagers.map((m) => m.key), body, 'sve_report_ready', 'sve_day_report', report.id).then(() => true).catch(() => false)
        : false;
      const phones = new Set(managers.filter((m) => m.role === 'manager').map((m) => m.phone).filter((p): p is string => !!p));
      if (config?.companyPhone) phones.add(config.companyPhone);
      const smsResults = await Promise.all([...phones].map((phone) =>
        ds.sms.send(phone, body, 'sve_report_ready', profile?.key ?? null).catch(() => false),
      ));

      const filename = sveDayReportFilename(report.visitDate);
      doc.save(filename);
      logDownload(filename, 'pdf', doc.output('datauristring'));
      return { token, managerCount: toManagers.length, notificationSent, smsAttempted: phones.size, smsSent: smsResults.filter(Boolean).length };
    },
    onSuccess: (_delivery, report) => {
      queryClient.setQueryData(['sveDayReport', report.visitDate], (prev: SveDayReport | undefined) => (prev ? { ...prev, status: 'sent' as const } : prev));
      queryClient.invalidateQueries({ queryKey: ['sveDayReports'] });
    },
  });
}

// Re-send is a separate path: verify the existing archive and its exact
// publication link. Never enter the draft save, PDF builder or upload flow.
export function useResendPublishedSveDayReport() {
  const profile = useSessionStore((s) => s.profile);
  const demoMode = useSessionStore((s) => s.demoMode);
  const pending = useRef(false);
  const mutation = useMutation({
    mutationFn: async (reportId: string) => {
      if (demoMode || !profile?.key || profile.active !== true) throw new Error('Sign in to re-send a published report.');
      const client = getSupabaseClient();
      if (!client) throw new Error('Report access could not be verified.');
      const checks = await Promise.all([
        client.rpc('has_permission', { p_key: 'site_visit_experience.view_reports' }),
        client.rpc('has_permission', { p_key: 'site_visit_experience.manage_reports' }),
      ]);
      if (checks.some(check => check.error || check.data !== true)) throw new Error('You do not have permission to re-send this report.');
      const { data: report, error: reportError } = await client.from('sve_day_reports')
        .select('id,visit_date,report_pdf_path').eq('id', reportId).eq('status', 'sent').maybeSingle();
      if (reportError || !report?.report_pdf_path) throw new Error('Could not verify the original published PDF. Nothing was sent.');
      const { data: publishedLink, error: linkError } = await client.from('sve_report_links')
        .select('token').eq('day_report_id', report.id).eq('storage_path', report.report_pdf_path)
        .order('created_at', { ascending: false }).limit(1).maybeSingle();
      const token = publishedLink?.token as string | undefined;
      if (linkError || !token || !/^[A-Za-z0-9_-]{16,128}$/.test(token)) throw new Error('The original published link is unavailable. Nothing was sent.');
      const verified = await resolveSveReportLink(token).catch(() => null);
      if (!verified?.url || verified.notFound) throw new Error('The original published link could not be opened. Nothing was sent.');

      const ds = getDataSource(false);
      const managers = (await ds.staff.list()).filter(member => member.active === true && member.role === 'manager' && member.key !== profile.key);
      const keys = [...new Set(managers.map(member => member.key).filter(Boolean))];
      const phones = new Set(managers.flatMap(({ phone }) => {
        const value = phone?.replace(/[()\s-]/g, '') ?? '';
        if (/^0[0-9]{9}$/.test(value)) return ['+233' + value.slice(1)];
        if (/^233[0-9]{9}$/.test(value)) return ['+' + value];
        return /^\+[1-9][0-9]{7,14}$/.test(value) ? [value] : [];
      }));
      const link = `${APP_ORIGIN}/sve-report/${token}`;
      const body = `Original Site Visit Experience report (${report.visit_date}): ${link}`;
      const notificationSent = keys.length > 0 && await ds.notifications
        .notify(profile.key, profile.name, keys, body, 'sve_report_ready', 'sve_day_report', report.id)
        .then(() => true, () => false);
      const results = await Promise.all([...phones].map(phone =>
        ds.sms.send(phone, body, 'sve_report_ready', profile.key).catch(() => false)));
      return { managerCount: keys.length, notificationSent, smsAttempted: phones.size, smsSent: results.filter(Boolean).length };
    },
    onSettled: () => { pending.current = false; },
  });
  return {
    ...mutation,
    confirmResend(reportId: string) {
      if (pending.current) return;
      pending.current = true;
      mutation.mutate(reportId);
    },
  };
}

// Draft previews are generated from current data. Published reports download
// the original archived PDF so later attendance or costs cannot rewrite what
// Management actually received on publication day.
export function useDownloadSveDayReportPdf() {
  const profile = useSessionStore((s) => s.profile);
  const demoMode = useSessionStore((s) => s.demoMode);
  const logDownload = useLogDownload();
  return useMutation({
    mutationFn: async (report: Pick<SveDayReport, 'id' | 'visitDate' | 'status' | 'reportPdfPath'>) => {
      if (report.status === 'sent' && !demoMode) {
        const client = getSupabaseClient();
        if (!client || !profile?.key || profile.active !== true) throw new Error('The published report is unavailable. Please sign in again.');
        const actorIsCurrent = () => {
          const state = useAuthStore.getState();
          return state.profile?.active === true &&
            state.profile.key === profile.key && state.profile.role === profile.role;
        };
        const original = await downloadOriginalSveReport(client, report, actorIsCurrent);
        const fileData = arrayBufferToDataUri(await original.blob.arrayBuffer(), 'application/pdf');
        // Verify access and the exact archive again after the asynchronous
        // download and byte conversion, before exposing or logging its contents.
        await original.verify();
        if (!actorIsCurrent()) throw new Error('Report access changed. Please reopen the report.');
        downloadBlob(original.blob, original.filename);
        logDownload(original.filename, 'pdf', fileData);
        return;
      }
      const saved = await getDataSource(demoMode).sve.getOrCreateDayReport(report.visitDate);
      if (!demoMode && (saved.id !== report.id || saved.status !== 'draft')) throw new Error('The report changed. Reopen it before downloading.');
      const { buildSveDayReportPdf, sveDayReportFilename } = await import('../lib/sveReportPdf');
      const filename = sveDayReportFilename(saved.visitDate);
      let logo: string | null = null;
      try {
        // Internal document -- see useSendSveDayReport's own comment.
        logo = await loadImageAsDataUri('/logo.png');
      } catch {
        // Missing/blocked logo shouldn't stop the report from generating.
      }
      const [attendance, submissions, allocations] = await Promise.all([loadReportAttendance(saved, demoMode), loadReportSubmissions(saved, demoMode), loadReportCostAllocations(saved, demoMode)]);
      const doc = buildSveDayReportPdf(saved, logo, profile?.name, attendance, submissions, allocations);
      doc.save(filename);
      logDownload(filename, 'pdf', doc.output('datauristring'));
    },
  });
}

// Real user ask (2026-10-31): a single client's raw feedback could only
// ever be viewed on screen -- no way to download it without building a
// whole day report first. Same real pattern as
// useDownloadSveDayReportPdf, just for one submission.
export function useDownloadSveSubmissionPdf() {
  const profile = useSessionStore((s) => s.profile);
  const logDownload = useLogDownload();
  return useMutation({
    mutationFn: async ({ siteVisit, submission }: { siteVisit: SiteVisit; submission: SveSubmissionRecord }) => {
      let logo: string | null = null;
      try {
        logo = await loadImageAsDataUri('/logo.png');
      } catch {
        // Missing/blocked logo shouldn't stop the PDF from generating.
      }
      const { buildSveSubmissionPdf, sveSubmissionFilename } = await import('../lib/sveReportPdf');
      const doc = buildSveSubmissionPdf(siteVisit, submission, logo, profile?.name);
      const filename = sveSubmissionFilename(siteVisit.name || submission.fullName, siteVisit.visitDate);
      doc.save(filename);
      logDownload(filename, 'pdf', doc.output('datauristring'));
    },
  });
}

// Real user ask (2026-11-05, Phase B): "who showed up vs. who booked" --
// attendance lives on site_visits itself (not the day report's own
// entries jsonb), so marking it here just re-fetches the visits list
// (useSveVisits), which DayReportEditor already reads to render each
// entry's live attended value.
export class SiteVisitAttendanceRejected extends Error {
  constructor(public readonly result: 'changed' | 'too_early' | 'unavailable') {
    super('Attendance was not recorded.');
  }
}

type AttendanceWrite = {
  siteVisitId: string;
  attended: boolean;
  expected?: Pick<SiteVisit, 'visitDate' | 'visitTime' | 'agentKey' | 'attended'>;
};

export function useSetSiteVisitAttendance() {
  const demoMode = useSessionStore((s) => s.demoMode);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ siteVisitId, attended, expected }: AttendanceWrite) => {
      if (!expected || demoMode) return getDataSource(demoMode).sve.setVisitAttendance(siteVisitId, attended);
      const client = getSupabaseClient();
      if (!client) throw new Error('Site visits are unavailable.');
      const { data, error } = await client.rpc('set_site_visit_attendance_for_snapshot', {
        p_site_visit_id: siteVisitId,
        p_attended: attended,
        p_expected_date: expected.visitDate,
        p_expected_time: expected.visitTime ?? null,
        p_expected_agent: expected.agentKey,
        p_expected_attended: expected.attended ?? null,
      });
      if (error) throw error;
      if (data === 'changed' || data === 'too_early' || data === 'unavailable') throw new SiteVisitAttendanceRejected(data);
      if (data !== 'saved') throw new Error('Could not verify the attendance result.');
    },
    onSuccess: () => {
      // Attendance is stored on site_visits, so every visit view must
      // refresh immediately after the Experience decision is saved.
      void queryClient.invalidateQueries({ queryKey: ['sveVisits'] });
      void queryClient.invalidateQueries({ queryKey: ['siteVisits'] });
      void queryClient.invalidateQueries({ queryKey: ['siteVisitsAll'] });
      void queryClient.invalidateQueries({ queryKey: ['site-visit-detail'] });
      void queryClient.invalidateQueries({ queryKey: ['site-visit-report'] });
      void queryClient.invalidateQueries({ queryKey: ['weekSiteVisits'] });
      void queryClient.invalidateQueries({ queryKey: ['siteVisitsForLead'] });
    },
  });
}

// Keep the commercial attribution report separate from operational booking and Day Reports.
export type { SalespersonConversionStats } from '../lib/svePerformanceCohorts';

function useLeadsForConversion(profile: PerformanceIdentity | null | undefined, demoMode: boolean, leadIds: string[] | undefined) {
  return useQuery({
    queryKey: ['leadsForConversion', profile?.key, profile?.role, demoMode, leadIds],
    enabled: !!profile?.key && leadIds !== undefined,
    queryFn: async ({ signal }): Promise<PerformanceLead[]> => {
      if (!leadIds?.length) return [];
      if (demoMode) return (await getDataSource(true).leads.listAll()).filter((lead) => leadIds.includes(lead.id));
      const client = getSupabaseClient();
      if (!client) throw new Error('Linked leads are unavailable.');
      type LeadRow = { id: string; agent_key: string; amt_paid: number; grand_total: number; date_added: string; stage: PerformanceLead['stage'] };
      const rows = await readByIds(leadIds, (ids) => allPages<LeadRow>(
        'linked leads', (row) => row.id, (from, to, count) => client.from('leads')
          .select('id,agent_key,amt_paid,grand_total,date_added,stage', count ? { count: 'exact' } : undefined)
          .in('id', ids).is('deleted_at', null).order('id').range(from, to).abortSignal(signal),
      ));
      return rows.map((row) => ({
        id: row.id, agent: row.agent_key, amtPaid: Number(row.amt_paid ?? 0),
        grandTotal: Number(row.grand_total ?? 0), date: row.date_added, stage: row.stage,
      }));
    },
  });
}

function useApprovedVisitAllocations(profile: PerformanceIdentity | null | undefined, demoMode: boolean, visitIds: string[] | undefined) {
  return useQuery({
    queryKey: ['sveApprovedVisitAllocations', profile?.key, profile?.role, demoMode, visitIds],
    enabled: !!profile?.key && visitIds !== undefined,
    queryFn: async ({ signal }): Promise<PerformanceAllocation[]> => {
      if (demoMode || !visitIds?.length) return [];
      const client = getSupabaseClient();
      if (!client) throw new Error('Approved site-visit costs are unavailable.');
      return readByIds(visitIds, (ids) => allPages<PerformanceAllocation>(
        'visit allocations', (row) => row.visit_id, (from, to, count) => client.from('site_visit_cost_allocations')
          .select('visit_id,amount,charge_pool,charge_agent_key', count ? { count: 'exact' } : undefined)
          .in('visit_id', ids).order('visit_id').range(from, to).abortSignal(signal),
      ));
    },
  });
}

function useApprovedDayCosts(profile: PerformanceIdentity | null | undefined, demoMode: boolean) {
  return useQuery({
    queryKey: ['sveApprovedDayCosts', profile?.key, profile?.role, demoMode],
    enabled: !!profile?.key,
    queryFn: async ({ signal }): Promise<{ visitDate: string; decision: ApprovedDayCost }[]> => {
      if (demoMode) return [];
      const client = getSupabaseClient();
      if (!client) throw new Error('Site-visit approvals are unavailable.');
      type DayRow = {
        id: string; visit_date: string; status: string; approved_by: string;
        vehicle_rental_act: number | null; drivers_tip_act: number | null; fuel_act: number | null;
        refreshment_act: number | null; tnt_act: number | null;
      };
      const rows = await allPages<DayRow>('approved day costs', (row) => row.id, (from, to, count) =>
        client.from('weekly_visit_forms')
          .select('id,visit_date,status,approved_by,vehicle_rental_act,drivers_tip_act,fuel_act,refreshment_act,tnt_act', count ? { count: 'exact' } : undefined)
          .eq('status', 'Finalized').not('visit_date', 'is', null).not('actual_submitted_at', 'is', null)
          .not('approved_by', 'is', null).order('finalized_at', { ascending: false, nullsFirst: false }).order('id')
          .range(from, to).abortSignal(signal),
      );
      return rows.map((row) => ({
        visitDate: row.visit_date,
        decision: { status: row.status, approvedBy: row.approved_by,
          actualTotal: Number(row.vehicle_rental_act ?? 0) + Number(row.drivers_tip_act ?? 0)
            + Number(row.fuel_act ?? 0) + Number(row.refreshment_act ?? 0) + Number(row.tnt_act ?? 0) },
      }));
    },
  });
}

export function useConversionAnalytics(range: PeriodRange | null) {
  const demoMode = useSessionStore((s) => s.demoMode);
  const profile = useSessionStore((s) => s.profile);
  const visitRead = useSveConversionVisits();
  const visibleVisits = useMemo(() => visitRead.data && profile
    ? scopedPerformanceVisits(visitRead.data, profile) : undefined, [visitRead.data, profile]);
  const leadIds = useMemo(() => visibleVisits ? performanceLeadIds(visibleVisits) : undefined, [visibleVisits]);
  const visitIds = useMemo(() => visibleVisits
    ?.filter((visit) => visit.attended === true).map((visit) => visit.id).sort(), [visibleVisits]);
  const leadRead = useLeadsForConversion(profile, demoMode, leadIds);
  const staffRead = useStaffDirectory();
  const allocationRead = useApprovedVisitAllocations(profile, demoMode, visitIds);
  const approvalRead = useApprovedDayCosts(profile, demoMode);
  const reads = [visitRead, leadRead, staffRead, allocationRead, approvalRead] as const;
  const readState = conversionReadState(reads);
  const { data: leads } = leadRead;
  const { data: staff } = staffRead;
  const { data: allocations } = allocationRead;
  const { data: approvedDays } = approvalRead;

  const stats = useMemo(() => {
    if (readState !== 'ready' || !profile || !visibleVisits || !leads || !staff || !allocations || !approvedDays) return [];
    const visitsInPeriod = visibleVisits.filter((visit) => inPeriodRange(visit.visitDate, range));
    return buildSvePerformanceRows(visitsInPeriod, profile, staff, leads, allocations, approvedDays);
  }, [readState, profile, visibleVisits, leads, staff, allocations, approvedDays, range]);

  function retry() {
    void Promise.all(reads.filter((source) => source.status === 'error' || source.fetchStatus === 'paused')
      .map((source) => source.refetch()));
  }
  return { stats, readState, retry, isRetrying: reads.some((source) => source.fetchStatus === 'fetching') };
}

export type { SveDayReportEntry };

