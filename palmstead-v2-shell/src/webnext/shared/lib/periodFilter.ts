"use client";

import { useState } from 'react';

// Real user ask: "the tile list format of the data is not sustainable
// in the long run form this apps, it should be in build in filters
// where only recent (this month) data or history is shown on the
// current page the rest u have to filter either by day/month/year/
// duration etc to retrive previous data." One shared filter (state +
// range math) reused across Site Visits, SVE, Enquiries, Complaints,
// and Allocations rather than five separate ad-hoc implementations, so
// "this month by default, day/month/year/custom range to go back" means
// the same thing everywhere in the app.
export type PeriodMode = 'month' | 'day' | 'year' | 'custom' | 'all';

export interface PeriodRange {
  from: string; // YYYY-MM-DD, inclusive
  to: string; // YYYY-MM-DD, inclusive
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}
function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}
function currentMonthKey(): string {
  return new Date().toISOString().slice(0, 7);
}
function monthRange(key: string): PeriodRange {
  const [y, m] = key.split('-').map(Number);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${key}-01`, to: `${key}-${pad(lastDay)}` };
}
function yearRange(key: string): PeriodRange {
  return { from: `${key}-01-01`, to: `${key}-12-31` };
}

export function usePeriodFilter(initialRange?: PeriodRange) {
  // Seed every mode from one Ghana calendar day. Keep user-selected
  // history and exact deep-link ranges intact when the clock advances.
  const [initialDay] = useState(todayIso);
  const [mode, setMode] = useState<PeriodMode>(initialRange ? 'custom' : 'month');
  const [monthKey, setMonthKey] = useState(initialDay.slice(0, 7));
  const [dayKey, setDayKey] = useState(initialDay);
  const [yearKey, setYearKey] = useState(initialDay.slice(0, 4));
  const [customFrom, setCustomFrom] = useState(initialRange?.from ?? initialDay.slice(0, 7) + '-01');
  const [customTo, setCustomTo] = useState(initialRange?.to ?? initialDay);

  const range: PeriodRange | null =
    mode === 'all' ? null : mode === 'month' ? monthRange(monthKey) : mode === 'day' ? { from: dayKey, to: dayKey } : mode === 'year' ? yearRange(yearKey) : { from: customFrom, to: customTo };

  const label =
    mode === 'all'
      ? 'All time'
      : mode === 'month'
        ? new Date(`${monthKey}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'Africa/Accra' })
        : mode === 'day'
          ? new Date(`${dayKey}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Accra' })
          : mode === 'year'
            ? yearKey
            : `${customFrom} to ${customTo}`;

  function resetToThisMonth() {
    setMode('month');
    setMonthKey(currentMonthKey());
  }

  return {
    mode,
    setMode,
    monthKey,
    setMonthKey,
    dayKey,
    setDayKey,
    yearKey,
    setYearKey,
    customFrom,
    setCustomFrom,
    customTo,
    setCustomTo,
    range,
    label,
    resetToThisMonth,
    isThisMonth: mode === 'month' && monthKey === currentMonthKey(),
  };
}

export type PeriodFilterState = ReturnType<typeof usePeriodFilter>;

// dateStr may be a full timestamp or a plain date -- only the date part
// matters for range comparison.
export function inPeriodRange(dateStr: string | null | undefined, range: PeriodRange | null): boolean {
  if (!range) return true;
  if (!dateStr) return false;
  const d = dateStr.slice(0, 10);
  return d >= range.from && d <= range.to;
}
