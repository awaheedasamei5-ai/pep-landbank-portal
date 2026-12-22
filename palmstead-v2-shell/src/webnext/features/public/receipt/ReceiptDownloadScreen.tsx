"use client";

import { useState } from 'react';
import { useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Link2, Receipt } from 'lucide-react';
import { resolveReceiptLink } from '../../../data/receiptClient';
import styles from './ReceiptDownloadScreen.module.css';

// Public, unauthenticated -- the link a client or staff member gets after
// a payment is approved (see PaymentsPanel's post-approve/log flow). Same
// shape as SveReportDownloadScreen (no session, no demoMode): just a
// signed Storage URL to open. Resolve again on each click because a tab
// can stay open longer than the URL's five-minute lifetime.
export function ReceiptDownloadScreen() {
  const { token } = useParams<{ token: string }>();
  const [opening, setOpening] = useState(false);
  const { data, isLoading, isError, isFetching, refetch } = useQuery({
    queryKey: ['receiptLink', token],
    queryFn: () => resolveReceiptLink(token as string),
    enabled: !!token,
    retry: false,
    refetchOnWindowFocus: false,
  });

  const state = !token ? 'not_found' : isLoading ? 'loading' : isError ? 'unavailable' : data?.notFound ? 'not_found' : data?.url ? 'ready' : 'unavailable';

  async function openReceipt() {
    if (!token || opening) return;
    // Open synchronously so browsers can associate the new tab with the click.
    const tab = window.open('about:blank', '_blank');
    if (tab) {
      tab.opener = null;
      tab.document.title = 'Preparing your receipt';
      tab.document.body.textContent = 'Preparing your receipt…';
    }
    setOpening(true);
    try {
      const result = await refetch();
      const url = result.isSuccess ? result.data?.url : null;
      if (!url) {
        tab?.close();
      } else if (!tab?.closed) {
        const target = tab?.document ?? document;
        const download = target.createElement('a');
        download.href = url;
        download.rel = 'noreferrer';
        target.body.append(download);
        download.click();
        download.remove();
      }
    } finally {
      setOpening(false);
    }
  }

  return (
    <div className={styles.page}>
      <div className={styles.hero}>
        <div className={styles.heroTitle}>Payment Receipt</div>
        <div className={styles.heroSub}>Trulander JSF — Royal Palm Enclave</div>
      </div>
      <div className={styles.body} aria-live="polite">
        {state === 'loading' && (
          <div className={`${styles.card} ${styles.centerState}`}>
            <p className={styles.centerSub}>Preparing your receipt…</p>
          </div>
        )}

        {state === 'not_found' && (
          <div className={`${styles.card} ${styles.centerState}`}>
            <div className={styles.centerIcon}><Link2 className="mx-auto size-8" aria-hidden="true" /></div>
            <div className={styles.centerTitle}>This receipt link is no longer available</div>
            <p className={styles.centerSub}>Double-check the link, or ask the staff member who sent it for the current receipt.</p>
          </div>
        )}

        {state === 'unavailable' && (
          <div className={`${styles.card} ${styles.centerState}`}>
            <div className={styles.centerIcon}><AlertTriangle className="mx-auto size-8" aria-hidden="true" /></div>
            <div className={styles.centerTitle}>This receipt isn&apos;t available right now</div>
            <p className={styles.centerSub}>Try again when your connection is back, or check with the staff member who sent the link.</p>
            <button type="button" className={styles.downloadBtn} disabled={isFetching}
              onClick={() => { if (!isFetching) void refetch({ cancelRefetch: false }); }}>
              {isFetching ? 'Checking receipt…' : 'Try again'}
            </button>
          </div>
        )}

        {state === 'ready' && data?.url && (
          <div className={`${styles.card} ${styles.centerState}`}>
            <div className={styles.centerIcon}><Receipt className="mx-auto size-8" aria-hidden="true" /></div>
            <div className={styles.centerTitle}>Your receipt is ready</div>
            <p className={styles.centerSub}>Tap below to view or download the PDF.</p>
            <button type="button" className={styles.downloadBtn} disabled={opening} onClick={() => void openReceipt()}>
              {opening ? 'Preparing your receipt…' : 'View receipt'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
