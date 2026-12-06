'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, FileText } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { useSessionStore } from '../../../auth/useSessionStore';
import { getSupabaseClient } from '../../../data/client';
import { authorizationViewerScope, readAuthorizationFormById, readAuthorizationForms, readAuthorizationVisits, readCompleteAuthorizationRows } from '../lib/siteVisitAuthReadPlan';
import type { SiteVisit, WeeklyVisitForm } from '../../../types/domain';
import { costTotal, fmtLongDate, weekEndIso } from '../lib/siteVisitAuthLogic';
import styles from './LegacyCostEvidenceScreen.module.css';

type Evidence = {
  id: string;
  legacy_form_id: string;
  visit_date: string | null;
  proposed_amount: number | null;
  evidence_reference: string;
  note: string;
  proof_path: string;
  created_at: string;
  supersedes_id: string | null;
};

const extensions: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
};

function db() {
  const client = getSupabaseClient();
  if (!client) throw new Error('Sign in to review historical costs.');
  return client;
}

async function load(formId: string) {
  const client = db();
  const form = await readAuthorizationFormById(client, formId);
  if (!form || form.visitDate) throw new Error('This is not an undated legacy weekly form.');
  const weekEnd = weekEndIso(form.weekStart);
  const [visits, forms, evidence] = await Promise.all([
    readAuthorizationVisits(client, { start: form.weekStart, end: weekEnd }),
    readAuthorizationForms(client, form.weekStart),
    readCompleteAuthorizationRows<Evidence>((from, to) =>
      client.from('site_visit_legacy_cost_evidence').select('*', { count: 'exact' }).eq('legacy_form_id', formId)
        .order('created_at', { ascending: false }).order('id').range(from, to)),
  ]);
  const bookingDays = [...new Set(visits.map((visit) => visit.visitDate))].sort();
  const datedForms = forms.filter((item) => item.visitDate && bookingDays.includes(item.visitDate));
  return { form, visits, bookingDays, datedForms, evidence };
}

function bookingCount(visits: SiteVisit[], date: string) {
  return visits.filter((visit) => !visit.deletedAt && visit.visitDate === date).length;
}

