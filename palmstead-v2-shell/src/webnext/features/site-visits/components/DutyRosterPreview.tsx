"use client";

import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { requireSupabase } from "@/lib/supabase.client";
import { decodeRosterForecast, decodeRosterRows, forecastWeekEnd, forecastYearRange, rosterForecastCsv, rosterLabel, rosterPreviewCsv, rosterRange } from "../lib/dutyRosterPreview";

const alwaysAccra = new Intl.DateTimeFormat("en-GH", {
  weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "Africa/Accra",
});
const dateLabel = (value: string) => alwaysAccra.format(new Date(`${value}T12:00:00Z`));

export function DutyRosterPreview({ profileScope, isManagement }: { profileScope: string; isManagement: boolean }) {
  const [offset, setOffset] = useState(0);
  const { from, through } = rosterRange(offset, new Date());
  const preview = useQuery({
    queryKey: ["siteDuties", "rosterPreview", profileScope, from, through],
    queryFn: async () => {
      const { data, error } = await requireSupabase().rpc("list_site_visit_roster_preview", { p_from: from, p_through: through });
      if (error) throw new Error("The duty roster could not be loaded.");
      return decodeRosterRows(data, from, through);
    },
    retry: 1,
  });

  const forecast = useQuery({
    queryKey: ["siteDuties", "rosterForecast", profileScope, from, through],
    queryFn: ({ signal }) => loadForecast(from, through, signal),
    retry: 1,
  });
  const [yearExport, setYearExport] = useState<"idle" | "loading" | "error" | "empty">("idle");
  const exportController = useRef<AbortController | null>(null);
  useEffect(() => {
    return () => { exportController.current?.abort(); };
  }, []);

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

  return <section id="site-visit-roster" aria-label="Upcoming Site Visit duty roster" className="grid gap-3 rounded-xl border p-4">
    <div>
      <h2 className="text-lg font-semibold">Upcoming Site Visit duty roster</h2>
      <p className="text-sm text-muted-foreground">Confirmed outings show their actual date and time. Visits can be booked Monday through Sunday.</p>
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className="rounded border px-3 py-2 disabled:opacity-40" disabled={offset === 0} onClick={() => setOffset((n) => n - 4)}>Previous four weeks</button>
      <p aria-live="polite" className="text-sm">{dateLabel(from)} to {dateLabel(through)}</p>
      <button type="button" className="rounded border px-3 py-2 disabled:opacity-40" disabled={offset >= 48} onClick={() => setOffset((n) => n + 4)}>Next four weeks</button>
      <button type="button" className="rounded border px-3 py-2 disabled:opacity-40" disabled={!preview.isSuccess || preview.isFetching || !preview.data.length} onClick={download}>Download roster (CSV)</button>
    </div>
    {preview.isPending ? <p role="status">Loading duty roster…</p>
      : preview.isError ? <div role="alert">Could not verify this roster. <button type="button" className="underline" onClick={() => void preview.refetch()}>Retry</button></div>
      : !preview.data.length ? <p>No confirmed outings in these four weeks.</p>
      : <ul className="grid gap-2">{preview.data.map((row) => <li key={JSON.stringify([row.duty_date, row.site, row.slot_time, row.status === "manual" ? row.manager_name : null])}
        className="grid gap-1 rounded-md border p-3 sm:grid-cols-[minmax(9rem,auto)_1fr_1fr_auto]">
        <time dateTime={row.duty_date}>{dateLabel(row.duty_date)}{row.slot_time && ` · ${row.slot_time.slice(0, 5)}`}</time>
        <span className="break-words">{row.site}</span>
        <span className="break-words">{row.manager_name ?? "Unassigned"}</span>
        <span className="text-sm font-medium">{rosterLabel[row.status]}</span>
      </li>)}</ul>}
    <section aria-label="Provisional weekly rota" className="grid gap-2 rounded-md border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium">Provisional weekly rota</h3>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="rounded border px-3 py-2 disabled:opacity-40"
            disabled={!forecast.isSuccess || forecast.isFetching || !forecast.data.length}
            onClick={() => saveRosterCsv(`site-visit-duty-forecast-${from}-to-${through}.csv`, rosterForecastCsv(forecast.data ?? [], new Date(forecast.dataUpdatedAt)))}>
            Download four-week forecast (CSV)
          </button>
          <button type="button" className="rounded border px-3 py-2 disabled:opacity-40" disabled={yearExport === "loading"} onClick={() => void downloadYearForecast()}>
            {yearExport === "loading" ? "Preparing forecast…" : "Download 52-week forecast (CSV)"}
          </button>
        </div>
      </div>
      <p className="text-sm text-muted-foreground">These Monday-to-Sunday ranges show how weekly cover could rotate if outings take place. They are not booking dates. Skipped weeks do not use up a real turn, so coverage can change when a visit is confirmed.</p>
      {yearExport === "error" && <p role="alert">Could not export the 52-week forecast. Try downloading again.</p>}
      {yearExport === "empty" && <p role="status">No forecast rows are available in the next 52 weeks.</p>}
      {forecast.isPending ? <p role="status">Loading provisional weeks…</p>
        : forecast.isError ? <p role="alert">Could not load the provisional weeks. <button type="button" className="underline" onClick={() => void forecast.refetch()}>Retry</button></p>
        : !forecast.data.length ? <p>No provisional weeks in this window.</p>
        : <ul className="grid gap-2">{forecast.data.map((row) => (
          <li key={row.week_start} className="grid gap-1 rounded-md border p-3 sm:grid-cols-3">
            <span><time dateTime={row.week_start}>{dateLabel(row.week_start)}</time> to <time dateTime={forecastWeekEnd(row.week_start)}>{dateLabel(forecastWeekEnd(row.week_start))}</time></span>
            <span className="break-words">{row.manager_name ?? "No manager available all week"}</span>
            <span className="text-sm">{row.state === "projected" ? "Projected only" : "Needs cover"}</span>
          </li>
        ))}</ul>}
    </section>
    {isManagement && <RosterConfirmationQueue key={`${from}:${through}`} profileScope={profileScope} from={from} through={through} />}
  </section>;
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

  return <section aria-label="Confirm booked outings" className="grid gap-2 rounded-md border p-3">
    <h3 className="font-medium">Booked outings awaiting confirmation</h3>
    <p className="text-sm text-muted-foreground">Confirm the current bookings for this exact outing. The roster chooses the duty manager and does not message clients.</p>
    {message && <p role="status">{message}</p>}
    {queue.isPending ? <p role="status">Checking bookings…</p>
      : queue.isError ? <p role="alert">Could not load booked outings. <button type="button" onClick={() => void queue.refetch()} className="underline">Retry</button></p>
      : !queue.data.length ? <p>No booked outings awaiting confirmation in this window.</p>
      : <ul className="grid gap-2">{queue.data.map((row) =>
        <li key={row.visit_id} className="flex flex-wrap items-center gap-2 rounded-md border px-3 py-2">
          <span>{dateLabel(row.duty_date)} · {row.slot_time} · {row.site}</span>
          <button type="button" className="text-primary underline" disabled={saving}
            onClick={() => { setSelected(row); setMessage(""); }}>Select outing</button>
        </li>)}</ul>}
    {selected && <div className="grid gap-2 rounded-md border p-3" role="group" aria-label="Confirm selected outing">
      <p>{dateLabel(selected.duty_date)} · {selected.slot_time} · {selected.site}</p>
      <div className="flex flex-wrap gap-3">
        <button type="button" disabled={saving} className="text-primary underline" onClick={() => void confirm()}>
          {saving ? "Confirming…" : "Confirm and assign duty"}
        </button>
        <button type="button" disabled={saving} className="underline" onClick={() => setSelected(null)}>Cancel</button>
      </div>
    </div>}
  </section>;
}
