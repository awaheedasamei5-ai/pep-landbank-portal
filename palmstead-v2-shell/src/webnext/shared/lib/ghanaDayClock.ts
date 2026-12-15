const dayMs = 86_400_000;

// Palmstead's Ghana business dates use GMT, not the handset's local zone.
export function ghanaBusinessDay(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function watchGhanaBusinessDay(
  onDay: (day: string) => void,
  browser: Pick<Window, 'setTimeout' | 'clearTimeout' | 'addEventListener' | 'removeEventListener'>,
  page: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'>,
  now = () => new Date(),
): () => void {
  let timer: number | undefined;
  function stopTimer() {
    if (timer !== undefined) browser.clearTimeout(timer);
    timer = undefined;
  }
  function refresh() {
    stopTimer();
    const instant = now();
    const day = ghanaBusinessDay(instant);
    onDay(day);
    if (page.visibilityState === 'visible') {
      const midnight = Date.parse(day + 'T00:00:00Z') + dayMs;
      timer = browser.setTimeout(refresh, Math.max(1, midnight - instant.getTime()));
    }
  }
  page.addEventListener('visibilitychange', refresh);
  browser.addEventListener('focus', refresh);
  browser.addEventListener('pageshow', refresh);
  refresh();
  return () => {
    stopTimer();
    page.removeEventListener('visibilitychange', refresh);
    browser.removeEventListener('focus', refresh);
    browser.removeEventListener('pageshow', refresh);
  };
}
