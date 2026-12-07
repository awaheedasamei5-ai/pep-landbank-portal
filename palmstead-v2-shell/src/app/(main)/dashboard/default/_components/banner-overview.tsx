"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "@/app/(main)/dashboard/_components/portal-route-link";
import { ArrowUpRight, ListFilter, MapPinned } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import footprint from "./home-banner-footprint.module.css";
import { type FootprintRow, useHomeBannerFootprint } from "./use-home-banner-footprint";
import { BannerMapTools, type MapAppearance } from "@/webnext/features/banners/components/BannerMapTools";
import { applyPendingBannerPin, bannerTileOptions, bannerTileUrl, fitBannerPins, locateBannerPin, zoomBannerMap } from "@/webnext/features/banners/lib/bannerMapView";
import { BANNER_STATUS, ensureLeafletLoaded, validBannerCoordinates, type LeafletMapInstance, type LeafletMarker } from "@/webnext/features/banners/lib/bannerLogic";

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
  const pendingPin = useRef<string | null>(null);
  const [appearance, setAppearance] = useState<MapAppearance>("atlas");
  const [error, setError] = useState<"tiles" | "library" | null>(null);
  const [ready, setReady] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [initialPoints, setInitialPoints] = useState<[number, number][] | null>(null);
  const plotted = useMemo(() => banners.filter((banner) => validBannerCoordinates(banner.lat, banner.lng)), [banners]);
  const points = useMemo(() => plotted.map((banner): [number, number] => [banner.lat!, banner.lng!]), [plotted]);
  const selected = plotted.find((banner) => banner.id === selectedId);

  useEffect(() => {
    if (!initialPoints && points.length) setInitialPoints(points);
  }, [initialPoints, points]);

  // Keep the map and tile pane mounted while filters change. Only a
  // deliberate retry or leaving the map rebuilds the basemap.
  useEffect(() => {
    if (!initialPoints) return;
    let disposed = false;
    setReady(false);
    setError(null);
    ensureLeafletLoaded().then(() => {
      if (disposed || !container.current || !window.L) return;
      const leaflet = window.L;
      const instance = leaflet.map(container.current, {
        zoomControl: false, zoomAnimation: false, fadeAnimation: false, markerZoomAnimation: false, scrollWheelZoom: false,
      }).setView(initialPoints[0], 12);
      map.current = instance;
      const tiles = leaflet.tileLayer(bannerTileUrl, bannerTileOptions);
      tiles.on("tileerror", () => { if (!disposed) setError("tiles"); });
      tiles.addTo(instance);
      fitBannerPins(instance, leaflet, initialPoints);
      setReady(true);
    }).catch(() => { if (!disposed) setError("library"); });
    return () => { disposed = true; map.current?.remove(); map.current = null; };
  }, [initialPoints, attempt]);

  useEffect(() => {
    const instance = map.current;
    const leaflet = window.L;
    if (!ready || !instance || !leaflet) return;
    const markers: LeafletMarker[] = [];
    for (const banner of plotted) {
      markers.push(leaflet.circleMarker([banner.lat!, banner.lng!], {
        radius: banner.status === "needs_maintenance" || banner.status === "being_replaced" ? 10 : 8,
        color: "#fff", weight: 3, fillColor: BANNER_STATUS[banner.status]?.color ?? "#64748B", fillOpacity: 1,
      }).addTo(instance).on("click", () => setSelectedId(banner.id)));
    }
    return () => { markers.forEach((marker) => marker.remove()); };
  }, [plotted, ready, attempt]);

  useEffect(() => {
    pendingPin.current = applyPendingBannerPin(ready ? map.current : null, pendingPin.current, selected);
  }, [ready, selected]);

  function locateSelected() {
    if (selected) locateBannerPin(map.current, selected);
  }
  return (
    <div className={footprint.mapShell}>
      <div className={footprint.mapFrame} data-appearance={appearance}>
        <section ref={container} className={footprint.mapCanvas} aria-label={`Map of ${plotted.length} banner locations`} />
        <div className={footprint.mapCount}><MapPinned size={16} aria-hidden="true" /> {plotted.length} mapped</div>
        <BannerMapTools appearance={appearance} setAppearance={setAppearance} ready={ready}
          onZoom={(direction) => zoomBannerMap(map.current, direction)}
          onFit={() => { if (map.current && window.L) fitBannerPins(map.current, window.L, points); }}
          onLocate={locateSelected} selectedName={selected?.name} />
        {points.length === 0 && <p role="status" className={footprint.mapNoPins}>No saved locations match these filters.</p>}
        {error && <div role="alert" className={footprint.mapError}>
          {error === "tiles" ? "Some map tiles did not load." : "Could not open the map."} The banner register is still available.
          <button type="button" onClick={() => setAttempt((count) => count + 1)}>Retry map</button>
        </div>}
      </div>
      <div className={footprint.mapDetails}>
        <div className={footprint.legend} aria-label="Pin legend">
          {Object.entries(BANNER_STATUS).map(([status, { color, label }]) => (
            <span key={status}><i aria-hidden="true" style={{ background: color }} />{label}</span>
          ))}
        </div>
        <label className={footprint.area}>Find a pin
          <select disabled={!points.length} value={selected?.id ?? ""} onChange={(event) => {
            const banner = plotted.find((item) => item.id === event.target.value);
            setSelectedId(banner?.id ?? null);
            pendingPin.current = banner && !locateBannerPin(map.current, banner) ? banner.id : null;
          }}>
            <option value="">Choose a banner</option>
            {plotted.map((banner) => <option key={banner.id} value={banner.id}>{banner.name}{banner.area ? ` · ${banner.area}` : ""}</option>)}
          </select>
        </label>
        {selected && <aside className={footprint.selection} aria-label="Selected banner">
          <div><strong>{selected.name}</strong><p>{selected.area || "Area not recorded"} · {BANNER_STATUS[selected.status]?.label ?? "Condition not recorded"}</p></div>
          <Link href={`/dashboard/banners/${encodeURIComponent(selected.id)}`} className={footprint.action}>Open banner <ArrowUpRight size={15} aria-hidden="true" /></Link>
        </aside>}
      </div>
    </div>
  );
}

