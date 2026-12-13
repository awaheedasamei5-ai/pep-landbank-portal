"use client";

import type { HomeBannerMiniMapProps } from "./home-banner-mini-map";
import { type ComponentType, useEffect, useMemo, useState, useRef } from "react";
import Link from "@/app/(main)/dashboard/_components/portal-route-link";
import { ArrowUpRight, ListFilter, MapPinned } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import footprint from "./home-banner-footprint.module.css";
import { type FootprintRow, useHomeBannerFootprint } from "./use-home-banner-footprint";
import { BANNER_STATUS, validBannerCoordinates } from "@/webnext/features/banners/lib/bannerLogic";

type MapModuleState =
  | { status: "idle" | "loading" | "failed" }
  | { status: "ready"; Map: ComponentType<HomeBannerMiniMapProps> };

type Filter = "all" | "attention" | "placed" | "scouted";

function matchesFilter(banner: FootprintRow, filter: Filter): boolean {
  if (filter === "attention") return banner.status === "needs_maintenance" || banner.status === "being_replaced";
  if (filter === "placed") return banner.status === "placed";
  if (filter === "scouted") return banner.status === "location_only";
  return true;
}

const conditionOptions = [
  ["all", "All"], ["attention", "Needs attention"], ["placed", "In good condition"], ["scouted", "Scouted"],
] as const;

