"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRightLeft, CalendarDays, CalendarRange, Check, ChevronLeft, ChevronRight, ClipboardCheck, Clock3, Download, MapPin, RotateCw, UserRound } from "lucide-react";
import { DutyHandoverDialog } from "./DutyHandoverDialog";
import { requireSupabase } from "@/lib/supabase.client";
import { decodeRosterForecast, decodeRosterRows, forecastWeekEnd, forecastYearRange, previousRosterOffset, rosterForecastCsv, rosterLabel, rosterPreviewCsv, rosterRange, type RosterPreviewRow } from "../lib/dutyRosterPreview";

const alwaysAccra = new Intl.DateTimeFormat("en-GH", {
  weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "Africa/Accra",
});
const dateLabel = (value: string) => alwaysAccra.format(new Date(`${value}T12:00:00Z`));
const quietButton = "inline-flex min-h-[44px] min-w-0 max-w-full items-center justify-center gap-[6px] rounded-xl border border-border bg-background px-[10px] py-[8px] text-left text-sm [overflow-wrap:anywhere] font-semibold text-foreground shadow-xs outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-55 motion-safe:transition-colors";
const softStatus = "inline-flex w-fit max-w-full items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold leading-snug";
const weekDays = ["M", "T", "W", "T", "F", "S", "S"];

