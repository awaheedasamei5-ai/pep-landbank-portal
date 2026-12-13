"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "@/app/(main)/dashboard/_components/portal-route-link";
import { ArrowUpRight, MapPinned, Plus } from "lucide-react";

import footprint from "./home-banner-footprint.module.css";
import { HomeBannerRoutePlanner } from "./home-banner-route-planner";
import { HOME_BANNER_ROUTE_LIMIT } from "./home-banner-route";
import type { FootprintRow } from "./use-home-banner-footprint";
import { BannerMapTools, type MapAppearance } from "@/webnext/features/banners/components/BannerMapTools";
import { applyPendingBannerPin, bannerTileOptions, bannerTileUrl, fitBannerPins, locateBannerPin, zoomBannerMap } from "@/webnext/features/banners/lib/bannerMapView";
import { BANNER_STATUS, ensureLeafletLoaded, validBannerCoordinates, type LeafletMapInstance, type LeafletMarker } from "@/webnext/features/banners/lib/bannerLogic";

export type HomeBannerMiniMapProps = {
  banners: FootprintRow[];
  fitKey?: string;
  route?: { candidates: FootprintRow[]; ids: string[]; setIds: React.Dispatch<React.SetStateAction<string[]>> };
};
const emptyRoute: string[] = [];
export function HomeBannerMiniMap({ banners, fitKey, route }: HomeBannerMiniMapProps) {
  const container = useRef<HTMLElement>(null);
  const map = useRef<LeafletMapInstance | null>(null);
  const pendingPin = useRef<string | null>(null);
  const fittedFilter = useRef<string | undefined>(undefined);
  const [appearance, setAppearance] = useState<MapAppearance>("atlas");
  const [error, setError] = useState<"tiles" | "library" | null>(null);
  const [ready, setReady] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const routeIds = route?.ids ?? emptyRoute;
  const routeCandidates = route?.candidates;
  const routePins = useMemo(() => new Set(routeIds), [routeIds]);
  const routeMapped = useMemo(() => (routeCandidates ?? []).filter((banner) => validBannerCoordinates(banner.lat, banner.lng)), [routeCandidates]);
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
      const onRoute = routePins.has(banner.id);
      markers.push(leaflet.circleMarker([banner.lat!, banner.lng!], {
        radius: banner.status === "needs_maintenance" || banner.status === "being_replaced" ? 10 : 8,
        color: onRoute ? "#125bd9" : "#fff", weight: onRoute ? 5 : 3, fillColor: BANNER_STATUS[banner.status]?.color ?? "#64748B", fillOpacity: 1,
      }).addTo(instance).on("click", () => setSelectedId(banner.id)));
    }
    return () => { markers.forEach((marker) => marker.remove()); };
  }, [plotted, ready, attempt, routePins]);

  // Fit on an explicit filter change, not a data refresh or map pan.
  useEffect(()=>{
    if(!ready||!map.current||!window.L||fitKey===undefined||fitKey===fittedFilter.current)return;
    fittedFilter.current=fitKey;
    if(points.length)fitBannerPins(map.current,window.L,points);
  },[ready,fitKey,points]);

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
          <div className={footprint.mapPinActions}>
            {route && <button type="button" className={footprint.action}
              disabled={routeIds.length >= HOME_BANNER_ROUTE_LIMIT || routePins.has(selected.id)}
              onClick={() => route.setIds((previous) => previous.length < HOME_BANNER_ROUTE_LIMIT && !previous.includes(selected.id) ? [...previous, selected.id] : previous)}>
              <Plus size={15} aria-hidden="true" /> {routePins.has(selected.id) ? "On route" : "Add pin to route"}
            </button>}
            <Link href={`/dashboard/banners/${encodeURIComponent(selected.id)}`} className={footprint.action}>Open banner <ArrowUpRight size={15} aria-hidden="true" /></Link>
          </div>
        </aside>}
      </div>
      {route && <HomeBannerRoutePlanner mapped={routeMapped} visibleIds={new Set(plotted.map((banner) => banner.id))} routeIds={routeIds} setRouteIds={route.setIds} />}
    </div>
  );
}
