"use client";

import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { requireSupabase } from '@/lib/supabase.client';
import { useAuthStore } from '@/stores/auth/auth-store';
import { sanitizePdfText } from '@/webnext/shared/lib/pdfText';

import { readCompleteRows, readForLeadIds } from '@/webnext/shared/lib/scopedEngagementRead';
import { ConversationSaveRejected, ConversationSaveUnconfirmed, isConversation, saveConversationOnce, type Conversation, type ConversationDraft } from '../lib/leadConversation';

const selectConversation = 'id,lead_id,author_key,channel,body,next_action,next_action_date,created_at';
type LeadOption = { id: string; label: string };
const channels = [
  ['call', 'Call'], ['meeting', 'Meeting'], ['site_visit', 'Site visit'],
  ['message', 'Message'], ['other', 'Other'],
] as const;

function ghanaTime(value: string) {
  return new Date(value).toLocaleString('en-GB', {
    timeZone: 'Africa/Accra', dateStyle: 'medium', timeStyle: 'short',
  });
}

function readableNotes(value: string) {
  return value.replace(/\\r\\n|\\n|\\r/g, '\n').replace(/\r\n/g, '\n');
}

export function LeadConversationTimeline(props: { leads: LeadOption[]; legacyNotes?: string | null; canRecord?: boolean }) {
  const viewer = useAuthStore((state) => state.profile);
  const scope = [...new Set(props.leads.map(({ id }) => id))].sort().join(',');
  // Discard unfinished text when the route, account or permission changes.
  return <ScopedConversationTimeline key={JSON.stringify([viewer?.key, viewer?.role, scope, props.canRecord])} {...props} />;
}

