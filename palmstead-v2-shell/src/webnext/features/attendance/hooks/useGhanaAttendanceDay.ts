"use client";

import { useEffect, useState } from 'react';
import { accraDay } from '../lib/siteVisitAttendanceLeave';

export function useGhanaAttendanceDay(): string {
  const [today, setToday] = useState(() => accraDay(new Date()));

  useEffect(() => {
    let timer: number;
    const refresh = () => {
      window.clearTimeout(timer);
      const now = Date.now();
      const day = accraDay(new Date(now));
      setToday(day);
      // Ghana stays on UTC year-round; recheck after the next Ghana midnight.
      const nextMidnight = Date.parse(`${day}T00:00:00Z`) + 86_400_000;
      timer = window.setTimeout(refresh, nextMidnight - now);
    };
    const onVisibility = () => { if (document.visibilityState === 'visible') refresh(); };
    refresh();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', refresh);
    window.addEventListener('pageshow', refresh);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('pageshow', refresh);
    };
  }, []);

  return today;
}