export function DutyRosterPreview({ profileScope, isManagement }: { profileScope: string; isManagement: boolean }) {
  const [offset, setOffset] = useState(0);
  const [handover, setHandover] = useState<RosterPreviewRow | null>(null);
  const [transferMessage, setTransferMessage] = useState("");
  const isHistory = offset === previousRosterOffset;
  const { from, through } = rosterRange(offset, new Date());
  const preview = useQuery({
    queryKey: ["siteDuties", "rosterPreview", profileScope, from, through],
    queryFn: async () => {
      const { data, error } = await requireSupabase().rpc("list_site_visit_roster_preview", { p_from: from, p_through: through });
      if (error) throw new Error("The duty roster could not be loaded.");
      const rows = decodeRosterRows(data, from, through);
      return isHistory ? rows.filter((row) => row.status !== "projected" && row.status !== "needs_cover") : rows;
    },
    retry: 1,
  });

  const forecast = useQuery({
    queryKey: ["siteDuties", "rosterForecast", profileScope, from, through],
    queryFn: ({ signal }) => loadForecast(from, through, signal),
    enabled: !isHistory,
    retry: 1,
  });
  const [yearExport, setYearExport] = useState<"idle" | "loading" | "error" | "empty">("idle");
  const exportController = useRef<AbortController | null>(null);
  useEffect(() => {
    return () => { exportController.current?.abort(); };
  }, []);

  function changeWindow(nextOffset: number) {
    setHandover(null);
    setTransferMessage("");
    setOffset(nextOffset);
  }

  function download() {
    if (!preview.isSuccess || preview.isFetching || !preview.data.length) return;
    saveRosterCsv(`site-visit-duty-roster-${from}-to-${through}.csv`, rosterPreviewCsv(preview.data));
  }

  async function downloadYearForecast() {
    if (exportController.current) return;
    const controller = new AbortController();
    exportController.current = controller;
    setYearExport("loading");
    const generatedAt = new Date();
    const year = forecastYearRange(generatedAt);
    try {
      const data = await loadForecast(year.from, year.through, controller.signal);
      if (controller.signal.aborted) return;
      if (!data.length) { setYearExport("empty"); return; }
      saveRosterCsv(`site-visit-52-week-forecast-${year.from}.csv`, rosterForecastCsv(data, generatedAt));
      setYearExport("idle");
    } catch {
      if (!controller.signal.aborted) setYearExport("error");
    } finally {
      if (exportController.current === controller) exportController.current = null;
    }
  }

  return (
    <div className="grid min-w-0 gap-5 [overflow-wrap:anywhere]">
      <nav aria-label="Duty roster four-week window" className="grid min-w-0 grid-cols-2 items-stretch gap-[6px] rounded-2xl border border-border bg-muted/35 p-[8px] lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
        <p aria-live="polite" aria-atomic="true" className="col-span-2 grid content-center rounded-xl border border-border bg-card px-[8px] py-[8px] text-center text-sm leading-snug lg:order-2 lg:col-span-1">
          <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{isHistory ? "Previous four weeks" : offset === 0 ? "Current four weeks" : "Upcoming four weeks"}</span>
          <span className="mt-0.5 font-semibold text-foreground"><time dateTime={from}>{dateLabel(from)}</time> to <time dateTime={through}>{dateLabel(through)}</time></span>
        </p>
        <button type="button" className={`${quietButton} min-w-0 lg:order-1 lg:justify-start`} disabled={isHistory}
          onClick={() => changeWindow(Math.max(previousRosterOffset, offset - 4))}>
          <ChevronLeft className="size-[16px] shrink-0" aria-hidden="true" /><span>Previous four weeks</span>
        </button>
        <button type="button" className={`${quietButton} min-w-0 lg:order-3 lg:justify-end`} disabled={offset >= 48}
          onClick={() => changeWindow(Math.min(48, offset + 4))}>
          <span>Next four weeks</span><ChevronRight className="size-[16px] shrink-0" aria-hidden="true" />
        </button>
        {offset !== 0 && <button type="button" className={`${quietButton} col-span-2 lg:order-4 lg:col-span-3`}
          onClick={() => changeWindow(0)}>Back to current four weeks</button>}
      </nav>

      <section id="site-visit-roster" aria-labelledby="duty-confirmed-heading" className="min-w-0 scroll-mt-24 overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-border bg-emerald-50/75 p-[12px] sm:p-5 dark:bg-emerald-950/35">
          <div className="flex min-w-0 items-start gap-[9px]">
            <span className="grid size-[38px] shrink-0 place-items-center rounded-xl bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-200">
              <CalendarDays className="size-[19px]" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="text-[0.7rem] font-bold uppercase tracking-[0.15em] text-emerald-800 dark:text-emerald-200">Booking calendar</p>
              <h2 id="duty-confirmed-heading" className="mt-1 text-lg font-semibold tracking-tight text-foreground">{isHistory ? "Past Site Visit duty roster" : "Upcoming Site Visit duty roster"}</h2>
              <p className="mt-1 text-sm text-muted-foreground">{isHistory ? "Review recorded duties without changing assignments." : "Confirmed outings show their actual date and time. Visits can be booked Monday through Sunday."}</p>
            </div>
          </div>
          <button type="button" className={quietButton} disabled={!preview.isSuccess || preview.isFetching || !preview.data.length} onClick={download}>
            <Download className="size-[16px] shrink-0" aria-hidden="true" /> Download roster (CSV)
          </button>
        </header>
        <div className="min-w-0 p-[12px] sm:p-5">
          {transferMessage && <p role="status" className="mb-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100">{transferMessage}</p>}
          {preview.isPending ? <RosterState role="status">Loading duty roster…</RosterState>
            : preview.isError ? <RosterState role="alert">Could not verify this roster. <RetryRoster onClick={() => void preview.refetch()} /></RosterState>
            : !preview.data.length ? <RosterState>{isHistory ? "No recorded duties in these four weeks." : "No confirmed outings in these four weeks."}</RosterState>
            : <ul className="grid min-w-0 gap-2.5">{preview.data.map((row) => (
              <li key={JSON.stringify([row.duty_date, row.site, row.slot_time, row.status === "manual" ? row.manager_name : null])}
                className="grid min-w-0 items-center gap-2.5 rounded-xl border border-border bg-background p-3.5 text-sm sm:grid-cols-2 xl:grid-cols-[minmax(10rem,1fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,auto)]">
                <time dateTime={row.slot_time ? `${row.duty_date}T${row.slot_time.slice(0, 5)}Z` : row.duty_date} className="flex min-w-0 items-center gap-2 font-semibold">
                  <Clock3 className="size-[16px] shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span>{dateLabel(row.duty_date)}{row.slot_time && ` · ${row.slot_time.slice(0, 5)}`}</span>
                </time>
                <span className="flex min-w-0 items-start gap-2"><MapPin className="mt-0.5 size-[16px] shrink-0 text-muted-foreground" aria-hidden="true" /><span className="[overflow-wrap:anywhere]">{row.site}</span></span>
                <span className="flex min-w-0 items-start gap-2"><UserRound className="mt-0.5 size-[16px] shrink-0 text-muted-foreground" aria-hidden="true" /><span className="[overflow-wrap:anywhere]">{row.manager_name ?? "Unassigned"}</span></span>
                <span className={`${softStatus} ${row.status === "assigned" || row.status === "manual" ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200" : "bg-muted text-foreground"}`}>
                  {(row.status === "assigned" || row.status === "manual") && <Check className="size-3.5 shrink-0" aria-hidden="true" />}
                  {rosterLabel[row.status]}
                </span>
                {!isHistory && isManagement && row.status === "assigned" && row.slot_time &&
                  Date.parse(`${row.duty_date}T${row.slot_time.slice(0, 5)}:00Z`) > Date.now() &&
                  <button type="button" className={`${quietButton} w-fit xl:col-span-4 xl:justify-self-end`}
                    onClick={() => { setTransferMessage(""); setHandover(row); }}>
                    <ArrowRightLeft className="size-[16px] shrink-0" aria-hidden="true"/> Hand over duty
                  </button>}
              </li>
            ))}</ul>}
        </div>
      </section>

      {!isHistory && <section id="site-visit-provisional-rota" aria-labelledby="duty-forecast-heading" className="min-w-0 scroll-mt-24 overflow-hidden rounded-2xl border border-violet-200 bg-card shadow-sm dark:border-violet-900/70">
        <header className="grid gap-4 border-b border-violet-200/80 bg-violet-50/75 p-[12px] sm:p-5 dark:border-violet-900/70 dark:bg-violet-950/25">
          <div className="flex min-w-0 items-start gap-[9px]">
            <span className="grid size-[38px] shrink-0 place-items-center rounded-xl bg-violet-100 text-violet-800 dark:bg-violet-900/60 dark:text-violet-200"><CalendarRange className="size-[19px]" aria-hidden="true" /></span>
            <div className="min-w-0">
              <p className="text-[0.7rem] font-bold uppercase tracking-[0.15em] text-violet-800 dark:text-violet-200">Planning forecast</p>
              <h2 id="duty-forecast-heading" className="mt-1 text-lg font-semibold tracking-tight text-foreground">Provisional weekly rota</h2>
              <p className="mt-1 max-w-[66ch] text-sm text-muted-foreground">
                Monday-to-Sunday cover for planning, not booked outings. A week without a visit does not use up a turn, so cover can change when a visit is confirmed.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={quietButton}
              disabled={!forecast.isSuccess || forecast.isFetching || !forecast.data.length}
              onClick={() => saveRosterCsv(`site-visit-duty-forecast-${from}-to-${through}.csv`, rosterForecastCsv(forecast.data ?? [], new Date(forecast.dataUpdatedAt)))}>
              <Download className="size-[16px] shrink-0" aria-hidden="true" /> Download four-week forecast (CSV)
            </button>
            <button type="button" className={quietButton} disabled={yearExport === "loading"} onClick={() => void downloadYearForecast()}>
              <Download className="size-[16px] shrink-0" aria-hidden="true" />
              {yearExport === "loading" ? "Preparing forecast…" : "Download 52-week forecast (CSV)"}
            </button>
          </div>
        </header>
        <div className="grid min-w-0 gap-3 p-[12px] sm:p-5">
          {yearExport === "error" && <RosterState role="alert">Could not export the 52-week forecast. Try downloading again.</RosterState>}
          {yearExport === "empty" && <RosterState role="status">No forecast rows are available in the next 52 weeks.</RosterState>}
          {forecast.isPending ? <RosterState role="status">Loading provisional weeks…</RosterState>
            : forecast.isError ? <RosterState role="alert">Could not load the provisional weeks. <RetryRoster onClick={() => void forecast.refetch()} /></RosterState>
            : !forecast.data.length ? <RosterState>No provisional weeks in this window.</RosterState>
            : <ul className="grid min-w-0 gap-3 md:grid-cols-2">{forecast.data.map((row) => (
              <li key={row.week_start} className="grid min-w-0 content-start gap-3 rounded-2xl border border-violet-200/85 bg-background p-[11px] dark:border-violet-900/60">
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1">
                  <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-sm font-semibold">
                    <time dateTime={row.week_start}>{dateLabel(row.week_start)}</time>
                    <span className="text-muted-foreground">to</span>
                    <time dateTime={forecastWeekEnd(row.week_start)}>{dateLabel(forecastWeekEnd(row.week_start))}</time>
                  </span>
                  <span className={`${softStatus} ${row.state === "projected" ? "bg-violet-100 text-violet-900 dark:bg-violet-950 dark:text-violet-200" : "bg-amber-100 text-amber-950 dark:bg-amber-950 dark:text-amber-200"}`}>
                    {row.state === "projected" ? "Projected only" : "Needs cover"}
                  </span>
                </div>
                <div className="grid grid-cols-7 gap-[2px]" aria-hidden="true">{weekDays.map((day, i) => (
                  <span key={`${day}-${i}`} className="grid min-w-0 place-items-center rounded-md bg-violet-50 px-0.5 py-1 text-[0.65rem] font-semibold text-violet-800 dark:bg-violet-950/50 dark:text-violet-200">{day}</span>
                ))}</div>
                <div className="flex min-w-0 items-start gap-2">
                  <UserRound className="mt-0.5 size-[16px] shrink-0 text-violet-700 dark:text-violet-300" aria-hidden="true" />
                  <div className="min-w-0">
                    <p className="text-xs text-muted-foreground">Provisional duty manager</p>
                    <p className="text-sm font-semibold [overflow-wrap:anywhere]">{row.manager_name ?? "No manager available all week"}</p>
                  </div>
                </div>
              </li>
            ))}</ul>}
        </div>
      </section>}

      {!isHistory && isManagement && handover && <DutyHandoverDialog key={JSON.stringify([handover.duty_date,handover.site,handover.slot_time])}
        row={handover} profileScope={profileScope} date={dateLabel(handover.duty_date)}
        onDone={() => { setHandover(null); setTransferMessage("Duty handed over. The visit booking has not changed."); }}
        onClose={() => setHandover(null)} />}
      {!isHistory && isManagement && <RosterConfirmationQueue key={`${from}:${through}`} profileScope={profileScope} from={from} through={through} />}
    </div>
  );
}

