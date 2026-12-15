"use client";

import { useEffect, useState } from 'react';

export function useMobileVisitSlotClock() {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const mobile = window.matchMedia('(width < 640px)');
    let timer: number | undefined;
    const refresh = () => {
      window.clearTimeout(timer);
      if (!mobile.matches || document.visibilityState !== 'visible') return;
      const instant = Date.now();
      setNow(instant);
      timer = window.setTimeout(refresh, 60_000 - instant % 60_000);
    };
    mobile.addEventListener('change', refresh);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    window.addEventListener('pageshow', refresh);
    refresh();
    return () => {
      window.clearTimeout(timer);
      mobile.removeEventListener('change', refresh);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('pageshow', refresh);
    };
  }, []);
  return now;
}
