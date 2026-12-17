"use client";

import { useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import { useNavigate } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Download, ExternalLink } from 'lucide-react';
import { SiteVisitRouteLink } from '@/webnext/features/site-visits/components/SiteVisitRouteLink';
import { SiteVisitBackLink } from '@/webnext/features/site-visits/components/SiteVisitBackLink';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { requireSupabase } from '@/lib/supabase.client';
import { useSessionStore } from '@/webnext/auth/useSessionStore';
import { useDownloadSiteVisitFormPdf } from '@/webnext/features/site-visits/hooks/useSiteVisitFormPdf';
import { useLinkSiteVisitToLead } from '@/webnext/features/site-visits/hooks/useSiteVisits';
import { useSetSiteVisitAttendance } from '@/webnext/features/sve-management/hooks/useSveManagement';
import { getDataSource } from '@/webnext/data/source';
import { mapSiteVisitRow } from '@/webnext/data/mappers';
import type { SiteVisit } from '@/webnext/types/domain';
import { leadDestination } from '@/webnext/features/site-visits/lib/leadDestination';
import { findVisitLeadMatches, visitLeadOwners, visitLeadSearchFilter, visitLeadSearchInput } from '@/webnext/features/site-visits/lib/visitLeadSearch';

function Field({ label, value }: { label: string; value: string | number | null | undefined }) {
  return <div className="min-w-0 border-b border-border/60 py-3 last:border-0">
    <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</dt>
    <dd className="mt-1 whitespace-pre-wrap break-words text-sm">{value === null || value === undefined || value === '' ? 'Not recorded' : value}</dd>
  </div>;
}

function outcome(visit: SiteVisit) {
  if (visit.deletedAt) return 'Cancelled';
  if (visit.attended === true) return 'Attended';
  if (visit.attended === false) return 'Did not attend';
  return 'Attendance unconfirmed';
}