function ScopedConversationTimeline({ leads, legacyNotes, canRecord = true }: { leads: LeadOption[]; legacyNotes?: string | null; canRecord?: boolean }) {
  const queryClient = useQueryClient();
  const viewer = useAuthStore((state) => state.profile);
  const idsKey = [...new Set(leads.map((lead) => lead.id))].sort().join(',');
  const ids = useMemo(() => idsKey ? idsKey.split(',') : [], [idsKey]);
  const [selectedLead, setSelectedLead] = useState('');
  const [channel, setChannel] = useState<Conversation['channel']>('call');
  const [body, setBody] = useState('');
  const [nextAction, setNextAction] = useState('');
  const [nextDate, setNextDate] = useState('');
  const [composing, setComposing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const inFlight = useRef(false);
  const attempt = useRef<{ id: string; draft: ConversationDraft } | null>(null);
  const historyKey = useMemo(() => ['lead-conversations', idsKey, viewer?.key, viewer?.role] as const, [idsKey, viewer?.key, viewer?.role]);
  const activeViewer = !!viewer?.active && (viewer.role === 'agent' || viewer.role === 'manager');
  const activeLead = ids.includes(selectedLead) ? selectedLead : ids[0];
  const labels = useMemo(() => new Map(leads.map((lead) => [lead.id, lead.label])), [leads]);

  async function downloadHistory() {
    if (!visibleHistory || !viewer?.key) return;
    setExporting(true);
    setExportError(false);
    try {
      const [{ jsPDF }, { default: autoTable }] = await Promise.all([
        import('jspdf'), import('jspdf-autotable'),
      ]);
      const doc = new jsPDF({ unit: 'mm', format: 'a4' });
      doc.setFillColor(11, 30, 61);
      doc.rect(0, 0, 210, 29, 'F');
      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(15);
      doc.text('Client conversation history', 14, 18);
      doc.setTextColor(40, 55, 70);
      doc.setFontSize(9);
      doc.text(sanitizePdfText(labels.get(activeLead) ?? 'Client'), 14, 39);
      doc.setFont('helvetica', 'normal');
      doc.text(`Generated ${ghanaTime(new Date().toISOString())} GMT`, 14, 45);
      const rows = visibleHistory.entries.filter((entry) => entry.lead_id === activeLead).map((entry) => [
        ghanaTime(entry.created_at) + ' GMT',
        sanitizePdfText(visibleHistory.names.get(entry.author_key) ?? entry.author_key),
        channels.find(([value]) => value === entry.channel)?.[1] ?? entry.channel,
        sanitizePdfText([entry.body, entry.next_action ? `Next step: ${entry.next_action}${entry.next_action_date ? ` (due ${entry.next_action_date})` : ''}` : ''].filter(Boolean).join('\n')),
      ]);
      autoTable(doc, {
        startY: 53,
        head: [['Recorded', 'Staff', 'Type', 'Discussion and agreed next step']],
        body: rows.length ? rows : [['-', '-', '-', 'No timestamped conversations recorded.']],
        styles: { fontSize: 8, cellPadding: 3, overflow: 'linebreak', valign: 'top' },
        headStyles: { fillColor: [11, 30, 61] },
        columnStyles: { 0: { cellWidth: 36 }, 1: { cellWidth: 30 }, 2: { cellWidth: 24 } },
        margin: { left: 14, right: 14, bottom: 18 },
      });
      if (legacyNotes?.trim()) {
        let y = Math.max(62, ((doc as typeof doc & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 53) + 13);
        if (y > 258) { doc.addPage(); y = 20; }
        doc.setTextColor(11, 30, 61);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(13);
        doc.text('Earlier lead notes', 14, y);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8);
        doc.text('These notes predate the timestamped history; their individual dates are not recorded.', 14, y + 7);
        y += 17;
        for (const line of doc.splitTextToSize(sanitizePdfText(readableNotes(legacyNotes)), 180) as string[]) {
          if (y > 276) { doc.addPage(); y = 20; }
          doc.text(line || ' ', 14, y);
          y += 5;
        }
      }
      const pages = doc.getNumberOfPages();
      for (let page = 1; page <= pages; page++) {
        doc.setPage(page);
        doc.setDrawColor(210, 220, 226);
        doc.line(14, 284, 196, 284);
        doc.setFontSize(7);
        doc.setTextColor(90, 105, 120);
        doc.text('PEP LANDBANK LTD  |  Confidential client record', 14, 289);
        doc.text(`${page} / ${pages}`, 196, 289, { align: 'right' });
      }
      const current = useAuthStore.getState().profile;
      if (current?.key !== viewer.key || current?.role !== viewer.role || current.active === false) return;
      doc.save(`client-conversations-${activeLead}.pdf`);
    } catch { setExportError(true); }
    finally { setExporting(false); }
  }

  const history = useQuery({
    queryKey: historyKey, enabled: ids.length > 0 && activeViewer, retry: false,
    queryFn: async ({ signal }) => {
      const db = requireSupabase();
      const entries = await readForLeadIds(ids, async (chunk) => {
        const allowed = new Set(chunk);
        return readCompleteRows<Conversation>(async (offset, limit) => {
          const { data, error, count } = await db.from('lead_conversations')
            .select(selectConversation, { count: 'exact' }).in('lead_id', chunk)
            .order('created_at', { ascending: false }).order('id', { ascending: false })
            .range(offset, offset + limit - 1).abortSignal(signal);
          if (error || !data || !data.every(isConversation)) throw new Error('Conversation history could not be loaded.');
          return { rows: data, total: count };
        }, (row) => allowed.has(row.lead_id));
      });
      entries.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || b.id.localeCompare(a.id));
      // A missing display name must not hide an otherwise valid history.
      const people = await readForLeadIds(entries.map(({ author_key }) => author_key), async (keys) => {
        const { data, error } = await db.from('profiles').select('agent_key,name').in('agent_key', keys).abortSignal(signal);
        return error ? [] : (data ?? []).filter((person) => keys.includes(person.agent_key));
      });
      return { entries, names: new Map(people.map((person) => [person.agent_key as string, person.name as string])) };
    },
  });
  const visibleHistory = activeViewer && history.isSuccess && history.isFetchedAfterMount ? history.data : undefined;

  useEffect(() => {
    if (!ids.length || ids.length > 20 || !activeViewer) return;
    const db = requireSupabase();
    let subscription = db.channel(`lead-conversations-${viewer?.key}-${idsKey}-${crypto.randomUUID()}`);
    for (const id of ids) {
      subscription = subscription.on('postgres_changes', {
        event: 'INSERT', schema: 'public', table: 'lead_conversations', filter: `lead_id=eq.${id}`,
      }, (event) => {
        if ((event.new as { lead_id?: string }).lead_id === id) void queryClient.invalidateQueries({ queryKey: historyKey, exact: true });
      });
    }
    subscription.subscribe();
    return () => { void db.removeChannel(subscription); };
  }, [ids, idsKey, queryClient, activeViewer, viewer?.key, historyKey]);

  const add = useMutation({
    mutationFn: async ({ id, draft }: { id: string; draft: ConversationDraft }) => {
      const db = requireSupabase();
      return saveConversationOnce({ id, draft,
        write: async () => {
          const { author_key: _author, ...values } = draft;
          const result = await db.from('lead_conversations').insert({ ...values, id }).select(selectConversation).maybeSingle();
          // Do not classify a timeout or duplicate-key response as rejected.
          // The server may have committed this same entry before returning it.
          if (result.error?.code === '42501' || result.error?.code === '23514' || result.error?.code === '23503') {
            throw new ConversationSaveRejected('Conversation not saved.');
          }
          return !result.error && isConversation(result.data) ? result.data : null;
        },
        lookup: async () => {
          const result = await db.from('lead_conversations').select(selectConversation)
            .eq('id', id).eq('lead_id', draft.lead_id).maybeSingle();
          return !result.error && isConversation(result.data) ? result.data : null;
        },
      });
    },
  });

  async function submit() {
    if (inFlight.current || !activeViewer || !viewer || !canRecord || !activeLead || !body.trim()) return;
    inFlight.current = true;
    try {
      const next = attempt.current ?? {
        id: crypto.randomUUID(),
        draft: {
          lead_id: activeLead, author_key: viewer.key, channel, body: body.trim(),
          next_action: nextAction.trim() || null, next_action_date: nextDate || null,
        },
      };
      attempt.current = next;
      await add.mutateAsync(next);
      attempt.current = null;
      setUnconfirmed(false);
      setBody(''); setNextAction(''); setNextDate(''); setComposing(false);
      await queryClient.invalidateQueries({ queryKey: historyKey, exact: true });
    } catch (error) {
      if (error instanceof ConversationSaveUnconfirmed) setUnconfirmed(true);
      else {
        attempt.current = null;
        setUnconfirmed(false);
      }
    } finally { inFlight.current = false; }
  }

  if (!ids.length || !activeViewer) return null;
  return <section className="min-w-0 rounded-2xl border border-border bg-card p-4 text-card-foreground sm:p-5" aria-label="Client conversations">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h2 className="text-base font-semibold">Conversation history</h2><p className="mt-1 text-sm text-muted-foreground">Record every discussion separately. The system stamps the time and author when you save it.</p></div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="rounded-md border px-3 py-2 text-sm font-medium hover:bg-accent disabled:opacity-50" disabled={!visibleHistory || exporting} onClick={() => void downloadHistory()}>{exporting ? 'Preparing PDF…' : 'Download history PDF'}</button>
        {canRecord && !composing && <button type="button" className="rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground" onClick={() => setComposing(true)}>Record discussion</button>}
      </div>
    </div>
    {composing && <form className="mt-4 grid gap-3 rounded-xl border bg-background p-3" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      <fieldset disabled={add.isPending || unconfirmed} className="grid gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        {leads.length > 1 && <label className="grid gap-1 text-sm">Lead<select className="min-w-0 rounded-md border bg-background p-2" value={activeLead} onChange={(event) => setSelectedLead(event.target.value)}>{leads.map((lead) => <option key={lead.id} value={lead.id}>{lead.label}</option>)}</select></label>}
        <label className="grid gap-1 text-sm">Conversation type<select className="rounded-md border bg-background p-2" value={channel} onChange={(event) => setChannel(event.target.value as Conversation['channel'])}>{channels.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      </div>
      <label className="grid gap-1 text-sm">What was discussed?<textarea className="min-h-28 w-full rounded-md border bg-background p-2" maxLength={5000} required value={body} onChange={(event) => setBody(event.target.value)} placeholder="Record the conversation and the client's response" /></label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-sm">Agreed next step (optional)<input className="min-w-0 rounded-md border bg-background p-2" maxLength={500} value={nextAction} onChange={(event) => setNextAction(event.target.value)} /></label>
        <label className="grid gap-1 text-sm">Next step due (optional)<input className="min-w-0 rounded-md border bg-background p-2" type="date" value={nextDate} onChange={(event) => setNextDate(event.target.value)} /></label>
      </div>
      </fieldset>
      {add.error && <p role="alert" className="text-sm text-destructive">{unconfirmed
        ? 'The save could not be confirmed. Retry this same draft to check or complete it without creating a duplicate.'
        : 'Could not save this conversation. Check your lead access and try again.'}</p>}
      <div className="flex flex-wrap justify-end gap-2"><button type="button" disabled={add.isPending || unconfirmed} className="rounded-md border px-3 py-2 text-sm disabled:opacity-50" onClick={() => { add.reset(); setComposing(false); }}>Cancel</button><button type="submit" disabled={!body.trim() || add.isPending} className="rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">{add.isPending ? 'Saving…' : unconfirmed ? 'Retry save' : 'Save conversation'}</button></div>
    </form>}
    {(history.isLoading || (!history.isError && !history.isFetchedAfterMount)) && <p className="mt-4 text-sm text-muted-foreground">Loading conversations…</p>}
    {history.error && <p role="alert" className="mt-4 text-sm text-destructive">Conversation history could not be loaded. <button type="button" className="ml-2 font-medium underline" onClick={() => { void history.refetch(); }}>Retry history</button></p>}
    {exportError && <p role="alert" className="mt-4 text-sm text-destructive">The PDF could not be prepared. Please try again.</p>}
    {visibleHistory?.entries.length === 0 && <p className="mt-4 text-sm text-muted-foreground">No timestamped conversations recorded yet. Earlier lead notes appear below when available.</p>}
    {legacyNotes?.trim() && <details className="mt-4 rounded-xl border bg-background p-3"><summary className="cursor-pointer text-sm font-medium">Earlier lead notes (date not recorded)</summary><p className="mt-3 whitespace-pre-wrap break-words text-sm text-muted-foreground">{readableNotes(legacyNotes)}</p></details>}
    <ol className="mt-4 space-y-3">{visibleHistory?.entries.map((entry) => <li key={entry.id} className="min-w-0 rounded-xl border bg-background p-3">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground"><span className="font-medium text-foreground">{visibleHistory.names.get(entry.author_key) ?? entry.author_key}</span><span>·</span><time dateTime={entry.created_at}>{ghanaTime(entry.created_at)} GMT</time><span>·</span><span>{channels.find(([value]) => value === entry.channel)?.[1] ?? entry.channel}</span>{leads.length > 1 && <><span>·</span><span>{labels.get(entry.lead_id) ?? 'Lead'}</span></>}</div>
      <p className="mt-2 whitespace-pre-wrap break-words text-sm">{entry.body}</p>
      {entry.next_action && <p className="mt-2 text-sm"><span className="font-medium">Next step:</span> {entry.next_action}{entry.next_action_date ? ` · due ${entry.next_action_date}` : ''}</p>}
    </li>)}</ol>
  </section>;
}