function RosterState({ children, role }: { children: ReactNode; role?: "status" | "alert" }) {
  return <div role={role} className="flex min-h-14 flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border border-dashed border-border bg-muted/30 px-3 py-2.5 text-sm text-muted-foreground">{children}</div>;
}

function RetryRoster({ onClick }: { onClick: () => void }) {
  return <button type="button" className={quietButton} onClick={onClick}><RotateCw className="size-[16px] shrink-0" aria-hidden="true" /> Retry</button>;
}

async function loadForecast(from: string, through: string, signal: AbortSignal) {
  const { data, error } = await requireSupabase().rpc("list_site_visit_roster_forecast", { p_from: from, p_through: through }).abortSignal(signal);
  if (error) throw new Error("The provisional weeks could not be loaded.");
  return decodeRosterForecast(data, from, through);
}

function saveRosterCsv(filename: string, csv: string) {
  const url = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

type ConfirmableOuting = { visit_id: string; duty_date: string; site: string; slot_time: string };

function RosterConfirmationQueue({ profileScope, from, through }: {
  profileScope: string; from: string; through: string;
}) {
  const [selected, setSelected] = useState<ConfirmableOuting | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const cache = useQueryClient();
  const queue = useQuery({
    queryKey: ["siteDuties", "confirmable", profileScope, from, through],
    queryFn: async () => {
      const { data, error } = await requireSupabase().rpc("list_site_visit_roster_confirmation_candidates", {
        p_from: from, p_through: through,
      });
      if (error || !Array.isArray(data)) throw new Error("Could not check the booked outings.");
      return data as ConfirmableOuting[];
    },
  });

  async function confirm() {
    if (!selected || saving) return;
    setSaving(true);
    setMessage("");
    try {
      const { data, error } = await requireSupabase().rpc("site_visit_confirm_and_roster_booking", {
        p_visit_id: selected.visit_id, p_duty_date: selected.duty_date, p_site: selected.site,
        p_slot_time: selected.slot_time,
      });
      if (error) throw error;
      setSelected(null);
      setMessage(data ? "Outing confirmed and a duty manager assigned." : "Outing confirmed. Coverage still needs review.");
      await cache.invalidateQueries({ queryKey: ["siteDuties"] });
    } catch {
      setMessage("The outing could not be confirmed. It may have changed. Reload the list and try again.");
    } finally {
      setSaving(false);
    }
  }

  return <section aria-label="Confirm booked outings" className="grid min-w-0 gap-3 rounded-2xl border border-border bg-card p-4 shadow-sm sm:p-5">
    <header className="flex min-w-0 items-start gap-3 border-b border-border pb-4">
      <span className="grid size-[38px] shrink-0 place-items-center rounded-xl bg-muted text-foreground"><ClipboardCheck className="size-[19px]" aria-hidden="true" /></span>
      <div className="min-w-0">
        <p className="text-[0.7rem] font-bold uppercase tracking-[0.15em] text-muted-foreground">Management queue</p>
        <h3 className="mt-1 text-lg font-semibold tracking-tight">Booked outings awaiting confirmation</h3>
        <p className="mt-1 text-sm text-muted-foreground">Confirm the current bookings for this exact outing. The roster chooses the duty manager and does not message clients.</p>
      </div>
    </header>
    {message && <RosterState role="status">{message}</RosterState>}
    {queue.isPending ? <RosterState role="status">Checking bookings…</RosterState>
      : queue.isError ? <RosterState role="alert">Could not load booked outings. <RetryRoster onClick={() => void queue.refetch()} /></RosterState>
      : !queue.data.length ? <RosterState>No booked outings awaiting confirmation in this window.</RosterState>
      : <ul className="grid gap-2">{queue.data.map((row) =>
        <li key={row.visit_id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-background px-3 py-2 text-sm">
          <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{dateLabel(row.duty_date)} · {row.slot_time} · {row.site}</span>
          <button type="button" className={quietButton} disabled={saving}
            onClick={() => { setSelected(row); setMessage(""); }}>Select outing</button>
        </li>)}</ul>}
    {selected && <div className="grid min-w-0 gap-2 rounded-xl border border-border bg-muted/35 p-3" role="group" aria-label="Confirm selected outing">
      <p className="min-w-0 [overflow-wrap:anywhere]">{dateLabel(selected.duty_date)} · {selected.slot_time} · {selected.site}</p>
      <div className="flex flex-wrap gap-3">
        <button type="button" disabled={saving} className={quietButton} onClick={() => void confirm()}>
          {saving ? "Confirming…" : "Confirm and assign duty"}
        </button>
        <button type="button" disabled={saving} className={quietButton} onClick={() => setSelected(null)}>Cancel</button>
      </div>
    </div>}
  </section>;
}
