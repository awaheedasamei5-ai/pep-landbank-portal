"use client";

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDownRight, ArrowUpRight, CalendarCheck, CalendarDays, CalendarRange, ChevronLeft, ChevronRight, ClipboardCheck, Clock3, FileCheck2, Palmtree, Plus, UserRoundCheck } from 'lucide-react';
import { requireSupabase } from '@/lib/supabase.client';
import { useSessionStore } from '../../../auth/useSessionStore';
import { CompLeaveReportPicker, readCompLeaveSelection, useCompLeaveReportOptions } from '../components/CompLeaveReportPicker';
import { CompLeaveReportVerification, CompLeaveReviewReports, useCompLeaveReviewReports } from '../components/CompLeaveReviewReports';
import { DutyRosterPreview } from '../components/DutyRosterPreview';
import { SiteVisitBackLink } from '../components/SiteVisitBackLink';
import { dutyScheduleCsv } from '../lib/dutyScheduleCsv';
import styles from './SiteVisitDutiesScreen.module.css';

type Duty = { id: string; duty_date: string; site: string; manager_id: string; manager_key: string; manager_name: string;
  status: 'scheduled' | 'submitted' | 'completed' | 'cancelled'; note: string; completion_note: string | null };
type Person = { id: string; agent_key: string; name: string; active: boolean };
type Member = { profile_id: string; active: boolean };
type CompUnit = { id: string; manager_id: string; duty_date: string; request_id: string | null; used_at: string | null };
type CompRequest = { id: string; manager_id: string; leave_date: string; reason: string; report_evidence_required: boolean; status: 'pending' | 'approved' | 'declined' | 'cancelled'; created_at: string; decision_note: string | null };
const monthFormat = new Intl.DateTimeFormat('en-GH', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const dayFormat = new Intl.DateTimeFormat('en-GH', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const dateLabel = (iso: string) => dayFormat.format(new Date(`${iso}T12:00:00Z`));
const isWeekend = (iso: string) => [0, 6].includes(new Date(`${iso}T12:00:00Z`).getUTCDay());

export function SiteVisitDutiesScreen() {
  const profile = useSessionStore((s) => s.profile);
  const isManagement = profile?.role === 'manager';
  const queryClient = useQueryClient();
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [managerKey, setManagerKey] = useState('');
  const [dutyDate, setDutyDate] = useState('');
  const [site, setSite] = useState('Royal Palm Enclave');
  const [note, setNote] = useState('');
  const [action, setAction] = useState<{ duty: Duty; kind: 'submit' | 'verify' | 'return' | 'cancel' } | null>(null);
  const [actionNote, setActionNote] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [compDate, setCompDate] = useState('');
  const [compReason, setCompReason] = useState('');
  const [chosenReports, setChosenReports] = useState<[string, string]>(['', '']);
  const [compAction, setCompAction] = useState<{ request: CompRequest; approve: boolean } | null>(null);
  const [compDecisionNote, setCompDecisionNote] = useState('');
  const reviewReports = useCompLeaveReviewReports(isManagement ? profile?.key : undefined, compAction?.request.id);
  const canDecide = reviewReports.isSuccess && !reviewReports.isFetching &&
    reviewReports.data.length === (compAction?.request.report_evidence_required ? 2 : 0);
  const year = Number(month.slice(0, 4));
  const { data: canAccess, isPending: accessPending, isError: accessFailed, refetch: retryAccess } = useQuery({ queryKey: ['siteDutyAccess', profile?.key], enabled: !!profile?.key,
    queryFn: async () => { const { data, error } = await requireSupabase().rpc('site_visit_duty_is_manager'); if (error) throw error; return data === true; } });
  useEffect(() => {
    if (!canAccess) return;
    const target = window.location.hash.slice(1);
    if (['site-visit-roster', 'site-visit-provisional-rota', 'site-visit-leave', 'site-visit-duty-reports'].includes(target)) {
      document.getElementById(target)?.scrollIntoView({ block: 'start' });
    }
  }, [canAccess]);
  const reportOptions = useCompLeaveReportOptions(canAccess === true ? profile?.key : undefined);
  const reportSelection = reportOptions.isSuccess && !reportOptions.isFetching
    ? readCompLeaveSelection(reportOptions.data, chosenReports) : null;
  const people = useQuery({ queryKey: ['siteDutyPeople', profile?.key], enabled: canAccess === true,
    queryFn: async () => { const { data, error } = await requireSupabase().from('profiles').select('id,agent_key,name,active').eq('active',true).order('name'); if (error) throw error; return (data ?? []) as Person[]; } });
  const members = useQuery({ queryKey: ['siteDutyMembers', profile?.key], enabled: canAccess === true,
    queryFn: async () => { const { data, error } = await requireSupabase().from('site_visit_duty_managers').select('profile_id,active'); if (error) throw error; return (data ?? []) as Member[]; } });
  const duties = useQuery({ queryKey: ['siteDuties', profile?.key, year], enabled: canAccess === true,
    queryFn: async () => { const { data, error, count } = await requireSupabase().from('site_visit_manager_duties')
      .select('id,duty_date,site,manager_id,manager_key,manager_name,status,note,completion_note', { count: 'exact' })
      .gte('duty_date',`${year}-01-01`).lte('duty_date',`${year}-12-31`).order('duty_date').order('id');
      if (error) throw error;
      return { rows: (data ?? []) as Duty[], complete: count !== null && count === (data ?? []).length }; } });
  const compUnits = useQuery({ queryKey: ['siteDutyCompUnits', profile?.key], enabled: canAccess === true,
    queryFn: async () => { const { data, error } = await requireSupabase().from('site_visit_comp_leave_units')
      .select('id,manager_id,duty_date,request_id,used_at').order('duty_date'); if (error) throw error; return (data ?? []) as CompUnit[]; } });
  const compRequests = useQuery({ queryKey: ['siteDutyCompRequests', profile?.key], enabled: canAccess === true,
    queryFn: async () => { const { data, error } = await requireSupabase().from('site_visit_comp_leave_requests')
      .select('id,manager_id,leave_date,reason,status,created_at,decision_note,report_evidence_required').order('created_at',{ascending:false});
      if (error) throw error; return (data ?? []) as CompRequest[]; } });
  const activeIds = useMemo(() => new Set((members.data ?? []).filter((row) => row.active).map((row) => row.profile_id)), [members.data]);
  const managers = useMemo(() => (people.data ?? []).filter((row) => activeIds.has(row.id)), [people.data, activeIds]);
  const visible = useMemo(() => (duties.data?.rows ?? []).filter((row) => row.duty_date.startsWith(month) && row.status !== 'cancelled'), [duties.data, month]);
  const myId = (people.data ?? []).find((row) => row.agent_key === profile?.key)?.id;
  const myWeekendCompleted = useMemo(() => new Set((duties.data?.rows ?? []).filter((row) => row.manager_id === myId && row.status === 'completed' && isWeekend(row.duty_date)).map((row) => row.duty_date)).size, [duties.data, myId]);
  const completedThisYear = (duties.data?.rows ?? []).filter((row) => row.status === 'completed' && isWeekend(row.duty_date));
  const availableUnits = (compUnits.data ?? []).filter((row) => row.manager_id === myId && !row.request_id).length;
  const pendingCompRequests = (compRequests.data ?? []).filter((row) => row.status === 'pending' && row.manager_id !== myId);
  const designatedForDuty = !!myId && activeIds.has(myId);
  const assign = useMutation({ mutationFn: async () => { const { error } = await requireSupabase().rpc('site_visit_assign_duty',
    { p_agent_key: managerKey, p_duty_date: dutyDate, p_site: site, p_note: note }); if (error) throw error; },
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ['siteDuties'] }); setDutyDate(''); setNote(''); setMessage('Duty assigned.'); } });

  function shiftMonth(delta: number) { const [y, m] = month.split('-').map(Number); const next = new Date(Date.UTC(y, m - 1 + delta, 1)); setMonth(next.toISOString().slice(0, 7)); }
  async function setMember(person: Person, active: boolean) {
    setBusy(true); setMessage('');
    try { const { error } = await requireSupabase().rpc('site_visit_set_duty_manager', { p_agent_key: person.agent_key, p_active: active });
      if (error) throw error; await Promise.all([queryClient.invalidateQueries({ queryKey: ['siteDutyMembers', profile?.key] }),
        queryClient.invalidateQueries({ queryKey: ['siteDuties'] })]); setMessage(`${person.name} ${active ? 'can now be scheduled' : 'removed from new assignments'}.`);
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Could not change Site Visit manager access.'); }
    finally { setBusy(false); }
  }
  async function submitAction() {
    if (!action) return;
    setBusy(true); setMessage('');
    try {
      const { error } = action.kind === 'submit'
        ? await requireSupabase().rpc('site_visit_submit_duty', { p_duty_id: action.duty.id, p_note: actionNote })
        : action.kind === 'cancel'
          ? await requireSupabase().rpc('site_visit_cancel_duty', { p_duty_id: action.duty.id, p_reason: actionNote })
          : await requireSupabase().rpc('site_visit_review_duty', { p_duty_id: action.duty.id, p_complete: action.kind === 'verify', p_note: actionNote });
      if (error) throw error;
      await queryClient.invalidateQueries({ queryKey: ['siteDuties'] }); setAction(null); setActionNote(''); setMessage('Duty updated.');
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Could not update duty.'); }
    finally { setBusy(false); }
  }
  async function requestCompLeave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setMessage('');
    if (busy || !reportSelection) return;
    setBusy(true);
    try {
      const [first, second] = reportSelection;
      const { error } = await requireSupabase().rpc('request_site_visit_comp_leave_with_reports',
        { p_leave_date: compDate, p_reason: compReason,
          p_first_unit_id: first.unit_id, p_first_report_version_id: first.report_version_id,
          p_second_unit_id: second.unit_id, p_second_report_version_id: second.report_version_id });
      if (error) throw error;
      setCompDate(''); setCompReason(''); setChosenReports(['', '']);
      setMessage('Site Visit leave request and both reports submitted to Management for review.');
      await Promise.all([queryClient.invalidateQueries({queryKey:['siteDutyCompUnits']}),
        queryClient.invalidateQueries({queryKey:['siteDutyCompRequests']}),
        queryClient.invalidateQueries({queryKey:['siteDutyCompReportOptions']})]);
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Could not request Site Visit leave.'); }
    finally { setBusy(false); }
  }
  async function decideCompLeave() {
    if (!compAction || !canDecide || busy) return; setBusy(true); setMessage('');
    try { const { error } = await requireSupabase().rpc(compAction.request.report_evidence_required ? 'site_visit_decide_report_backed_comp_leave' : 'site_visit_decide_comp_leave',
      { p_request_id: compAction.request.id, p_approve: compAction.approve, p_note: compDecisionNote }); if (error) throw error;
      await Promise.all([queryClient.invalidateQueries({queryKey:['siteDutyCompUnits']}),queryClient.invalidateQueries({queryKey:['siteDutyCompRequests']}),
        queryClient.invalidateQueries({queryKey:['attendanceSiteVisitLeave']}), queryClient.invalidateQueries({queryKey:['attendance-report']})]);
      setCompAction(null); setCompDecisionNote(''); setMessage('Site Visit leave decision saved.');
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Could not decide Site Visit leave.'); }
    finally { setBusy(false); }
  }
  async function cancelCompLeave(request: CompRequest) {
    setBusy(true); setMessage('');
    try { const { error } = await requireSupabase().rpc('site_visit_cancel_comp_leave',{p_request_id:request.id}); if (error) throw error;
      await Promise.all([queryClient.invalidateQueries({queryKey:['siteDutyCompUnits']}),queryClient.invalidateQueries({queryKey:['siteDutyCompRequests']}), queryClient.invalidateQueries({queryKey:['siteDutyCompReportOptions']})]);
      setMessage('Pending leave request cancelled; its two duty credits are available again.');
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Could not cancel request.'); }
    finally { setBusy(false); }
  }
  function downloadSchedule() {
    if (canAccess !== true || !duties.isSuccess || duties.isFetching || !duties.data.complete || !visible.length) return;
    const url = URL.createObjectURL(new Blob(["\uFEFF", dutyScheduleCsv(visible)], { type: 'text/csv;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `site-visit-duty-schedule-${month}.csv`;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  if (!profile) return <p className={styles.muted}>Sign in to see the Site Visit schedule.</p>;
  return <main className={styles.wrap}>
    <SiteVisitBackLink />
    <header className={styles.header}>
      <div className={styles.heroCopy}>
        <p className={styles.eyebrow}><span /> Palmstead / Site Visits</p>
        <h1>Manager duty schedule</h1>
        <p>See who is covering confirmed visits, plan the next rotation, and turn verified weekend duty into time off.</p>
      </div>
      <div className={styles.heroSteps} aria-label="Site Visit duty workflow">
        <div><CalendarCheck size={17} aria-hidden="true"/><span>Confirm visit</span></div>
        <div><FileCheck2 size={17} aria-hidden="true"/><span>Complete report</span></div>
        <div><Palmtree size={17} aria-hidden="true"/><span>Request leave</span></div>
      </div>
    </header>
    {accessPending && <p role="status" className={styles.muted}>Checking Site Visit duty access…</p>}
    {accessFailed && <p role="alert" className={styles.panel}>Could not check duty access. <button type="button" onClick={() => void retryAccess()}>Retry</button></p>}
    {canAccess === false && <p role="alert" className={styles.panel}>Only designated Site Visit managers and Management can view this schedule.</p>}
    {canAccess && <>
      <nav aria-label="Site Visit duty actions" className={styles.jumpLinks}>
        <a href="/dashboard/site-visits/new" className={styles.newRequest}><Plus size={18} aria-hidden="true"/><span>Log a site visit request</span><ArrowUpRight size={15} aria-hidden="true"/></a>
        <a href="#site-visit-roster"><CalendarCheck size={18} aria-hidden="true"/><span>Confirmed roster</span><ArrowDownRight size={15} aria-hidden="true"/></a>
        <a href="#site-visit-provisional-rota"><CalendarRange size={18} aria-hidden="true"/><span>Provisional rota</span><ArrowDownRight size={15} aria-hidden="true"/></a>
        <a href="#site-visit-duty-reports"><FileCheck2 size={18} aria-hidden="true"/><span>{isManagement ? 'Duty calendar & reports' : 'My duties & reports'}</span><ArrowDownRight size={15} aria-hidden="true"/></a>
        <a href="#site-visit-leave"><Palmtree size={18} aria-hidden="true"/><span>{isManagement && !designatedForDuty ? 'Review Site Visit leave' : 'Request Site Visit leave'}</span><ArrowDownRight size={15} aria-hidden="true"/></a>
      </nav>
      {message && <p role="status" className={styles.message}>{message}</p>}
      <section className={styles.summary} aria-label="Duty summary">
        <div><CalendarDays size={17} aria-hidden="true"/><small>Scheduled · {monthFormat.format(new Date(`${month}-01T12:00:00Z`))}</small><strong>{duties.data?.complete && !duties.isError ? visible.filter((row) => row.status === 'scheduled').length : '—'}</strong></div>
        <div><Clock3 size={17} aria-hidden="true"/><small>Awaiting review · {year}</small><strong>{duties.data?.complete && !duties.isError ? duties.data.rows.filter((row) => row.status === 'submitted').length : '—'}</strong></div>
        <div><ClipboardCheck size={17} aria-hidden="true"/><small>Verified weekend duties · {year}</small><strong>{duties.data?.complete && !duties.isError ? (isManagement ? completedThisYear.length : myWeekendCompleted) : '—'}</strong></div>
        {!isManagement && <div><Palmtree size={17} aria-hidden="true"/><small>Site Visit leave days available</small><strong>{compUnits.isSuccess ? Math.floor(availableUnits / 2) : '—'}</strong></div>}
      </section>
      <DutyRosterPreview key={`${profile.key}:${profile.role}`} isManagement={isManagement} profileScope={`${profile.key}:${profile.role}`} />
      <section id="site-visit-duty-reports" className={styles.panel}><div className={styles.sectionHead}><div><h2><FileCheck2 size={19} aria-hidden="true"/>{isManagement ? 'Duty calendar & reports' : 'My duties & reports'}</h2><p>Open a duty to submit completion. Its Experience report is available after you submit completion.</p></div><div className={styles.monthNav}><button type="button" onClick={() => shiftMonth(-1)} aria-label="Previous month"><ChevronLeft size={18}/></button><strong>{monthFormat.format(new Date(`${month}-01T12:00:00Z`))}</strong><button type="button" onClick={() => shiftMonth(1)} aria-label="Next month"><ChevronRight size={18}/></button></div></div>
        <div className={styles.actions}><button type="button" onClick={downloadSchedule}
          disabled={!duties.isSuccess || duties.isFetching || !duties.data?.complete || !visible.length}>
          Download {monthFormat.format(new Date(`${month}-01T12:00:00Z`))} schedule (CSV)
        </button></div>
        {duties.isSuccess && !duties.data.complete && <p role="alert">The schedule is incomplete. Download is unavailable.</p>}
        {duties.isLoading ? <p className={styles.muted}>Loading duties…</p> : duties.error ? <p role="alert">Could not load duties. Refresh this page.</p> : visible.length === 0 ? (duties.data?.complete ? <p className={styles.muted}>No assigned duties for this month. Provisional coverage does not count as a visit.</p> : null) : <div className={styles.dutyList}>{visible.map((row) => <article className={styles.duty} key={row.id}><div className={styles.date}><strong>{dateLabel(row.duty_date)}</strong><small>{isWeekend(row.duty_date) ? 'Weekend' : 'Weekday'}</small></div><div><strong>{row.manager_name}</strong><p>{row.site}</p>{row.completion_note && <small>{row.completion_note}</small>}</div><div className={styles.dutyEnd}><span className={styles.status} data-status={row.status}>{row.status}</span><div className={styles.actions}>{(row.status === 'submitted' || row.status === 'completed') && row.manager_id === myId && <a className="text-sm text-primary underline" href={`/dashboard/site-visits/duties/report?duty=${encodeURIComponent(row.id)}`}>Private Experience report</a>}{row.status === 'scheduled' && row.manager_id === myId && <button type="button" onClick={() => {setAction({duty:row,kind:'submit'});setActionNote('');}}>Submit completion</button>}{row.status === 'submitted' && isManagement && <><button type="button" onClick={() => {setAction({duty:row,kind:'verify'});setActionNote('');}}>Verify</button><button type="button" onClick={() => {setAction({duty:row,kind:'return'});setActionNote('');}}>Return</button></>}{isManagement && ['scheduled','submitted'].includes(row.status) && <button type="button" onClick={() => {setAction({duty:row,kind:'cancel'});setActionNote('');}}>Cancel</button>}</div></div></article>)}</div>}
      </section>
      <section id="site-visit-leave" className={styles.panel} aria-label="Site Visit compensatory leave"><div className={styles.sectionHead}><div><h2><Palmtree size={19} aria-hidden="true"/> Weekend duty leave</h2><p>Two verified Saturday or Sunday duties earn one separate working day. Dates can come from different weekends; annual leave is unaffected.</p></div></div>
        {compUnits.isLoading || compRequests.isLoading ? <p className={styles.muted}>Loading leave balance…</p> : compUnits.error || compRequests.error ? <p role="alert">Could not load the leave balance. Refresh this page.</p> : <>
          {isManagement ? <div className={styles.compList}><p className={styles.muted}>{pendingCompRequests.length} awaiting Management review</p>{pendingCompRequests.map((row) => <article className={styles.compRow} key={row.id}><div><strong>{(people.data ?? []).find((p) => p.id===row.manager_id)?.name ?? 'Site manager'}</strong><p>{dateLabel(row.leave_date)} · {row.reason}</p></div><div className={styles.actions}><button type="button" onClick={() => {setCompAction({request:row,approve:true});setCompDecisionNote('');}}>Approve</button><button type="button" onClick={() => {setCompAction({request:row,approve:false});setCompDecisionNote('');}}>Decline</button></div></article>)}{pendingCompRequests.length===0 && <p className={styles.muted}>No pending Site Visit leave requests.</p>}</div> : null}
          {(!isManagement || designatedForDuty) && <><p className={styles.muted}>{availableUnits} verified, unused duty credit{availableUnits===1?'':'s'} · {Math.floor(availableUnits/2)} day{availableUnits<4?'':'s'} available. Credits are reserved while a request awaits review.</p>
          {availableUnits < 2 && <p className={styles.muted}>To request leave, complete your two weekend duties, open the Experience report for each duty, and wait for Management to verify both duties. Then attach both completed reports below.</p>}
          <h3>Request Site Visit leave</h3><form className={styles.compForm} onSubmit={(event) => void requestCompLeave(event)}><label>Working day to take<input required type="date" min={new Date(Date.now()+86400000).toISOString().slice(0,10)} value={compDate} onChange={(event) => setCompDate(event.target.value)}/></label><label>Reason<textarea required minLength={5} value={compReason} onChange={(event) => setCompReason(event.target.value)}/></label>{reportOptions.isError ? <div role="alert" className="col-span-full">Eligible reports could not be loaded. <button type="button" onClick={() => void reportOptions.refetch()}>Retry</button></div>
          : reportOptions.isPending || reportOptions.isFetching ? <p role="status" className="col-span-full">Checking completed reports…</p>
          : <CompLeaveReportPicker options={reportOptions.data} selected={chosenReports} setSelected={setChosenReports} disabled={busy} />}
          <button type="submit" disabled={busy || availableUnits<2 || !reportSelection}>Submit leave request to Management</button></form><div className={styles.compList}><h3>My requests</h3>{(compRequests.data ?? []).filter((row) => row.manager_id === myId).map((row) => <article className={styles.compRow} key={row.id}><div><strong>{dateLabel(row.leave_date)}</strong><p>{row.reason}</p>{row.decision_note && <small>{row.decision_note}</small>}</div><div className={styles.dutyEnd}><span className={styles.status} data-status={row.status}>{row.status}</span>{row.status==='pending' && <button type="button" disabled={busy} onClick={() => void cancelCompLeave(row)}>Cancel</button>}</div></article>)}{!(compRequests.data ?? []).some((row) => row.manager_id === myId) && <p className={styles.muted}>No requests yet.</p>}</div></>}
        </>}
        {isManagement && myId && <CompLeaveReportVerification scope={myId} />}
      </section>
      {isManagement && <div className={styles.manageGrid}><section className={styles.panel}><div className={styles.sectionHead}><h2><UserRoundCheck size={18}/> Site Visit managers</h2></div><p className={styles.muted}>Designate staff who can be assigned a visit day. Existing assignments remain in the audit history if access changes.</p><div className={styles.memberList}>{(people.data ?? []).map((person) => <label key={person.id}><span>{person.name}</span><input type="checkbox" checked={activeIds.has(person.id)} disabled={busy} onChange={(event) => void setMember(person,event.target.checked)} /></label>)}</div></section>
        <section className={styles.panel}><h2><Plus size={18}/> Assign a duty</h2><form className={styles.form} onSubmit={(event) => {event.preventDefault();setMessage('');assign.mutate();}}><label>Site manager<select required value={managerKey} onChange={(event) => setManagerKey(event.target.value)}><option value="">Choose a manager</option>{managers.map((person) => <option value={person.agent_key} key={person.id}>{person.name}</option>)}</select></label><label>Visit date<input required type="date" min={new Date().toISOString().slice(0,10)} value={dutyDate} onChange={(event) => setDutyDate(event.target.value)}/></label><label>Site<input required value={site} onChange={(event) => setSite(event.target.value)}/></label><label>Note (optional)<textarea value={note} onChange={(event) => setNote(event.target.value)}/></label><button type="submit" disabled={assign.isPending || !managerKey}>Assign duty</button>{assign.error && <p role="alert">{assign.error.message}</p>}</form></section></div>}
      {action && <div className={styles.modalBackdrop}><section className={styles.modal} role="dialog" aria-modal="true" aria-label={`${action.kind} duty`}><h2><ClipboardCheck size={19}/> {action.kind === 'submit' ? 'Submit completed duty' : action.kind === 'verify' ? 'Verify completed duty' : action.kind === 'return' ? 'Return for correction' : 'Cancel assignment'}</h2><p>{action.duty.manager_name} · {dateLabel(action.duty.duty_date)} · {action.duty.site}</p><label>Reason or completion account<textarea value={actionNote} onChange={(event) => setActionNote(event.target.value)} autoFocus/></label><div className={styles.modalActions}><button type="button" onClick={() => setAction(null)}>Back</button><button type="button" disabled={busy || actionNote.trim().length < (action.kind === 'submit' ? 10 : 5)} onClick={() => void submitAction()}>Confirm</button></div></section></div>}
      {compAction && <div className={styles.modalBackdrop}><section className={styles.modal} role="dialog" aria-modal="true" aria-label="Review Site Visit leave"><h2>{compAction.approve ? 'Approve' : 'Decline'} Site Visit leave</h2><p>{dateLabel(compAction.request.leave_date)} · {compAction.request.reason}</p>
        {(reviewReports.isError || (reviewReports.isSuccess && !reviewReports.isFetching && !canDecide)) ? <div role="alert">Could not verify both reports. <button type="button" onClick={() => void reviewReports.refetch()}>Retry</button></div>
          : !canDecide ? <p role="status">Checking report attachments…</p>
          : <CompLeaveReviewReports key={compAction.request.id} reports={reviewReports.data ?? []} />}
        <label>Decision reason<textarea value={compDecisionNote} onChange={(event) => setCompDecisionNote(event.target.value)} autoFocus/></label><div className={styles.modalActions}><button type="button" onClick={() => setCompAction(null)}>Back</button><button type="button" disabled={busy || !canDecide || compDecisionNote.trim().length<5} onClick={() => void decideCompLeave()}>Save decision</button></div></section></div>}
    </>}
  </main>;
}
