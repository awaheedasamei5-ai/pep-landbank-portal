"use client";

import { useId, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpRight, Route, X } from "lucide-react";
import footprint from "./home-banner-footprint.module.css";
import { HOME_BANNER_ROUTE_LIMIT, homeBannerRouteUrl } from "./home-banner-route";
import type { FootprintRow } from "./use-home-banner-footprint";

type RoutePlannerProps = {
  mapped: FootprintRow[];
  visibleIds: ReadonlySet<string>;
  routeIds: string[];
  setRouteIds: React.Dispatch<React.SetStateAction<string[]>>;
};

export function HomeBannerRoutePlanner({ mapped, visibleIds, routeIds, setRouteIds }: RoutePlannerProps) {
  const headingId = useId();
  const helpId = useId();
  const [notice, setNotice] = useState("");
  const byId = useMemo(() => new Map(mapped.map((banner) => [banner.id, banner])), [mapped]);
  const stops = routeIds.map((id) => byId.get(id));
  const atLimit = routeIds.length >= HOME_BANNER_ROUTE_LIMIT;
  const hasUnavailable = stops.some((stop) => !stop);
  const available = mapped.filter((banner) => !routeIds.includes(banner.id));

  function addStop(id: string) {
    if (!byId.has(id)) return;
    setRouteIds((previous) => !previous.includes(id) && previous.length < HOME_BANNER_ROUTE_LIMIT
      ? [...previous, id] : previous);
    setNotice("");
  }

  function moveStop(id: string, direction: 1 | -1) {
    setRouteIds((previous) => {
      const from = previous.indexOf(id);
      const to = from + direction;
      if (from < 0 || to < 0 || to >= previous.length) return previous;
      const next = [...previous];
      [next[from], next[to]] = [next[to], next[from]];
      return next;
    });
    setNotice("");
  }

  function openRoute() {
    const current = stops.filter((stop): stop is FootprintRow => Boolean(stop));
    const url = current.length === routeIds.length ? homeBannerRouteUrl(current) : null;
    if (!url) { setNotice("This route is unavailable. Check the stops and try again."); return; }
    // Opening the external URL is intentionally a user action. There is no
    // prefetch, Google request, background location request, or automatic handoff.
    window.open(url, "_blank", "noopener,noreferrer");
    setNotice("Directions open in Google Maps. If nothing opened, allow the new tab and try again.");
  }

  if (!mapped.length && !routeIds.length) return null;

  return (
    <section className={footprint.routePlanner} aria-labelledby={headingId}>
      <div className={footprint.routeHeader}>
        <h3 id={headingId}><Route size={17} aria-hidden="true" /> Plan a banner drive</h3>
        <span aria-live="polite">{routeIds.length} / {HOME_BANNER_ROUTE_LIMIT} stops</span>
      </div>
      <p id={helpId}>Choose up to four saved stops. Google Maps calculates directions in this order. A blue outline marks selected stops on the map.</p>
      <label className={footprint.area}>Add a stop
        <select value="" disabled={atLimit || !available.length} aria-describedby={helpId}
          onChange={(event) => addStop(event.target.value)}>
          <option value="">{atLimit ? "Four-stop limit reached" : "Choose a mapped banner"}</option>
          {available.map((banner) => (
            <option key={banner.id} value={banner.id}>{banner.name}{banner.area ? ` · ${banner.area}` : ""}</option>
          ))}
        </select>
      </label>
      {routeIds.length > 0 && <ol className={footprint.routeStops} aria-label="Selected stops in driving order">
        {routeIds.map((id, index) => {
          const banner = stops[index];
          const name = banner?.name ?? "Unavailable stop";
          return <li key={id}>
            <div className={footprint.routeStopName}><span>{index + 1}</span><div><strong>{name}</strong>{banner&&!visibleIds.has(id)&&<small>Hidden by map filters · still on route</small>}</div></div>
            <div className={footprint.routeStopActions}>
              <button type="button" aria-label={`Move stop ${index + 1}, ${name}, earlier`} disabled={index === 0} onClick={() => moveStop(id, -1)}><ArrowUp size={16} aria-hidden="true" /></button>
              <button type="button" aria-label={`Move stop ${index + 1}, ${name}, later`} disabled={index === routeIds.length - 1} onClick={() => moveStop(id, 1)}><ArrowDown size={16} aria-hidden="true" /></button>
              <button type="button" aria-label={`Remove stop ${index + 1}, ${name}`} onClick={() => {
                setRouteIds((previous) => previous.filter((stopId) => stopId !== id)); setNotice("");
              }}><X size={16} aria-hidden="true" /></button>
            </div>
          </li>;
        })}
      </ol>}
      {hasUnavailable && <p role="status">Remove any unavailable stop before opening directions.</p>}
      <div className={footprint.routeActions}>
        <button className={footprint.routeGo} type="button" onClick={openRoute} disabled={!routeIds.length || hasUnavailable}>
          Go with Google Maps <ArrowUpRight size={15} aria-hidden="true" />
        </button>
        {!!routeIds.length && <button className={footprint.routeClear} type="button" onClick={() => { setRouteIds([]); setNotice(""); }}>Clear route</button>}
      </div>
      <p>Only the selected coordinates are shared when you tap Go. Set up your route before driving.</p>
      {notice && <p role="status">{notice}</p>}
    </section>
  );
}
