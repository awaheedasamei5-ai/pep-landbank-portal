"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import styles from "./ContractPdfPreview.module.css";

export type PdfReviewProgress = {
  pages: readonly number[];
  failedPage: number | null;
  resumePage: number;
  complete: boolean;
};

type PreviewProps = {
  /** Immutable snapshot of the same PDF bytes, not a URL or a saved record. */
  pdf: Uint8Array;
  filename: string;
  /** Caller must associate progress with these exact prepared bytes. */
  progress?: PdfReviewProgress;
  onClose: (progress: PdfReviewProgress) => void;
  /** Optional explicit download for standalone flows without an issuance step. */
  onDownload?: () => void;
};

type PdfRuntime = Pick<typeof import("pdfjs-dist"), "getDocument" | "GlobalWorkerOptions" | "version">;
let runtimeLoad: Promise<PdfRuntime> | null = null;

function loadPdfRuntime(): Promise<PdfRuntime> {
  const host = window as Window & { palmsteadContractPdfRuntime?: PdfRuntime };
  if (host.palmsteadContractPdfRuntime) return Promise.resolve(host.palmsteadContractPdfRuntime);
  if (!runtimeLoad) runtimeLoad = new Promise<PdfRuntime>((resolve, reject) => {
    const script = window.document.createElement("script");
    script.type = "module";
    script.src = "/api/contract-pdf-runtime.mjs";
    script.onload = () => {
      script.remove();
      if (host.palmsteadContractPdfRuntime) resolve(host.palmsteadContractPdfRuntime);
      else reject(new Error("The PDF browser module did not initialize."));
    };
    script.onerror = () => { script.remove(); reject(new Error("The PDF browser module could not load.")); };
    window.document.head.append(script);
  }).catch((error: unknown) => { runtimeLoad = null; throw error; });
  return runtimeLoad;
}

const PIXEL_BUDGET = 4_000_000;
const ZOOM_LEVELS = [1, 1.25, 1.5, 2, 3];

type DocumentState =
  | { pdf: Uint8Array; document: PDFDocumentProxy }
  | { pdf: Uint8Array; error: true };

type PageState = {
  key: string;
  document: PDFDocumentProxy;
} & ({ canvas: HTMLCanvasElement; plainText: string | null } | { error: true });

