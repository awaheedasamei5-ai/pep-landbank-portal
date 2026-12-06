"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "@/app/(main)/dashboard/_components/portal-route-link";
import { useRouter } from "next/navigation";
import { announceDashboardNavigation } from "@/lib/palmstead/route-feedback";
import { ArrowUpRight, MapPinned } from "lucide-react";

import { Button } from "@/components/ui/button";
import footprint from "./home-banner-footprint.module.css";
import { type FootprintRow, useHomeBannerFootprint } from "./use-home-banner-footprint";
import { BANNER_STATUS, ensureLeafletLoaded, validBannerCoordinates, type LeafletMapInstance } from "@/webnext/features/banners/lib/bannerLogic";

type Filter = "all" | "attention" | "placed" | "scouted";

function matchesFilter(banner: FootprintRow, filter: Filter): boolean {
  if (filter === "attention") return banner.status === "needs_maintenance" || banner.status === "being_replaced";
  if (filter === "placed") return banner.status === "placed";
  if (filter === "scouted") return banner.status === "location_only";
  return true;
}

function MiniMap({ banners }: { banners: FootprintRow[] }) {
  const container = useRef<HTMLElement>(null);
  const map = useRef<LeafletMapInstance | null>(null);
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const plotted = useMemo(() => banners.filter((banner) => validBannerCoordinates(banner.lat, banner.lng)), [banners]);

  useEffect(() => {
    let disposed = false;
    if (!plotted.length) return;
    ensureLeafletLoaded().then(() => {
      if (disposed || !container.current || !window.L) return;
      const leaflet = window.L;
      // This preview is re-created by status filters. Disable Leaflet's zoom
      // transition so its callback cannot run after React removes the map.
      const instance = leaflet.map(container.current, { zoomAnimation: false, fadeAnimation: false, markerZoomAnimation: false }).setView([plotted[0].lat!, plotted[0].lng!], 11);
      map.current = instance;
      const tiles = leaflet.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: "© OpenStreetMap contributors",
        maxZoom: 19,
      });
      tiles.on("tileerror", () => {
        if (!disposed) setError("Some map tiles did not load. You can still open any banner from the register.");
      });
      tiles.addTo(instance);
      for (const banner of plotted) {
        leaflet.circleMarker([banner.lat!, banner.lng!], {
          radius: banner.status === "needs_maintenance" || banner.status === "being_replaced" ? 8 : 6,
          color: "#fff",
          weight: 2,
          fillColor: BANNER_STATUS[banner.status]?.color ?? "#64748B",
          fillOpacity: 0.95,
        }).addTo(instance).on("click", () => {
          const href = `/dashboard/banners/${encodeURIComponent(banner.id)}`;
          announceDashboardNavigation(href);
          router.push(href);
        });
      }
      if (plotted.length > 1) {
        instance.fitBounds(leaflet.latLngBounds(plotted.map((banner) => [banner.lat!, banner.lng!] as [number, number])), { padding: [28, 28], animate: false });
      }
    }).catch(() => { if (!disposed) setError("Map tiles are unavailable. Open Banner Tracker to view the records."); });
    return () => { disposed = true; map.current?.remove(); map.current = null; };
  }, [plotted, router]);

  if (!plotted.length) return <div className="flex h-56 items-center justify-center rounded-lg border border-dashed bg-muted/30 p-6 text-center text-sm text-muted-foreground sm:h-60">No mapped banners match this view.</div>;
  return <div className={footprint.mapFrame}>
    <section ref={container} className={footprint.mapCanvas} aria-label={`Map of ${plotted.length} banner locations. Use the full tracker link for the accessible register.`} />
    {error && <p role="alert" className={footprint.mapError}>{error}</p>}
  </div>;
}

const conditionOptions = [
  ["all", "All"], ["attention", "Needs attention"], ["placed", "In good condition"], ["scouted", "Scouted"],
] as const;