export function BannerOverview({mapFirst=false}:{mapFirst?:boolean}={}) {
  const banners = useHomeBannerFootprint();
  const [filter, setFilter] = useState<Filter>("all");
  const [area, setArea] = useState("");
  const [view, setView] = useState<"map" | "register" | null>(mapFirst?"map":null);
  const [mapModule, setMapModule] = useState<MapModuleState>({ status: "idle" });
  const [expanded, setExpanded] = useState(false);
  const [search, setSearch] = useState("");
  const [routeIds, setRouteIds] = useState<string[]>([]);
  const panelRef=useRef<HTMLElement>(null);
  const areaSelect=useRef<HTMLSelectElement>(null);
  const [areaPicker,setAreaPicker]=useState(false);
  useEffect(()=>{
    if(areaPicker&&view==="map")areaSelect.current?.focus({preventScroll:true});
  },[areaPicker,view]);
  useEffect(()=>{
    if(!mapFirst || !panelRef.current) return;
    let observer:IntersectionObserver|undefined;
    let disposed=false;
    const load=()=>{
      observer?.disconnect();
      setMapModule(prev=>prev.status==="idle"?{status:"loading"}:prev);
      void import("./home-banner-mini-map").then(({HomeBannerMiniMap})=>{if(!disposed)setMapModule({status:"ready",Map:HomeBannerMiniMap});}).catch(()=>{if(!disposed)setMapModule({status:"failed"});});
    };
    if(typeof IntersectionObserver==="undefined")load();
    else { observer=new IntersectionObserver(([entry])=>{if(entry?.isIntersecting)load();},{rootMargin:"280px"}); observer.observe(panelRef.current); }
    return ()=>{disposed=true;observer?.disconnect();};
  },[mapFirst]);

  useEffect(() => {
    try {
      if(mapFirst) return;
      const saved = sessionStorage.getItem("palmstead.home.banner-condition");
      if (saved === "all" || saved === "attention" || saved === "placed" || saved === "scouted") setFilter(saved);
    } catch { /* The register still works without storage. */ }
  }, [mapFirst]);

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
  const mappedAreas = useMemo(() => {
    const grouped = new Map<string,number>();
    for(const b of all) {
      const name=b.area?.trim();
      if(name&&validBannerCoordinates(b.lat,b.lng))grouped.set(name,(grouped.get(name)??0)+1);
    }
    return [...grouped].sort(([a],[b])=>a.localeCompare(b));
  },[all]);
  const mapArea=area&&mappedAreas.some(([name])=>name===area)?area:"";
  const activeArea=mapFirst&&view==="map"?mapArea:area;
  const query = search.trim().toLowerCase();
  const shown = useMemo(() => all.filter((b) =>
    matchesFilter(b, filter) && (!activeArea || b.area?.trim() === activeArea) &&
    (!query || b.name.toLowerCase().includes(query) || (b.area ?? "").toLowerCase().includes(query)),
  ), [all, activeArea, filter, query]);
  const savedLocations = all.filter((b) => validBannerCoordinates(b.lat, b.lng)).length;
  const visibleRows = shown.slice(0, expanded ? 6 : 3);
  const summary = [
    { title: "Banners", value: all.length },
    { title: "Mapped", value: savedLocations },
    { title: mapFirst?"Mapped areas":"Areas", value: mapFirst?mappedAreas.length:areas.length },
    { title: "Need attention", value: all.filter((b) => matchesFilter(b, "attention")).length },
  ];

  function loadMap() {
    if (mapModule.status === "loading" || mapModule.status === "ready") return;
    // Neither Home’s summary nor the register needs the interactive map bundle.
    setMapModule({ status: "loading" });
    void import("./home-banner-mini-map").then(({ HomeBannerMiniMap }) => {
      setMapModule({ status: "ready", Map: HomeBannerMiniMap });
    }).catch(() => setMapModule({ status: "failed" }));
  }

  function toggleView(next: "map" | "register") {
    setView((current) => current === next ? (mapFirst?"map":null) : next);
    if (next === "map" && view !== "map") loadMap();
  }

  function openFilteredMap(next: Filter) {
    setSearch("");
    if(!mapFirst||next==="all"){setArea("");setAreaPicker(false);}
    selectCondition(next);
    setView("map");
    loadMap();
  }

  function chooseArea() {
    setSearch("");
    setView("map");
    setAreaPicker(true);
    areaSelect.current?.focus({preventScroll:true});
    loadMap();
  }

  return (
    <section ref={panelRef} data-vision-map={mapFirst||undefined} aria-labelledby="home-banner-title" className={footprint.section} aria-busy={banners.isLoading}>
      <Card className="min-h-48 min-w-0 gap-2">
        <header className={footprint.header}>
          <div className={footprint.heading}>
            <span className={footprint.headingIcon}><MapPinned size={17} aria-hidden="true" /></span>
            <h2 id="home-banner-title">Banner Footprint</h2>
          </div>
          <Link href="/dashboard/banners?tab=map" className={footprint.action}>Open map <ArrowUpRight size={15} aria-hidden="true" /></Link>
        </header>
        <CardContent className={footprint.content}>
          <div className={footprint.overview}>
            <dl className={footprint.figures} aria-label="Banner coverage at a glance">
              {summary.map(({ title, value }) => {
                if(title==="Mapped areas")return <div key={title}><dt>{title}</dt><dd>{hasVerifiedView&&value>0?
                  <button className={footprint.metricAction} type="button" aria-label={`Mapped areas: ${value}, filter map by area`}
                    aria-controls="home-banner-area-filter" aria-expanded={areaPicker&&view==="map"} onClick={chooseArea}>{value}<ArrowUpRight size={13} aria-hidden="true"/></button>
                  :banners.isLoading?"…":hasVerifiedView?value:"—"}</dd></div>;
                const preset = title === "Need attention" ? "attention" : (title === "Mapped" || title === "Areas") ? "all" : null;
                return <div key={title}><dt>{title}</dt><dd>{preset && savedLocations > 0 && hasVerifiedView
                  ? <button className={footprint.metricAction} type="button" aria-label={`${title}: ${value}, show on map`} aria-controls="home-banner-details"
                      onClick={() => openFilteredMap(preset)}>{value}<ArrowUpRight size={13} aria-hidden="true"/></button>
                  : banners.isLoading ? "…" : hasVerifiedView ? value : "—"}</dd></div>;
              })}
            </dl>
            {hasVerifiedView && all.length > 0 && <div className={footprint.actions}>
              <Button type="button" variant={view === "map" ? "secondary" : "outline"} size="sm"
                disabled={!savedLocations} aria-expanded={view === "map"} aria-controls="home-banner-details"
                onClick={() => toggleView("map")} hidden={mapFirst}>
                <MapPinned size={15} aria-hidden="true" /> {view === "map" ? "Hide map" : "Show map"}
              </Button>
              <Button type="button" variant={view === "register" ? "secondary" : "outline"} size="sm"
                aria-expanded={view === "register"} aria-controls="home-banner-details"
                onClick={() => toggleView("register")}>
                <ListFilter size={15} aria-hidden="true" /> {view === "register" ? mapFirst ? "Return to map" : "Hide register" : "Browse banners"}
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
                {mapFirst&&view==="map"&&<div className={footprint.mapAreaFilter} id="home-banner-area-filter" hidden={!areaPicker&&!mapArea}>
                  <label className={footprint.area}>Map area
                    <select ref={areaSelect} value={mapArea} onChange={event=>setArea(event.target.value)}>
                      <option value="">All mapped areas</option>
                      {mappedAreas.map(([name,count])=><option key={name} value={name}>{name} · {count} {count===1?"pin":"pins"}</option>)}
                    </select>
                  </label>
                  {mapArea&&<button type="button" className={footprint.mapReset} onClick={()=>{setArea("");areaSelect.current?.focus({preventScroll:true});}}>Clear area</button>}
                </div>}
                <div className={footprint.controls} hidden={mapFirst&&view==="map"}>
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

                {view === "map" && filter === "attention" && <p className={footprint.state}>Showing mapped banners needing attention. Use Browse banners to include records without pins.</p>}
                {view === "map" ? (mapModule.status === "ready" ? <mapModule.Map banners={shown} route={mapFirst?{candidates:all,ids:routeIds,setIds:setRouteIds}:undefined} fitKey={mapFirst?JSON.stringify([activeArea,filter,query]):undefined} /> : (
                  <div className={footprint.mapFrame}>
                    <p role="status" className={footprint.state}>
                      {mapModule.status === "failed" ? "Could not load this map. Use Browse banners or Open coverage map." : "Loading map…"}
                    </p>
                  </div>
                )) : (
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
