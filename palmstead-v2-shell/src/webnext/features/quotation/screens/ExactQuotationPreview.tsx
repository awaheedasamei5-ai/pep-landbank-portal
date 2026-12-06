"use client";

import { useEffect, useRef, useState } from 'react';

/** Render exact prepared bytes locally. A native PDF iframe can silently
 * download instead of previewing on browsers without an embedded viewer. */
export function ExactQuotationPreview({ bytes, onReady }: { bytes: Blob; onReady: (ready: boolean) => void }) {
  const pages = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  useEffect(() => {
    let stopped = false;
    let destroy: (() => Promise<void>) | undefined;
    const container = pages.current;
    onReady(false);
    void (async () => {
      try {
        const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
        const data = new Uint8Array(await bytes.arrayBuffer());
        if (stopped || !container) return;
        pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/legacy/build/pdf.worker.min.mjs', import.meta.url).toString();
        const task = pdfjs.getDocument({ data, isEvalSupported: false });
        destroy = () => task.destroy();
        const pdf = await task.promise;
        if (pdf.numPages < 1 || pdf.numPages > 12) throw new Error('Quotation page count outside preview limits.');
        const rendered = document.createDocumentFragment();
        for (let i = 1; i <= pdf.numPages; i++) {
          if (stopped) return;
          const page = await pdf.getPage(i);
          const natural = page.getViewport({ scale: 1 });
          const viewport = page.getViewport({ scale: Math.min(1.65, 1550 / Math.max(natural.width, natural.height)) });
          const canvas = document.createElement('canvas');
          const canvasContext = canvas.getContext('2d', { alpha: false });
          if (!canvasContext) throw new Error('Quotation preview is not available in this browser.');
          canvas.width = Math.ceil(viewport.width);
          canvas.height = Math.ceil(viewport.height);
          canvas.className = 'mx-auto block h-auto max-w-full bg-white';
          canvas.setAttribute('role', 'img');
          canvas.setAttribute('aria-label', `Quotation preview page ${i} of ${pdf.numPages}`);
          await page.render({ canvas, canvasContext, viewport }).promise;
          rendered.append(canvas);
        }
        if (stopped) return;
        container.replaceChildren(rendered);
        setState('ready');
        onReady(true);
      } catch {
        if (stopped) return;
        setState('failed');
      } finally {
        if (destroy) void destroy().catch(() => undefined);
      }
    })();
    return () => {
      stopped = true;
      if (destroy) void destroy().catch(() => undefined);
      container?.replaceChildren();
    };
  }, [bytes, onReady]);

  return (
    <>
      {state === 'loading' && <p role="status" className="text-sm">Rendering the exact PDF preview…</p>}
      {state === 'failed' && <p role="alert" className="text-sm text-destructive">The PDF could not be previewed here. No original has been saved.</p>}
      <div ref={pages} aria-label="Exact quotation PDF preview" className={state === 'ready' ? 'max-h-[48dvh] space-y-3 overflow-auto rounded-md border bg-muted p-2' : 'hidden'} />
    </>
  );
}