export function ContractPdfPreview({ pdf, filename, progress, onClose, onDownload }: PreviewProps) {
  const headingId = useId();
  const descriptionId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const [openedPages, setOpenedPages] = useState<readonly number[]>(progress?.pages ?? []);
  const [failedPage, setFailedPage] = useState<number | null>(progress?.failedPage ?? null);
  const [loaded, setLoaded] = useState<DocumentState | null>(null);
  const [pageNumber, setPageNumber] = useState(progress?.resumePage ?? 1);
  const [zoomIndex, setZoomIndex] = useState(0);
  const [availableWidth, setAvailableWidth] = useState(0);
  const [textMode, setTextMode] = useState(false);
  const [rendered, setRendered] = useState<PageState | null>(null);
  const [retry, setRetry] = useState(0);
  const document = loaded?.pdf === pdf && "document" in loaded ? loaded.document : null;
  const loadError = loaded?.pdf === pdf && "error" in loaded;
  const page = Math.min(pageNumber, document?.numPages ?? pageNumber);
  const pageKey = [page, availableWidth, zoomIndex, retry, textMode].join(":");
  const visible = rendered?.key === pageKey && rendered.document === document ? rendered : null;

  useEffect(() => {
    const dialog = dialogRef.current;
    const focused = window.document.activeElement;
    if (!dialog) return;
    dialog.showModal();
    closeRef.current?.focus();
    return () => {
      dialog.close();
      if (focused instanceof HTMLElement && focused.isConnected) focused.focus();
    };
  }, []);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setAvailableWidth(Math.max(0, Math.floor(entry.contentRect.width) - 24));
    });
    observer.observe(viewport);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let cancelled = false;
    let task: PDFDocumentLoadingTask | undefined;
    async function load() {
      try {
        const pdfjs = await loadPdfRuntime();
        if (cancelled) return;
        // Same-origin, versioned worker asset. Contract bytes only go to its
        // local worker, never to Adobe, a viewer URL, storage or telemetry.
        pdfjs.GlobalWorkerOptions.workerSrc = "/api/contract-pdf-worker.mjs?v=" + encodeURIComponent(pdfjs.version);
        task = pdfjs.getDocument({ data: pdf.slice(), isEvalSupported: false, useWasm: false });
        const next = await task.promise;
        if (!cancelled) setLoaded({ pdf, document: next });
      } catch {
        if (!cancelled) setLoaded({ pdf, error: true });
      }
    }
    void load();
    return () => {
      cancelled = true;
      void task?.destroy().catch(() => undefined);
    };
  }, [pdf, retry]);

  useEffect(() => {
    if (!document || !availableWidth) return;
    let cancelled = false;
    let task: RenderTask | undefined;
    async function render() {
      try {
        if (!document) return;
        const pdfPage = await document.getPage(page);
        if (cancelled) return;
        const natural = pdfPage.getViewport({ scale: 1 });
        const zoom = ZOOM_LEVELS[zoomIndex] ?? 1;
        const scale = Math.min(1.25, availableWidth / natural.width) * zoom;
        const view = pdfPage.getViewport({ scale });
        const pixelRatio = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(PIXEL_BUDGET / (view.width * view.height)));
        const canvas = window.document.createElement("canvas");
        canvas.width = Math.max(1, Math.floor(view.width * pixelRatio));
        canvas.height = Math.max(1, Math.floor(view.height * pixelRatio));
        canvas.style.width = view.width + "px";
        canvas.style.height = view.height + "px";
        canvas.setAttribute("role", "img");
        canvas.setAttribute("aria-label", `Page ${page} of ${document.numPages}`);
        const context = canvas.getContext("2d", { alpha: false });
        if (!context) throw new Error("Canvas is unavailable");
        task = pdfPage.render({
          canvas,
          canvasContext: context,
          viewport: view,
          transform: [pixelRatio, 0, 0, pixelRatio, 0, 0],
        });
        await task.promise;
        if (cancelled) return;
        let plainText: string | null = null;
        if (textMode) {
          try {
            const content = await pdfPage.getTextContent();
            plainText = content.items.flatMap((item) => ("str" in item ? [item.str + (item.hasEOL ? "\n" : " ")] : [])).join("").trim();
          } catch {
            // Keep the visible page reviewable even if text extraction fails.
          }
        }
        if (!cancelled) setRendered({ key: pageKey, document, canvas, plainText });
      } catch {
        if (!cancelled && document) setRendered({ key: pageKey, document, error: true });
      }
    }
    void render();
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [document, page, pageKey, availableWidth, zoomIndex, textMode]);

  useEffect(() => {
    if (!visible) return;
    if ("error" in visible) {
      setOpenedPages((previous) => previous.includes(page) ? previous.filter((number) => number !== page) : previous);
      setFailedPage(page);
    } else if (!textMode && pageRef.current) {
      pageRef.current.replaceChildren(visible.canvas);
      setOpenedPages((previous) => previous.includes(page) ? previous : [...previous, page]);
      setFailedPage((previous) => previous === page ? null : previous);
    }
  }, [visible, page, textMode]);

  function move(next: number) {
    setPageNumber(next);
    viewportRef.current?.scrollTo(0, 0);
  }

  const pageError = visible && "error" in visible;
  const busy = !loadError && !pageError && !visible;
  const firstUnopened = document
    ? Array.from({ length: document.numPages }, (_, index) => index + 1).find((number) => !openedPages.includes(number))
    : undefined;
  const complete = !!document && firstUnopened === undefined && !pageError;
  function close() {
    onClose({
      pages: pageError ? openedPages.filter((number) => number !== page) : openedPages,
      failedPage: pageError ? page : failedPage,
      resumePage: pageError ? page : failedPage ?? firstUnopened ?? page,
      complete,
    });
  }

  return (
    <dialog
      ref={dialogRef}
      className={styles.dialog}
      aria-labelledby={headingId}
      aria-describedby={descriptionId}
      onCancel={(event) => { event.preventDefault(); close(); }}
    >
      <div className={styles.frame}>
        <header className={styles.header}>
          <div className={styles.heading}>
            <p className={styles.eyebrow}>CONTRACT OF SALE</p>
            <h2 id={headingId}>Review contract PDF</h2>
            <p id={descriptionId} className={styles.description}>Private preview. Nothing is issued or downloaded here automatically.</p>
            <p className={styles.filename} title={filename}>{filename}</p>
          </div>
          <button ref={closeRef} type="button" className={styles.control} onClick={close}>Close</button>
        </header>

        {document && <nav className={styles.toolbar} aria-label="PDF preview tools">
          <div className={styles.controls}>
            <button type="button" className={styles.control} disabled={page <= 1} onClick={() => move(page - 1)} aria-label="Previous page">‹</button>
            <select className={styles.control} value={page} aria-label="Go to PDF page" onChange={(event) => move(Number(event.target.value))}>
              {Array.from({ length: document.numPages }, (_, index) => <option key={index + 1} value={index + 1}>{index + 1} / {document.numPages}</option>)}
            </select>
            <button type="button" className={styles.control} disabled={page >= document.numPages} onClick={() => move(page + 1)} aria-label="Next page">›</button>
          </div>
          <div className={styles.controls}>
            {!textMode && <>
              <button type="button" className={styles.control} disabled={zoomIndex === 0} onClick={() => setZoomIndex(zoomIndex - 1)} aria-label="Zoom out">−</button>
              <button type="button" className={styles.control} disabled={zoomIndex === 0} onClick={() => setZoomIndex(0)} aria-label="Fit page to width">{zoomIndex === 0 ? "Fit" : (ZOOM_LEVELS[zoomIndex] ?? 1) * 100 + "%"}</button>
              <button type="button" className={styles.control} disabled={zoomIndex === ZOOM_LEVELS.length - 1} onClick={() => setZoomIndex(zoomIndex + 1)} aria-label="Zoom in">+</button>
            </>}
            <button type="button" className={styles.control} aria-pressed={textMode} onClick={() => setTextMode(!textMode)}>Page text</button>
          </div>
        </nav>}

        <div ref={viewportRef} className={styles.viewport} role="region" aria-label="Scrollable PDF page" aria-busy={busy} tabIndex={0}>
          {(loadError || pageError) && <div className={styles.notice} role="alert">
            <p>{loadError ? "The PDF preview did not open." : `Page ${page} did not render.`}</p>
            <button type="button" className={styles.control} onClick={() => { setLoaded(null); setRetry((value) => value + 1); }}>Retry preview</button>
          </div>}
          {busy && <p className={styles.notice} role="status">{document ? `Opening page ${page}…` : "Opening PDF…"}</p>}
          {visible && "canvas" in visible && (
            textMode
              ? <div className={styles.pageText} aria-label={`Text of page ${page}`}>{visible.plainText || "No selectable text on this page. Switch back to the visual preview to review it."}</div>
              : <div className={styles.paper} ref={pageRef} />
          )}
        </div>
        {document && <footer className={styles.footer}>
          <span role="status" className={styles.progress}>{openedPages.length} of {document.numPages} pages opened</span>
          {firstUnopened && firstUnopened !== page && <button type="button" className={styles.control} onClick={() => move(firstUnopened)}>Next unopened page</button>}
          {onDownload && <button type="button" className={styles.control} disabled={!complete || !visible || !("canvas" in visible)} onClick={onDownload}>Download reviewed PDF</button>}
        </footer>}
      </div>
    </dialog>
  );
}
