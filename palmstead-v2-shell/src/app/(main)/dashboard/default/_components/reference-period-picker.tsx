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
  const picker = useRef<HTMLDetailsElement>(null);
  const [error, setError] = useState(false);
  const isCurrent = value.from === date.slice(0,7) + "-01" && value.to === date;
  function apply(scope: HomeDateScope, clear = false, preset?: "year") {
    if (!validHomeDateScope(scope,date)) { setError(true); return; }
    const next = new URLSearchParams(params.toString());
    if (preset) next.set("period", preset);
    else next.delete("period");
    if (clear) { next.delete("from"); next.delete("to"); }
    else { next.set("from", scope.from); next.set("to",scope.to); }
    window.history.pushState(null, "", "/dashboard/default" + (next.size ? "?" + next.toString() : ""));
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
    event.currentTarget.querySelectorAll("form").forEach((form) => form.reset());
    setError(false);
  }} onKeyDown={(event) => {
    if (event.key !== "Escape" || !event.currentTarget.open) return;
    event.preventDefault();
    event.stopPropagation();
    closePicker();
  }}>
    <summary><CalendarDays aria-hidden="true" size={15} /><span>{isCurrent ? "This month" : `${value.from} to ${value.to}`}</span><ChevronDown aria-hidden="true" size={14} /></summary>
    <div key={value.from + ":" + value.to} className={reference.periodPanel}>
      <button type="button" onClick={() => apply({from:date.slice(0,7)+"-01",to:date},true)}>This month</button>
      <form onSubmit={(e) => { e.preventDefault(); const scope=monthHomeDateScope(String(new FormData(e.currentTarget).get("month") ?? ""),date); if(scope)apply(scope);else setError(true); }}>
        <label>Month <input type="month" name="month" max={date.slice(0,7)} required defaultValue={value.from.slice(0,7)} /></label>
        <button type="submit">Apply month</button>
      </form>
      <form onSubmit={(e) => { e.preventDefault(); const year = String(new FormData(e.currentTarget).get("year") ?? ""); apply({from:`${year}-01-01`,to:year===date.slice(0,4)?date:`${year}-12-31`},false,"year"); }}>
        <label>Year <input inputMode="numeric" type="number" name="year" min="1900" max={date.slice(0,4)} defaultValue={value.from.slice(0,4)} required /></label>
        <button type="submit">Apply year</button>
      </form>
      <form onSubmit={(e) => { e.preventDefault(); const form = new FormData(e.currentTarget); apply({from:String(form.get("from") ?? ""), to:String(form.get("to") ?? "")}); }}>
        <label>From <input type="date" name="from" max={date} defaultValue={value.from} required /></label>
        <label>To <input type="date" name="to" max={date} defaultValue={value.to} required /></label>
        <button type="submit">Apply dates</button>
      </form>
      {error && <p role="alert">Choose a valid range ending today or earlier.</p>}
    </div>
  </details>;
}