export function BannerOverview() {
  const banners = useHomeBannerFootprint();
  const [filter, setFilter] = useState<Filter>("all");
  const [area, setArea] = useState("");
  const [showMap, setShowMap] = useState(false);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    try {
      const saved = sessionStorage.getItem("palmstead.home.banner-condition");
      if (saved === "all" || saved === "attention" || saved === "placed" || saved === "scouted") setFilter(saved);
    } catch { /* The register still works without storage. */ }
  }, []);

  function selectCondition(next: Filter) {
    setFilter(next);
    setExpanded(false);
    try { sessionStorage.setItem("palmstead.home.banner-condition", next); }
    catch { /* The register still works without storage. */ }
  }

  const unavailable = banners.isError || banners.isPaused;
  const all = useMemo(() => unavailable ? [] : banners.data ?? [], [banners.data, unavailable]);
  const hasVerifiedView = !unavailable && banners.data !== undefined;
  const areas = useMemo(() => Array.from(new Set(all.map((b) => b.area?.trim()).filter((name): name is string => Boolean(name)))).sort(), [all]);
  const shown = useMemo(() => all.filter((b) => matchesFilter(b, filter) && (!area || b.area?.trim() === area)), [all, area, filter]);
  const withLocation = shown.filter((b) => validBannerCoordinates(b.lat, b.lng)).length;
  const visibleRows = shown.slice(0, expanded ? 6 : 3);
  const counts = [
    { title: "Recorded areas", value: areas.length },
    { title: "In good condition", value: all.filter((b) => matchesFilter(b, "placed")).length },
    { title: "Needs attention", value: all.filter((b) => matchesFilter(b, "attention")).length },
    { title: "Scouted", value: all.filter((b) => matchesFilter(b, "scouted")).length },
  ];

  return (
    <section aria-labelledby="home-banner-title" className={footprint.section}>
      <header className={footprint.header}>
        <h2 id="home-banner-title">Banner Footprint</h2>
        <Link href="/dashboard/banners" className={footprint.action}>Open Banner Tracker <ArrowUpRight size={16} aria-hidden="true" /></Link>
      </header>
      <dl className={footprint.figures} aria-label="Banner coverage at a glance">
        {counts.map(({ title, value }) => <div key={title}><dt>{title}</dt><dd>{banners.isLoading ? "…" : hasVerifiedView ? value : "—"}</dd></div>)}
      </dl>
      {unavailable && (
        <div role="status" className={footprint.state}>
          Could not load Banner Footprint. <Button type="button" variant="outline" size="sm" disabled={banners.isFetching || banners.isPaused} onClick={() => void banners.refetch()}>Retry</Button>
        </div>
      )}
      {!unavailable && banners.data && (
        <div className={footprint.body}>
          <div className={footprint.mapPanel} data-open={showMap || undefined}>
            <div className={footprint.mapEntry}>
              <span className={footprint.mapIcon}><MapPinned size={19} aria-hidden="true" /></span>
              <div><h3>Banner locations</h3><p>{withLocation} of {shown.length} with saved locations</p></div>
              <Button type="button" variant="outline" size="sm" disabled={!withLocation && !showMap}
                aria-expanded={showMap} aria-controls="home-banner-map" onClick={() => setShowMap((open) => !open)}>
                {showMap ? "Close map" : "Show map"}
              </Button>
            </div>
            <div id="home-banner-map" hidden={!showMap}>
              {showMap && <MiniMap key={filter + ":" + area} banners={shown} />}
            </div>
          </div>
          <div className={footprint.register}>
            <header className={footprint.registerHead}><h3>Banner register</h3>
              <label className={footprint.area}>Area
              <select value={area} onChange={(event) => { setArea(event.target.value); setExpanded(false); }}>
                <option value="">All recorded areas</option>
                {areas.map((name) => <option key={name} value={name}>{name}</option>)}
              </select>
              </label>
            </header>
            <fieldset className={footprint.filters}><legend className="sr-only">Banner condition</legend>
              {conditionOptions.map(([value, label]) => <button key={value} type="button" aria-pressed={value === filter} onClick={() => selectCondition(value)}>{label}</button>)}
            </fieldset>
            {shown.length === 0 ? <p role="status" className={footprint.state}>No records match these filters.</p> : (
              <ul className={footprint.list} id="home-banner-register">
                {visibleRows.map((b) => (
                  <li key={b.id}>
                    <Link href={`/dashboard/banners/${encodeURIComponent(b.id)}`}>
                      <span><strong>{b.name}</strong><small>{b.area?.trim() || "Area not recorded"}{!validBannerCoordinates(b.lat, b.lng) ? " · No recorded position" : ""}</small></span>
                      <span className={footprint.badge}>{BANNER_STATUS[b.status]?.label ?? "Condition not recorded"}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            {shown.length > 3 && (
              <div className={footprint.more}>
                <span>Showing {visibleRows.length} of {shown.length}</span>
                <button type="button" aria-expanded={expanded} aria-controls="home-banner-register" onClick={() => setExpanded((open) => !open)}>
                  {expanded ? "Show fewer" : "Show more"}
                </button>
                {expanded && shown.length > 6 && <Link href="/dashboard/banners?tab=list" className={footprint.action}>Open full register <ArrowUpRight size={15} aria-hidden="true" /></Link>}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