export function LegacyCostEvidenceScreen({ formId }: { formId: string }) {
  const profile = useSessionStore((state) => state.profile);
  const demoMode = useSessionStore((state) => state.demoMode);
  const queryClient = useQueryClient();
  const [visitDate, setVisitDate] = useState('');
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [proof, setProof] = useState<File | null>(null);
  const [proofInputKey, setProofInputKey] = useState(0);
  const [correctsId, setCorrectsId] = useState('');
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const queryKey = ['legacy-cost-evidence', formId, ...authorizationViewerScope(profile, demoMode)] as const;
  const { data, isLoading, error, refetch } = useQuery({
    queryKey,
    queryFn: () => load(formId),
    enabled: profile?.role === 'manager' && !demoMode,
  });
  const currentEvidence = useMemo(() => {
    const superseded = new Set((data?.evidence ?? []).map((item) => item.supersedes_id).filter(Boolean));
    return (data?.evidence ?? []).filter((item) => !superseded.has(item.id));
  }, [data?.evidence]);

  const save = useMutation({
    mutationFn: async () => {
      if (!data || error || demoMode || profile?.role !== 'manager') throw new Error('Verify the weekly record before saving evidence.');
      if (!proof) throw new Error('Choose a PDF or image proof.');
      if (!extensions[proof.type] || proof.size > 5 * 1024 * 1024 || proof.size === 0) {
        throw new Error('Choose a PDF, JPEG or PNG file no larger than 5 MB.');
      }
      const evidenceReference = reference.trim();
      if (evidenceReference.length < 4 || evidenceReference.length > 120 || note.length > 2000) {
        throw new Error('Enter a reference of 4–120 characters and a note under 2,000 characters.');
      }
      const proposed = amount.trim() === '' ? null : Number(amount);
      if (proposed !== null && (!Number.isFinite(proposed) || proposed < 0 || !/^\d+(\.\d{1,2})?$/.test(amount))) {
        throw new Error('Enter a valid Ghana cedi amount with at most two decimal places.');
      }
      if (proposed !== null && !visitDate) throw new Error('Choose the booked date for a proposed amount.');
      if (visitDate && !data.bookingDays.includes(visitDate)) throw new Error('Choose a booked date in this week.');
      const client = db();
      const { data: userResult, error: authError } = await client.auth.getUser();
      if (authError || !userResult.user) throw new Error('Sign in again before adding cost evidence.');
      const id = crypto.randomUUID();
      const path = `${formId}/${userResult.user.id}/${id}.${extensions[proof.type]}`;
      const upload = await client.storage.from('site-visit-cost-evidence').upload(path, proof, {
        contentType: proof.type, upsert: false,
      });
      if (upload.error) throw upload.error;
      const saved = await client.from('site_visit_legacy_cost_evidence').insert({
        id, legacy_form_id: formId, visit_date: visitDate || null, proposed_amount: proposed,
        evidence_reference: evidenceReference, note: note.trim(), proof_path: path,
        created_by: userResult.user.id, supersedes_id: correctsId || null,
      });
      if (saved.error) {
        const check = await client.from('site_visit_legacy_cost_evidence').select('id').eq('id', id).maybeSingle();
        if (check.data) return;
        if (check.error) throw new Error(`Evidence status is uncertain. Check the timeline before retrying: ${check.error.message}`);
        const cleanup = await client.storage.from('site-visit-cost-evidence').remove([path]);
        if (cleanup.error) throw new Error(`${saved.error.message} The uploaded file needs Management cleanup.`);
        throw saved.error;
      }
    },
    onSuccess: async () => {
      setReference(''); setNote(''); setVisitDate(''); setAmount(''); setProof(null); setCorrectsId('');
      setProofInputKey((value) => value + 1);
      setMessage({ text: 'Evidence saved. The amount is still unverified and is excluded from approved cost reports.' });
      await queryClient.invalidateQueries({ queryKey });
    },
    onError: (reason) => setMessage({ text: reason instanceof Error ? reason.message : 'Evidence could not be saved.', error: true }),
  });

  const openProof = async (item: Evidence) => {
    if (opening || error) return;
    setOpening(item.id);
    setMessage(null);
    try {
      const result = await db().storage.from('site-visit-cost-evidence').createSignedUrl(item.proof_path, 60);
      if (result.error || !result.data?.signedUrl) throw result.error ?? new Error('File unavailable.');
      window.location.assign(result.data.signedUrl);
    } catch (reason) {
      setMessage({ text: reason instanceof Error ? reason.message : 'The proof could not be opened.', error: true });
    } finally {
      setOpening(null);
    }
  };

  return <main className={styles.wrap}>
    <Link href="/dashboard/site-visit-authorization/review" className={styles.back}><ArrowLeft size={16} /> Cost review</Link>
    <header className={styles.header}>
      <p className={styles.eyebrow}>Management · historical reconciliation</p>
      <h1>Review weekly evidence</h1>
      <p>Preserve the older form. Record each source document and the booked date it supports before approving dated costs.</p>
    </header>
    {profile?.role !== 'manager' ? <p className={styles.notice}>This page is available to Management only.</p> :
      demoMode ? <p className={styles.notice}>Switch to live data to review historical evidence.</p> : <>
        {isLoading && <p role="status">Loading the weekly record…</p>}
        {error && <p role="alert" className={styles.notice}>Could not load the record. <button type="button" onClick={() => void refetch()}>Try again</button></p>}
        {data && <div hidden={!!error}>
          <section className={styles.summary}>
            <div><span>Week of</span><strong>{fmtLongDate(data.form.weekStart)}</strong></div>
            <div><span>Legacy status</span><strong>{data.form.status}</strong></div>
            <div><span>Old estimate</span><strong>GHS {costTotal(data.form, 'Est').toLocaleString('en-GH')}</strong></div>
            <div><span>Confirmed actual</span><strong>Unknown</strong></div>
          </section>
          <p className={styles.notice}>An old estimate or uploaded document does not confirm cash paid. Proposed amounts below do not change Site Visit reports, client acquisition cost, or Finance.</p>
          <section className={styles.panel}>
            <h2>Reconciliation by visit day</h2>
            <p>Each booked day needs its own confirmed amount. Review the dated authorization before using a document again.</p>
            {data.bookingDays.length ? <div className={styles.dayGrid}>{data.bookingDays.map((date) => {
              const dayForms = data.datedForms.filter((item) => item.visitDate === date);
              const approved = dayForms.filter((item) => item.status === 'Finalized' && item.actualSubmittedAt);
              const proposals = currentEvidence.filter((item) => item.visit_date === date && item.proposed_amount !== null);
              const documents = currentEvidence.filter((item) => item.visit_date === date);
              const duplicateRisk = approved.length > 0 && proposals.length > 0;
              return <article key={date} className={styles.dayCard}>
                <div className={styles.dayHead}><strong>{fmtLongDate(date)}</strong><span>{bookingCount(data.visits, date)} booking(s)</span></div>
                <p>{documents.length} current source document(s) · {proposals.length} proposed amount(s)</p>
                <p>{approved.length ? `${approved.length} approved dated actual(s) · GHS ${approved.reduce((sum, item) => sum + costTotal(item, 'Act'), 0).toLocaleString('en-GH')}` : dayForms.length ? 'Dated form exists; actual still unapproved' : 'No dated authorization yet; actual unknown'}</p>
                {duplicateRisk && <p className={styles.caution}>Possible duplicate: a dated actual is already approved. Match source references before posting another cost.</p>}
                {proposals.length > 1 && <p className={styles.caution}>Several proposed amounts: check whether the documents describe the same expense.</p>}
                <Link href={`/dashboard/site-visit-authorization?date=${date}&section=costs`}>Review dated authorization</Link>
              </article>;
            })}</div> : <p>No active bookings were found for this week.</p>}
          </section>
          <div className={styles.columns}>
            <section className={styles.panel}>
              <h2>Add source evidence</h2>
              <p>Use a receipt, bank proof or approved expense document. If it covers several days, add one dated proposal per day and explain the split.</p>
              <form onSubmit={(event) => { event.preventDefault(); if (!save.isPending && !error) { setMessage(null); save.mutate(); } }}>
                <label>Document reference<input value={reference} onChange={(event) => setReference(event.target.value)} maxLength={120} required placeholder="Receipt or payment reference" /></label>
                <label>Booked date supported<select value={visitDate} onChange={(event) => setVisitDate(event.target.value)}>
                  <option value="">Week-wide or not yet known</option>
                  {data.bookingDays.map((date) => <option key={date} value={date}>{fmtLongDate(date)}</option>)}
                </select></label>
                <label>Proposed amount (GHS)<input value={amount} onChange={(event) => setAmount(event.target.value)} inputMode="decimal" placeholder="Leave blank if unknown" /></label>
                <label>Evidence and split explanation<textarea value={note} onChange={(event) => setNote(event.target.value)} maxLength={2000} rows={4} placeholder="What this document proves; explain any split across days" /></label>
                <label>Corrects an earlier entry<select value={correctsId} onChange={(event) => setCorrectsId(event.target.value)}>
                  <option value="">New evidence</option>
                  {currentEvidence.map((item) => <option value={item.id} key={item.id}>{item.evidence_reference} · {new Date(item.created_at).toLocaleString()}</option>)}
                </select></label>
                <label>Proof file (PDF, JPEG or PNG; 5 MB max)<input key={proofInputKey} type="file" accept="application/pdf,image/jpeg,image/png" required onChange={(event) => setProof(event.target.files?.[0] ?? null)} /></label>
                <button type="submit" disabled={save.isPending}>{save.isPending ? 'Saving evidence…' : 'Save evidence'}</button>
              </form>
              {message && <p role={message.error ? 'alert' : 'status'} className={styles.message}>{message.text}</p>}
            </section>
            <section className={styles.panel}>
              <h2>Evidence timeline</h2>
              {data.evidence.length === 0 ? <p>No source documents have been added. Actual spending remains unknown.</p> :
                <div className={styles.timeline}>{data.evidence.map((item) => <article key={item.id}>
                  <div className={styles.entryHead}><strong>{item.evidence_reference}</strong><span>{new Date(item.created_at).toLocaleString()}</span></div>
                  <p>{item.visit_date ? fmtLongDate(item.visit_date) : 'Week-wide date unresolved'} · {item.proposed_amount === null ? 'Amount unresolved' : `Proposed GHS ${Number(item.proposed_amount).toLocaleString('en-GH')}`}</p>
                  {item.note && <p>{item.note}</p>}
                  {item.supersedes_id && <small>Correction of {item.supersedes_id.slice(0, 8)}</small>}
                  <button type="button" disabled={!!opening} onClick={() => void openProof(item)}><FileText size={15} aria-hidden="true" /> {opening === item.id ? 'Opening proof…' : 'Open proof'}</button>
                </article>)}</div>}
            </section>
          </div>
        </div>}
      </>}
  </main>;
}

