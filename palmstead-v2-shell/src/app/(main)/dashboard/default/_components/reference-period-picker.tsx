"use client";

import { useRef, useState } from "react";
import { CalendarDays, ChevronDown } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { homeGhanaDay, monthHomeDateScope, resolveHomeDateScope, validHomeDateScope, type HomeDateScope } from "./reference-period";
import reference from "./reference-home.module.css";

export function ReferencePeriodPicker() {
  const params = useSearchParams();
  const date = homeGhanaDay();
  const value = resolveHomeDateScope(params, date);
  const [draft, setDraft] = useState(value);
  const picker = useRef<HTMLDetailsElement>(null);
  const [error, setError] = useState(false);
  const [month, setMonth] = useState(value.from.slice(0, 7));
  const [year, setYear] = useState(value.from.slice(0, 4));
  const isCurrent = value.from === date.slice(0,7) + "-01" && value.to === date;
  function apply(scope: HomeDateScope, clear = false) {
    if (!validHomeDateScope(scope,date)) { setError(true); return; }
    const next = new URLSearchParams(params.toString());
    if (clear) { next.delete("from"); next.delete("to"); }
    else { next.set("from", scope.from); next.set("to",scope.to); }
    window.history.pushState(null, "", "/dashboard/default" + (next.size ? "?" + next.toString() : ""));
    setDraft(scope);
    setMonth(scope.from.slice(0,7));
    setYear(scope.from.slice(0,4));
    setError(false);
    closePicker();
  }

  function closePicker() {
    if (!picker.current) return;
    picker.current.open = false;
    picker.current.querySelector("summary")?.focus();
  }

  return <details ref={picker} className={reference.periodPicker} onToggle={(event) => {
    if (!event.currentTarget.open) return;
    setDraft(value);
    setMonth(value.from.slice(0, 7));
    setYear(value.from.slice(0, 4));
    setError(false);
  }} onKeyDown={(event) => {
    if (event.key !== "Escape" || !event.currentTarget.open) return;
    event.preventDefault();
    event.stopPropagation();
    closePicker();
  }}>
    <summary><CalendarDays aria-hidden="true" size={15} /><span>{isCurrent ? "This month" : `${value.from} to ${value.to}`}</span><ChevronDown aria-hidden="true" size={14} /></summary>
    <div className={reference.periodPanel}>
      <button type="button" onClick={() => apply({from:date.slice(0,7)+"-01",to:date},true)}>This month</button>
      <form onSubmit={(e) => { e.preventDefault(); const scope=monthHomeDateScope(month,date); if(scope)apply(scope);else setError(true); }}>
        <label>Month <input type="month" max={date.slice(0,7)} required value={month} onChange={e=>setMonth(e.target.value)} /></label>
        <button type="submit">Apply month</button>
      </form>
      <form onSubmit={(e) => { e.preventDefault(); apply({from:`${year}-01-01`,to:year===date.slice(0,4)?date:`${year}-12-31`}); }}>
        <label>Year <input inputMode="numeric" type="number" min="1900" max={date.slice(0,4)} value={year} required onChange={e=>setYear(e.target.value)} /></label>
        <button type="submit">Apply year</button>
      </form>
      <form onSubmit={(e) => { e.preventDefault(); apply(draft); }}>
        <label>From <input type="date" max={date} value={draft.from} required onChange={e=>setDraft({...draft,from:e.target.value})} /></label>
        <label>To <input type="date" min={draft.from} max={date} value={draft.to} required onChange={e=>setDraft({...draft,to:e.target.value})} /></label>
        <button type="submit">Apply dates</button>
      </form>
      {error && <p role="alert">Choose a valid range ending today or earlier.</p>}
    </div>
  </details>;
}
