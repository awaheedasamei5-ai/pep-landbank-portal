"use client";

import { useEffect, useRef, useState } from 'react';
import { Archive } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import type { Config, Lead } from '../../../types/domain';
import { ExactQuotationPreview } from './ExactQuotationPreview';
import { usePrivateLeadQuotationArchive } from '../hooks/useQuotationPdf';
import { QuotationArchiveSaveRejected, type QuotationArchiveDraft, type QuotationArchiveVersion } from '../lib/privateQuotationArchive';

function errorMessage(reason: unknown) {
  return reason instanceof Error ? reason.message : 'The quotation archive could not be confirmed.';
}

/** This component is mounted only for active Management on a verified exact
 * client Documents tab; database functions independently enforce that scope. */
export function SaveLeadQuotationOriginal({ lead, config }: { lead: Lead; config: Config }) {
  const { prepare, saveOriginal } = usePrivateLeadQuotationArchive();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<QuotationArchiveDraft>();
  const [preview, setPreview] = useState<string>();
  const [previewReady, setPreviewReady] = useState(false);
  const [saved, setSaved] = useState<QuotationArchiveVersion>();
  const [error, setError] = useState('');
  const [rejected, setRejected] = useState(false);
  const [busy, setBusy] = useState<'preview' | 'save'>();
  const inFlight = useRef(false);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  useEffect(() => {
    if (!draft) return;
    const url = URL.createObjectURL(draft.exactPdf);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [draft]);

  async function run<T>(kind: 'preview' | 'save', action: () => Promise<T>, confirm: (result: T) => void) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(kind);
    setError('');
    try {
      const result = await action();
      if (active.current) confirm(result);
    } catch (reason) {
      if (active.current) {
        setError(errorMessage(reason));
        setRejected(reason instanceof QuotationArchiveSaveRejected);
      }
    } finally {
      inFlight.current = false;
      if (active.current) setBusy(undefined);
    }
  }
  function setDialogVisible(visible: boolean) {
    if (inFlight.current) return;
    if (!visible) {
      setDraft(undefined);
      setPreview(undefined);
      setPreviewReady(false);
      setSaved(undefined);
      setError('');
      setRejected(false);
    }
    setOpen(visible);
  }

  return (
    <Dialog open={open} onOpenChange={setDialogVisible}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline"><Archive aria-hidden="true" />Save original quotation</Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Save original quotation</DialogTitle>
          <DialogDescription>
            For {lead.name}. Preview a quotation from the current saved record, then choose whether to keep that exact PDF in this client’s private archive. This does not approve it, issue it or send it to the client.
          </DialogDescription>
        </DialogHeader>
        {!draft && <p className="text-sm text-muted-foreground">This does not recover earlier quotations. Nothing is saved by opening this dialog or making a preview.</p>}
        {draft && <ExactQuotationPreview bytes={draft.exactPdf} onReady={setPreviewReady} />}
        {preview && <a href={preview} target="_blank" rel="noopener noreferrer" className="text-sm underline underline-offset-4">Open the same preview in a new tab</a>}
        {busy && <p role="status" className="text-sm">{busy === 'preview' ? 'Preparing the quotation preview…' : 'Confirming the archived copy…'}</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {saved && <p role="status" className="text-sm">Original saved privately as version {saved.version}. It was not sent.</p>}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => setDialogVisible(false)} disabled={!!busy}>{saved ? 'Close' : 'Cancel'}</Button>
          {!draft && <Button type="button" onClick={() => { void run('preview', () => prepare({ lead, config }), setDraft); }} disabled={!!busy}>Prepare preview</Button>}
          {draft && !saved && <Button type="button" onClick={() => { void run('save', () => saveOriginal(draft), setSaved); }} disabled={!!busy || !previewReady || rejected}>{error ? 'Retry saving this original' : 'Save this exact PDF'}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