const conditionOptions = [
  ["all", "All"], ["attention", "Needs attention"], ["placed", "In good condition"], ["scouted", "Scouted"],
] as const;

export function BannerOverview() {
  const banners = useHomeBannerFootprint();
  const [filter, setFilter] = useState<Filter>("all");
  const [area, setArea] = useState("");
  const [view, setView] = useState<"map" | "register" | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [search, setSearch] = useState("");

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
  const query = search.trim().toLowerCase();
  const shown = useMemo(() => all.filter((b) =>
    matchesFilter(b, filter) && (!area || b.area?.trim() === area) &&
    (!query || b.name.toLowerCase().includes(query) || (b.area ?? "").toLowerCase().includes(query)),
  ), [all, area, filter, query]);
  const savedLocations = all.filter((b) => validBannerCoordinates(b.lat, b.lng)).length;
  const visibleRows = shown.slice(0, expanded ? 6 : 3);
  const summary = [
    { title: "Banners", value: all.length },
    { title: "Mapped", value: savedLocations },
    { title: "Areas", value: areas.length },
    { title: "Need attention", value: all.filter((b) => matchesFilter(b, "attention")).length },
  ];

  function toggleView(next: "map" | "register") {
    setView((current) => (current === next ? null : next));
  }

  return (
    <section aria-labelledby="home-banner-title" className={footprint.section} aria-busy={banners.isLoading}>
      <Card className="min-w-0 gap-2">
        <header className={footprint.header}>
          <div className={footprint.heading}>
            <span className={footprint.headingIcon}><MapPinned size={17} aria-hidden="true" /></span>
            <h2 id="home-banner-title">Banner Footprint</h2>
          </div>
          <Link href="/dashboard/banners?tab=map" className={footprint.action}>Open coverage map <ArrowUpRight size={15} aria-hidden="true" /></Link>
        </header>
        <CardContent className={footprint.content}>
          <div className={footprint.overview}>
            <dl className={footprint.figures} aria-label="Banner coverage at a glance">
              {summary.map(({ title, value }) => (
                <div key={title}><dt>{title}</dt><dd>{banners.isLoading ? "…" : hasVerifiedView ? value : "—"}</dd></div>
              ))}
            </dl>
            {hasVerifiedView && all.length > 0 && <div className={footprint.actions}>
              <Button type="button" variant={view === "map" ? "secondary" : "outline"} size="sm"
                disabled={!savedLocations} aria-expanded={view === "map"} aria-controls="home-banner-details"
                onClick={() => toggleView("map")}>
                <MapPinned size={15} aria-hidden="true" /> {view === "map" ? "Hide map" : "Show map"}
              </Button>
              <Button type="button" variant={view === "register" ? "secondary" : "outline"} size="sm"
                aria-expanded={view === "register"} aria-controls="home-banner-details"
                onClick={() => toggleView("register")}>
                <ListFilter size={15} aria-hidden="true" /> {view === "register" ? "Hide register" : "Browse banners"}
              </Button>
            </div>}
          </div>
          {unavailable && (
            <div role="status" className={footprint.state}>
              Banner coverage unavailable. <Button type="button" variant="outline" size="sm" disabled={banners.isFetching || banners.isPaused} onClick={() => void banners.refetch()}>Retry</Button>
            </div>
          )}
          {hasVerifiedView && all.length === 0 && <p className={footprint.state}>No banners recorded yet.</p>}
          {hasVerifiedView && all.length > 0 && savedLocations === 0 && <p className={footprint.state}>No saved banner locations. You can still browse the register.</p>}

          <div id="home-banner-details" hidden={!view || !hasVerifiedView || all.length === 0}>
            {view && hasVerifiedView && all.length > 0 && (
              <div className={footprint.details}>
                <div className={footprint.controls}>
                  <label className={footprint.search}>Search banners
                    <input type="search" value={search} onChange={(event) => { setSearch(event.target.value); setExpanded(false); }} />
                  </label>
                  <label className={footprint.area}>Area
                    <select value={area} onChange={(event) => { setArea(event.target.value); setExpanded(false); }}>
                      <option value="">All recorded areas</option>
                      {areas.map((name) => <option key={name} value={name}>{name}</option>)}
                    </select>
                  </label>
                  <label className={footprint.area}>Condition
                    <select value={filter} onChange={(event) => {
                      const next = conditionOptions.find(([value]) => value === event.target.value);
                      if (next) selectCondition(next[0]);
                    }}>
                      {conditionOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                    </select>
                  </label>
                </div>

                {view === "map" ? <MiniMap banners={shown} /> : (
                  <div className={footprint.register} aria-label="Banner register">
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
                    <div className={footprint.more}>
                      {shown.length > 0 && <span>Showing {visibleRows.length} of {shown.length}</span>}
                      {shown.length > 3 && <button type="button" aria-expanded={expanded} aria-controls="home-banner-register" onClick={() => setExpanded((open) => !open)}>
                        {expanded ? "Show fewer" : "Show more"}
                      </button>}
                      <Link href="/dashboard/banners?tab=list" className={footprint.action}>Open full register <ArrowUpRight size={15} aria-hidden="true" /></Link>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </CardContent>
      </Card>
    </section>
  );
}
