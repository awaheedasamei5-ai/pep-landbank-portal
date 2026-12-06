import { useSyncExternalStore } from "react";

const accraDay = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Africa/Accra", year: "numeric", month: "2-digit", day: "2-digit",
});

export function getAccraHomeDay(now = new Date()): string {
  const parts = accraDay.formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((value) => value.type === type)?.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

// Ghana runs on UTC year-round. Dates are calendar keys, not local timestamps.
export function lastHomeScheduleDay(start: string): string {
  const last = new Date(`${start}T00:00:00Z`);
  last.setUTCDate(last.getUTCDate() + 6); // The request includes both endpoints.
  return last.toISOString().slice(0, 10);
}

export function subscribeToAccraHomeDay(
  onChange: () => void,
  browser: Window = window,
  now: () => number = Date.now,
) {
  let timer: number;
  const refresh = () => {
    browser.clearTimeout(timer);
    const current = new Date(now());
    const next = Date.UTC(current.getUTCFullYear(), current.getUTCMonth(), current.getUTCDate() + 1);
    timer = browser.setTimeout(refresh, next - current.getTime());
    onChange();
  };
  refresh();
  browser.addEventListener("focus", refresh);
  browser.addEventListener("pageshow", refresh);
  browser.document.addEventListener("visibilitychange", refresh);
  return () => {
    browser.clearTimeout(timer);
    browser.removeEventListener("focus", refresh);
    browser.removeEventListener("pageshow", refresh);
    browser.document.removeEventListener("visibilitychange", refresh);
  };
}

const getClientSnapshot = () => getAccraHomeDay();
const getServerSnapshot = () => null;

export function useAccraHomeDay() {
  // Do not present or query a server-rendered day that may be stale on hydration.
  return useSyncExternalStore(subscribeToAccraHomeDay, getClientSnapshot, getServerSnapshot);
}