export function SiteVisitDetailScreen() {
  const id = String(useParams<{ id: string }>().id ?? '');
  const navigate = useNavigate();
  const profile = useSessionStore((s) => s.profile);
  const demoMode = useSessionStore((s) => s.demoMode);
  const query = useQuery({
    queryKey: ['site-visit-detail', id, profile?.key, profile?.role, demoMode],
    enabled: !!id && !!profile?.key,
    queryFn: async ({ signal }) => {
      if (demoMode) return (await getDataSource(true).siteVisits.listAll()).find((item) => item.id === id) ?? null;
      let request = requireSupabase().from('site_visits').select('*').eq('id', id).is('deleted_at', null);
      if (profile?.role !== 'manager') request = request.eq('agent_key', profile!.key);
      const { data, error } = await request.abortSignal(signal).maybeSingle();
      if (error) throw error;
      return data ? mapSiteVisitRow(data) : null;
    },
  });
  const visit = query.data;
  const leadOwner = useQuery({
    queryKey: ['site-visit-lead-owner', visit?.leadId, profile?.key, profile?.role],
    enabled: !!visit?.leadId && !demoMode,
    queryFn: async () => {
      const { data, error } = await requireSupabase().from('leads').select('agent_key').eq('id', visit!.leadId!).is('deleted_at', null).maybeSingle();
      if (error) throw error;
      return data?.agent_key ?? null;
    },
  });
  const leadRoute = visit?.leadId ? (demoMode ? `/dashboard/pipeline/${visit.leadId}` : leadDestination(visit.leadId, leadOwner.data)) : null;
  const clientPool = visit?.clientPool ?? (visit?.leadId ? 'unknown' : 'unlinked');
  const clientPoolLabel = {
    personal: 'Staff pipeline',
    company: 'Company Leads',
    unlinked: 'Not assigned',
    unknown: 'Ownership not verified',
  }[clientPool];
  const companyAccess = useQuery({
    queryKey: ['siteVisitDetailCompanyAccess', profile?.key],
    enabled: !!visit && !visit.leadId && clientPool !== 'personal' && !!profile?.key && profile.role !== 'manager' && !demoMode,
    queryFn: async () => {
      const db = requireSupabase();
      const [view, create] = await Promise.all([
        db.rpc('has_permission', { p_key: 'company_leads.view' }),
        db.rpc('has_permission', { p_key: 'company_leads.create' }),
      ]);
      if (view.error || create.error) throw view.error ?? create.error;
      return { view: view.data === true, create: view.data === true && create.data === true };
    },
  });
  const canViewCompanyLead = clientPool !== 'personal' && (demoMode || profile?.role === 'manager' || companyAccess.data?.view === true);
  const canCreateCompanyLead = canViewCompanyLead && (demoMode || profile?.role === 'manager' || companyAccess.data?.create === true);
  const canCreateLeadFromVisit = !!visit && !visit.deletedAt && (profile?.role === 'manager' || visit.agentKey === profile?.key);
  const allowPersonal = clientPool !== 'company';
  const [leadSearch, setLeadSearch] = useState('');
  const [settledLeadSearch, setSettledLeadSearch] = useState('');
  const [selectedLeadId, setSelectedLeadId] = useState('');
  const [leadLinkError, setLeadLinkError] = useState('');
  const searchInput = visitLeadSearchInput(leadSearch);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettledLeadSearch(searchInput), 160);
    return () => window.clearTimeout(timer);
  }, [searchInput]);
  const owners = visitLeadOwners(visit?.agentKey ?? '', allowPersonal, canViewCompanyLead);
  const searchFilter = visitLeadSearchFilter(searchInput);
  const searchReady = !!visit && !visit.leadId && canCreateLeadFromVisit && !demoMode && !!owners.length && !!searchFilter;
  const searchKey = searchReady ? searchInput : '';
  const currentSearch = searchReady && searchInput === settledLeadSearch;
  const eligibleLeads = useQuery({
    queryKey: ['siteVisitEligibleLeads', visit?.id, profile?.key, profile?.role, owners, searchKey],
    enabled: currentSearch,
    retry: false,
    queryFn: ({ signal }) => findVisitLeadMatches(requireSupabase(), owners, searchFilter!, signal),
  });
  const searchingLeads = searchReady && (!currentSearch || eligibleLeads.isFetching);
  const searchError = currentSearch && eligibleLeads.isError;
  const currentMatches = currentSearch && eligibleLeads.isSuccess && !searchingLeads ? eligibleLeads.data : undefined;
  const matchingLeads = currentMatches?.rows ?? [];
  const selectedLead = matchingLeads.find((lead) => lead.id === selectedLeadId);
  const linkExistingLead = useLinkSiteVisitToLead();
  async function attachExistingLead() {
    if (!visit || !canCreateLeadFromVisit || !selectedLead || visit.leadId || linkLock.current) return;
    if (!(allowPersonal && selectedLead.agent_key === visit.agentKey) && !(selectedLead.agent_key === 'company' && canViewCompanyLead)) return;
    setLeadLinkError('');
    linkLock.current = true;
    try {
      await linkExistingLead.mutateAsync({ id: visit.id, leadId: selectedLead.id });
      setSelectedLeadId('');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['site-visit-detail', visit.id] }),
        queryClient.invalidateQueries({ queryKey: ['site-visit-report'] }),
      ]);
    } catch {
      setLeadLinkError('Could not link this lead. The visit may already have been linked or your access may have changed. Refresh and try again.');
    } finally {
      linkLock.current = false;
    }
  }
  const addToPipeline = (company: boolean) => {
    if (!visit || !canCreateLeadFromVisit || (company ? !canCreateCompanyLead : !allowPersonal)) return;
    navigate('/dashboard/pipeline/new', { state: {
      name: visit.name, contact: visit.contact,
      returnTo: `/dashboard/site-visits/${visit.id}`,
      siteVisitIdToLink: visit.id,
      agentKeyOverride: company ? 'company' : visit.agentKey,
      agentNameOverride: company ? undefined : visit.agentName,
    } });
  };
  const formPdf = useDownloadSiteVisitFormPdf({ verifyFresh: true });
  const saveAttendance = useSetSiteVisitAttendance();
  const [attendanceChoice, setAttendanceChoice] = useState<boolean | null>(null);
  const [attendanceSaved, setAttendanceSaved] = useState(false);
  const attendanceLock = useRef(false);
  const pdfLock = useRef(false);
  const linkLock = useRef(false);
  const [attendanceError, setAttendanceError] = useState('');
  const queryClient = useQueryClient();
  const canRecordAttendance = !!visit && !visit.deletedAt &&
    (profile?.role === 'manager' || visit.agentKey === profile?.key);
  const visitDayReached = !!visit && visit.visitDate <= new Date().toISOString().slice(0, 10);

  async function recordAttendance() {
    if (!visit || attendanceChoice === null || !canRecordAttendance || !visitDayReached || attendanceLock.current) return;
    attendanceLock.current = true;
    setAttendanceError('');
    setAttendanceSaved(false);
    try {
      await saveAttendance.mutateAsync({ siteVisitId: visit.id, attended: attendanceChoice });
      setAttendanceChoice(null);
      setAttendanceSaved(true);
    } catch {
      setAttendanceError('Could not confirm that attendance saved. Check your connection, then refresh this record before trying again.');
    } finally {
      attendanceLock.current = false;
    }
  }

  useEffect(() => {
    if (!profile?.key || demoMode) return;
    const db = requireSupabase();
    const channel = db.channel(`site-visit-detail-${profile.key}-${id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'site_visits', filter: `id=eq.${id}` }, () => {
        void queryClient.invalidateQueries({ queryKey: ['site-visit-detail', id] });
      }).subscribe();
    return () => { void db.removeChannel(channel); };
  }, [id, profile?.key, demoMode, queryClient]);

  return <main className="mx-auto flex w-full max-w-6xl min-w-0 flex-col gap-5 p-4 pb-12 md:p-8">
    <SiteVisitBackLink />
    {query.isLoading && <p className="text-sm text-muted-foreground">Loading visit record…</p>}
    {query.error && <div className="flex flex-wrap items-center gap-2"><p role="alert" className="text-sm text-destructive">Could not load this visit.</p><Button type="button" variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()}>Retry visit</Button></div>}
    {!query.isLoading && !query.error && !visit && <Card><CardContent className="pt-6"><h1 className="text-xl font-semibold">Visit unavailable</h1><p className="mt-2 text-sm text-muted-foreground">This visit does not exist or your account cannot access it.</p></CardContent></Card>}
    {visit && !query.error && <>
      <header className="flex min-w-0 flex-wrap items-start justify-between gap-4">
        <div className="min-w-0"><p className="text-sm font-medium text-primary">Site visit record</p><h1 className="break-words text-2xl font-semibold tracking-tight md:text-3xl">{visit.name}</h1><p className="mt-1 text-sm text-muted-foreground">{visit.visitDate}{visit.visitTime ? ` at ${visit.visitTime}` : ''} · {visit.site}</p></div>
        <div className="flex flex-wrap gap-2"><Badge variant="outline">{outcome(visit)}</Badge><Badge variant="secondary">{clientPoolLabel}</Badge><Badge variant="outline">{visit.leadId ? 'Linked to pipeline' : 'No linked lead'}</Badge></div>
      </header>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card><CardContent className="pt-5"><p className="text-xs uppercase tracking-wide text-muted-foreground">Scheduled</p><p className="mt-1 text-lg font-semibold">{visit.visitDate}</p><p className="text-sm text-muted-foreground">{visit.visitTime || 'Time not recorded'}</p></CardContent></Card>
        <Card><CardContent className="pt-5"><p className="text-xs uppercase tracking-wide text-muted-foreground">Visit outcome</p><p className="mt-1 text-lg font-semibold">{outcome(visit)}</p><p className="text-sm text-muted-foreground">Recorded attendance only</p></CardContent></Card>
        <Card><CardContent className="pt-5"><p className="text-xs uppercase tracking-wide text-muted-foreground">Party size</p><p className="mt-1 text-lg font-semibold">{visit.people ?? 'Unknown'}</p><p className="text-sm text-muted-foreground">People expected at site</p></CardContent></Card>
        <Card><CardContent className="pt-5"><p className="text-xs uppercase tracking-wide text-muted-foreground">Recorded by</p><p className="mt-1 break-words text-lg font-semibold">{visit.agentName}</p><p className="text-sm text-muted-foreground">{visit.createdAt ? `Created ${new Date(visit.createdAt).toLocaleString('en-GB', { timeZone: 'Africa/Accra' })}` : 'Creation time unavailable'}</p></CardContent></Card>
      </div>
      <div className="grid min-w-0 gap-4 lg:grid-cols-2">
        <Card><CardHeader><CardTitle>Client and visit request</CardTitle></CardHeader><CardContent><dl>
          <Field label="Client contact" value={visit.contact} /><Field label="Site" value={visit.site} /><Field label="Plot of interest" value={visit.plot} /><Field label="Visit purpose" value={visit.purpose} /><Field label="Lead source" value={visit.source} /><Field label="Accompanying people" value={visit.accompanied} />
        </dl><Button className="mt-4" variant="outline" disabled={formPdf.isPending} onClick={() => {
          if (pdfLock.current) return;
          pdfLock.current = true;
          void formPdf.mutateAsync(visit).catch(() => {}).finally(() => { pdfLock.current = false; });
        }}><Download className="size-4" />{formPdf.isPending ? 'Preparing form…' : 'Download request form'}</Button>{formPdf.error && <p role="alert" className="mt-2 text-sm text-destructive">Could not create the request form. Try again.</p>}{formPdf.isSuccess && <p role="status" className="mt-2 text-sm text-muted-foreground">Request form sent to your browser for download.</p>}</CardContent></Card>
        <Card><CardHeader><CardTitle>Travel and preparation</CardTitle></CardHeader><CardContent><dl>
          <Field label="Transport" value={visit.transport} /><Field label="Pickup point" value={visit.pickup} /><Field label="Place of work" value={visit.placeOfWork} /><Field label="Position" value={visit.position} /><Field label="Nationality" value={visit.nationality} /><Field label="Discussion so far" value={visit.discussionSoFar} /><Field label="Key understanding" value={visit.keyUnderstanding} />
        </dl></CardContent></Card>
        <Card><CardHeader><CardTitle>Outcome and follow-up</CardTitle></CardHeader><CardContent><dl>
          <Field label="Attendance" value={outcome(visit)} /><Field label="Staff follow-up text" value={visit.feedbackAfter} /><Field label="Next steps" value={visit.keyNextSteps} /><Field label="Internal notes" value={visit.notes} />{visit.deletedAt && <Field label="Cancellation reason" value={visit.cancellationReason} />}
        </dl><p className="mt-3 text-xs text-muted-foreground">Staff follow-up text is separate from the client feedback survey. An unconfirmed visit is not counted as a no-show.</p>
        {canRecordAttendance && <div className="mt-5">
          <Separator className="mb-4" />
          <h2 className="text-sm font-semibold">Record attendance</h2>
          <p className="mt-1 text-xs text-muted-foreground">Choose what actually happened at the site. This updates the visit, Experience report, and related analytics. You can correct a previous decision.</p>
          {visitDayReached ? <>
            <ToggleGroup type="single" variant="outline" className="mt-3 flex-wrap" aria-label="Visit attendance decision"
              value={attendanceChoice === null ? '' : attendanceChoice ? 'attended' : 'did-not-attend'}
              disabled={saveAttendance.isPending}
              onValueChange={(value) => { setAttendanceChoice(value ? value === 'attended' : null); setAttendanceError(''); setAttendanceSaved(false); }}>
              <ToggleGroupItem value="attended">Client attended</ToggleGroupItem>
              <ToggleGroupItem value="did-not-attend">Client did not attend</ToggleGroupItem>
            </ToggleGroup>
            <Button type="button" className="mt-3" disabled={attendanceChoice === null || saveAttendance.isPending} onClick={() => void recordAttendance()}>{saveAttendance.isPending ? 'Saving attendance…' : 'Save attendance'}</Button>
            {attendanceSaved && <p role="status" className="mt-2 flex items-center gap-2 text-sm text-muted-foreground"><Check aria-hidden="true" className="size-4 text-primary" /> Attendance saved.</p>}
            {attendanceError && <p role="alert" className="mt-2 text-sm text-destructive">{attendanceError}</p>}
          </> : <p className="mt-2 text-xs text-muted-foreground">Attendance can be recorded on or after the scheduled date.</p>}
        </div>}
        </CardContent></Card>
        <Card><CardHeader><CardTitle>Connected records</CardTitle></CardHeader><CardContent className="space-y-4 text-sm">
          <div><p className="font-medium">Visit report</p><Button asChild variant="outline" className="mt-2"><SiteVisitRouteLink href={`/dashboard/site-visits/reports?from=${visit.visitDate}&to=${visit.visitDate}`}><ExternalLink className="size-4" /> View this visit date in reports</SiteVisitRouteLink></Button><p className="mt-2 text-muted-foreground">The report shows visits you can access on this date and uses recorded attendance outcomes.</p></div>
          <div id="pipeline-lead">
            <p className="font-medium">Pipeline lead</p>
            {leadRoute ? (
              <Button asChild variant="outline" className="mt-2">
                <SiteVisitRouteLink href={leadRoute}><ExternalLink data-icon="inline-start" /> Open {leadOwner.data === 'company' ? 'Company Lead' : 'pipeline lead'}</SiteVisitRouteLink>
              </Button>
            ) : <>
              <p className="mt-1 text-muted-foreground">
                {visit.leadId ? leadOwner.isLoading ? 'Checking linked lead…' : 'Linked lead unavailable to this account.'
                  : 'No exact lead is linked. Payments and sales cannot be attributed to this visit yet.'}
              </p>
              {!visit.leadId && canCreateLeadFromVisit && <>
                <div className="mt-3 flex flex-wrap gap-2">
                  {allowPersonal && <Button type="button" variant="outline" onClick={() => addToPipeline(false)}>{profile?.key === visit.agentKey ? 'Add to my pipeline' : `Add to ${visit.agentName || 'staff'}’s pipeline`}</Button>}
                  {canCreateCompanyLead && <Button type="button" variant="outline" onClick={() => addToPipeline(true)}>Add to Company Leads</Button>}
                </div>
                {companyAccess.error && <p role="alert" className="mt-2 text-xs text-destructive">Could not check Company Leads access. <button type="button" className="underline" onClick={() => void companyAccess.refetch()}>Retry access check</button></p>}
                {clientPool === 'company' && !canViewCompanyLead && !companyAccess.isPending && !companyAccess.error && <p className="mt-2 text-xs text-muted-foreground">Company Leads access is required to link this visit.</p>}
                {(allowPersonal || canViewCompanyLead) && <div className="mt-4 rounded-md border bg-background p-3">
                  <p className="font-medium">Already in a pipeline?</p>
                  <p className="mt-1 text-xs text-muted-foreground">Choose the exact lead. Only records that match the visit’s client source and your access are shown.</p>
                  <label className="mt-3 grid gap-1 text-xs">Find existing lead
                    <input type="search" maxLength={70} className="h-12 min-w-0 rounded-md border bg-background px-3 text-sm md:h-9" value={leadSearch} onChange={(event) => { setLeadSearch(event.target.value); setSelectedLeadId(''); setLeadLinkError(''); }} placeholder="Client name or phone" />
                  </label>
                  <label className="mt-3 grid gap-1 text-xs">Choose matching lead
                    <select className="h-12 min-w-0 rounded-md border bg-background px-3 text-sm md:h-9" value={selectedLeadId} onChange={(event) => setSelectedLeadId(event.target.value)} disabled={!matchingLeads.length || linkExistingLead.isPending}>
                      <option value="">Select a lead</option>
                      {matchingLeads.map((lead) => <option key={lead.id} value={lead.id}>{lead.name} · {lead.agent_key === 'company' ? 'Company Leads' : 'Staff pipeline'}{lead.contact ? ` · ${lead.contact}` : ''}</option>)}
                    </select>
                  </label>
                  {!searchFilter && <p className="mt-1 text-xs text-muted-foreground">Enter a name or at least three digits from the stored phone number.</p>}
                  {searchingLeads && <p role="status" className="mt-1 text-xs text-muted-foreground">Searching eligible leads…</p>}
                  {currentMatches && !matchingLeads.length && <p role="status" className="mt-1 text-xs text-muted-foreground">No matching leads. Check the name or try the phone number as stored.</p>}
                  {currentMatches?.more && <p className="mt-1 text-xs text-muted-foreground">Showing the first 30 matches. Refine your search to find the exact lead.</p>}
                  {searchError && <p role="alert" className="mt-2 text-xs text-destructive">Could not search eligible leads. <button type="button" className="underline" onClick={() => void eligibleLeads.refetch()}>Retry lead search</button></p>}
                  <Button type="button" className="mt-3" disabled={!selectedLead || linkExistingLead.isPending} onClick={() => void attachExistingLead()}>{linkExistingLead.isPending ? 'Linking…' : 'Link selected lead'}</Button>
                  {leadLinkError && <p role="alert" className="mt-2 text-xs text-destructive">{leadLinkError}</p>}
                </div>}
              </>}
            </>}
          </div>
          <div><p className="font-medium">Client feedback and site manager review</p><div className="mt-2 flex flex-wrap gap-2"><Button asChild variant="outline"><SiteVisitRouteLink href={`/dashboard/site-visits/experience?date=${visit.visitDate}&visit=${visit.id}`}><ExternalLink className="size-4" /> Open this client’s feedback</SiteVisitRouteLink></Button><Button asChild variant="outline"><SiteVisitRouteLink href={`/dashboard/site-visits/experience/reports?date=${visit.visitDate}`}><ExternalLink className="size-4" /> Open this day’s report</SiteVisitRouteLink></Button></div><p className="mt-2 text-muted-foreground">Review the separate client response and the site manager day report there.</p></div>
          <div><p className="font-medium">Visit authorization and cost</p><Button asChild variant="outline" className="mt-2"><SiteVisitRouteLink href={`/dashboard/site-visit-authorization?date=${encodeURIComponent(visit.visitDate)}`}><ExternalLink className="size-4" /> Open authorization for this date</SiteVisitRouteLink></Button><p className="mt-2 text-muted-foreground">Cost is recorded by the authorization workflow; this view does not infer an amount from the visit request.</p></div>
        </CardContent></Card>
      </div>
    </>}
  </main>;
}

