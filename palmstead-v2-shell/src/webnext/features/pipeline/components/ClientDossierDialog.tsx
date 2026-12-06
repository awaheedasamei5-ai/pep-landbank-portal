'use client';

import { useEffect, useRef, useState } from 'react';
import { FileDown } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { requireSupabase } from '@/lib/supabase.client';

import { useSessionStore } from '../../../auth/useSessionStore';
import { downloadBlob } from '../../../shared/lib/download';
import { DossierArchiveError } from '../lib/clientDossierArchive';
import { DOSSIER_SECTIONS, DossierReadError, prepareClientDossier, type DossierSectionId } from '../lib/clientDossier';

const DOCUMENT_PACKET: DossierSectionId[] = ['identity', 'quotations', 'contracts', 'plots', 'payments'];
const SECTION_ORDER: DossierSectionId[] = [...DOCUMENT_PACKET, 'kyc', 'conversations', 'schedule'];
const orderedSections = SECTION_ORDER.map((id) => DOSSIER_SECTIONS.find((section) => section.id === id)!);

export function ClientDossierDialog({ leadId }: { leadId: string }) {
  const profile = useSessionStore((state) => state.profile);
  if (!profile?.active) return null;
  return <ClientDossierPanel key={`${leadId}:${profile.key}:${profile.role}`} leadId={leadId} />;
}

function ClientDossierPanel({ leadId }: { leadId: string }) {
  const request = useRef<AbortController | null>(null);
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<DossierSectionId[]>(DOCUMENT_PACKET);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => () => request.current?.abort(), []);

  function onOpenChange(next: boolean) {
    request.current?.abort();
    request.current = null;
    setOpen(next);
    setSelected(DOCUMENT_PACKET);
    setBusy(false);
    setError('');
  }

  async function download() {
    if (request.current || !selected.length) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError('');
    try {
      const db = requireSupabase();
      const [{ dossier, verifyBeforeDownload }, render] = await Promise.all([
        prepareClientDossier(db, leadId, selected, controller.signal),
        import('../lib/clientDossierPdf'),
      ]);
      const font = await render.loadDossierFont(controller.signal);
      const pdf = await render.renderPipelineClientDossier(dossier, font, controller.signal);
      await verifyBeforeDownload();
      controller.signal.throwIfAborted();
      downloadBlob(pdf, 'Palmstead_Pipeline_Client_Dossier.pdf');
      onOpenChange(false);
    } catch (cause) {
      if (!controller.signal.aborted) {
        setError(cause instanceof DossierReadError || cause instanceof DossierArchiveError ? cause.message : 'The client record could not be prepared. No PDF was saved. Try again.');
      }
    } finally {
      if (request.current === controller) {
        controller.abort();
        request.current = null;
        setBusy(false);
      }
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="outline">
          <FileDown aria-hidden="true" />
          Export client PDF
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Export this Pipeline record</DialogTitle>
          <DialogDescription>
            The document packet starts with the client profile, then quotations, contracts, allocations, and payments. It includes only files your account can access.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" disabled={busy}
            aria-pressed={selected.length === DOCUMENT_PACKET.length && DOCUMENT_PACKET.every((id) => selected.includes(id))}
            onClick={() => { setError(''); setSelected(DOCUMENT_PACKET); }}>Document packet</Button>
          <Button type="button" size="sm" variant="outline" disabled={busy}
            aria-pressed={selected.length === 1 && selected[0] === 'identity'}
            onClick={() => { setError(''); setSelected(['identity']); }}>Profile only</Button>
        </div>
        <fieldset disabled={busy} className="space-y-1">
          <legend className="sr-only">PDF sections</legend>
          {orderedSections.map(({ id, label, help }) => (
            <label key={id} className="flex cursor-pointer items-start gap-3 rounded-md px-2 py-2 hover:bg-muted/70">
              <input
                type="checkbox"
                checked={selected.includes(id)}
                className="mt-1 size-4 shrink-0 accent-primary focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2"
                onChange={(event) => {
                  const checked = event.target.checked;
                  setError('');
                  setSelected((current) => checked ? [...current, id] : current.filter((value) => value !== id));
                }}
                aria-labelledby={`client-pdf-label-${id}`}
                aria-describedby={`client-pdf-help-${id}`}
              />
              <span className="min-w-0">
                <span id={`client-pdf-label-${id}`} className="block font-medium text-sm leading-5">{label}</span>
                <span id={`client-pdf-help-${id}`} className="block text-muted-foreground text-xs leading-4">{help}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <p className="text-muted-foreground text-xs">Saved originals appear in their matching section. Missing or unavailable files are marked, not recreated. Originals may contain sensitive information; KYC is optional.</p>
        {error && <p role="alert" className="font-medium text-destructive text-sm">{error}</p>}
        {busy && <p role="status" className="sr-only">Preparing the selected sections</p>}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="button" disabled={busy || !selected.length} onClick={download}>
            {busy ? 'Preparing PDF…' : 'Download PDF'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
